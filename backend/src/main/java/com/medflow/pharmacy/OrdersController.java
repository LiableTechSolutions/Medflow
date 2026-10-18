package com.medflow.pharmacy;

import com.medflow.lab.LabController;
import com.medflow.platform.Numbers;
import com.medflow.platform.Tenant;
import jakarta.servlet.http.HttpServletRequest;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Orders taken over phone / WhatsApp / walk-in / online.
 * Pharmacy: /pharmacy/orders (delivery or pickup) → billed into a pharmacy sale.
 * Laboratory: /lab/bookings (home collection) → converted into a lab order when the sample is collected.
 */
@RestController
@RequestMapping("/api/v1")
public class OrdersController {
    private static final Set<String> PHARMACY_STATUS = Set.of("NEW", "CONFIRMED", "PACKED", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED");
    private static final Set<String> LAB_STATUS = Set.of("NEW", "SCHEDULED", "COLLECTED", "CANCELLED");
    private final JdbcClient db;
    private final PharmacyController pharmacy;
    private final LabController lab;

    public OrdersController(JdbcClient db, PharmacyController pharmacy, LabController lab) {
        this.db = db;
        this.pharmacy = pharmacy;
        this.lab = lab;
    }

    public record Line(Long id, Long refId, String kind, String name, int qty, BigDecimal price) {}

    public record Order(Long id, String orderNo, String orderType, Long patientId, String customerName, String phone, String address,
                        String channel, String status, LocalDateTime scheduledAt, String assignedTo, BigDecimal total, String notes,
                        Long refId, LocalDateTime createdAt, List<Line> items) {}

    public record NewOrder(Long patientId, String customerName, String phone, String address, String channel,
                           LocalDateTime scheduledAt, String assignedTo, String notes, List<Line> items) {}

    private List<Order> list(String type) {
        return db.sql("""
                select id, order_no, order_type, patient_id, customer_name, phone, address, channel, status, scheduled_at, assigned_to,
                       total, notes, ref_id, created_at from customer_order where tenant_id=? and order_type=? order by id desc""")
                .params(Tenant.id(), type)
                .query((rs, i) -> new Order(rs.getLong(1), rs.getString(2), rs.getString(3), (Long) rs.getObject(4, Long.class),
                        rs.getString(5), rs.getString(6), rs.getString(7), rs.getString(8), rs.getString(9),
                        rs.getTimestamp(10) == null ? null : rs.getTimestamp(10).toLocalDateTime(), rs.getString(11), rs.getBigDecimal(12),
                        rs.getString(13), (Long) rs.getObject(14, Long.class), rs.getTimestamp(15).toLocalDateTime(),
                        db.sql("select id, ref_id, kind, name, qty, price from customer_order_item where order_id=? order by id")
                                .param(rs.getLong(1)).query(Line.class).list()))
                .list();
    }

    private Order get(String type, long id) {
        return list(type).stream().filter(o -> o.id() == id).findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Order not found"));
    }

    @Transactional
    Order create(String type, NewOrder req) {
        if (req.items() == null || req.items().isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Add at least one item");
        String name = req.customerName();
        if (req.patientId() != null) {
            name = db.sql("select full_name from patient where tenant_id=? and id=?").params(Tenant.id(), req.patientId())
                    .query(String.class).optional().orElse(name);
        }
        if (name == null || name.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Customer name is required");
        BigDecimal total = req.items().stream().map(l -> l.price().multiply(BigDecimal.valueOf(Math.max(1, l.qty())))).reduce(BigDecimal.ZERO, BigDecimal::add);
        String no = db.sql("select count(*)+1 from customer_order where tenant_id=?").param(Tenant.id()).query(Long.class).single().toString();
        no = "ORD-" + "0".repeat(Math.max(0, 5 - no.length())) + no;
        String status = "LAB".equals(type) && req.scheduledAt() != null ? "SCHEDULED" : "NEW";
        db.sql("""
                insert into customer_order (tenant_id, order_no, order_type, patient_id, customer_name, phone, address, channel, status,
                  scheduled_at, assigned_to, total, notes) values (?,?,?,?,?,?,?,?,?,?,?,?,?)""")
                .params(Tenant.id(), no, type, req.patientId(), name.trim(), req.phone(), req.address(),
                        req.channel() == null ? "PHONE" : req.channel(), status, req.scheduledAt(), req.assignedTo(), total, req.notes()).update();
        long id = db.sql("select id from customer_order where tenant_id=? and order_no=?").params(Tenant.id(), no).query(Long.class).single();
        for (Line l : req.items()) {
            db.sql("insert into customer_order_item (order_id, ref_id, kind, name, qty, price) values (?,?,?,?,?,?)")
                    .params(id, l.refId(), l.kind() == null ? "ITEM" : l.kind(), l.name(), Math.max(1, l.qty()), l.price()).update();
        }
        return get(type, id);
    }

    Order setStatus(String type, long id, Map<String, String> body) {
        String s = body.get("status");
        if (!("LAB".equals(type) ? LAB_STATUS : PHARMACY_STATUS).contains(s)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown status");
        db.sql("update customer_order set status=?, assigned_to=coalesce(?, assigned_to) where tenant_id=? and id=? and order_type=?")
                .params(s, body.get("assignedTo"), Tenant.id(), id, type).update();
        return get(type, id);
    }

    // ---- pharmacy

    @GetMapping("/pharmacy/orders")
    public List<Order> pharmacyOrders() { return list("PHARMACY"); }

    @PostMapping("/pharmacy/orders")
    public Order newPharmacyOrder(@RequestBody NewOrder req) { return create("PHARMACY", req); }

    @PutMapping("/pharmacy/orders/{id}/status")
    public Order pharmacyStatus(@PathVariable long id, @RequestBody Map<String, String> body) { return setStatus("PHARMACY", id, body); }

    /** Bills the order: creates a pharmacy sale (stock is deducted) and links it to the order. */
    @PostMapping("/pharmacy/orders/{id}/bill")
    @Transactional
    public Order billPharmacy(@PathVariable long id, @RequestBody Map<String, String> body, HttpServletRequest http) {
        Order o = get("PHARMACY", id);
        if (o.refId() != null) throw new ResponseStatusException(HttpStatus.CONFLICT, "Order already billed");
        // Ordered items are sold from the batch that expires first.
        var lines = o.items().stream().map(l -> new PharmacyController.SaleLine(null,
                db.sql("select sku from inventory_item where id=?").param(l.refId()).query(String.class).single(), l.qty(), null)).toList();
        var sale = pharmacy.sell(new PharmacyController.NewSale(o.patientId(), o.customerName(), o.phone(), null, body.get("doctorName"),
                body.get("rxRef"), lines, BigDecimal.ZERO, body.getOrDefault("method", "CASH"), null), http);
        db.sql("update customer_order set ref_id=?, total=?, status=case when status in ('NEW','CONFIRMED') then 'PACKED' else status end where id=?")
                .params(sale.id(), sale.total(), id).update();
        return get("PHARMACY", id);
    }

    // ---- laboratory home collection

    @GetMapping("/lab/bookings")
    public List<Order> labBookings() { return list("LAB"); }

    @PostMapping("/lab/bookings")
    public Order newLabBooking(@RequestBody NewOrder req) { return create("LAB", req); }

    @PutMapping("/lab/bookings/{id}/status")
    public Order labStatus(@PathVariable long id, @RequestBody Map<String, String> body) { return setStatus("LAB", id, body); }

    /** Sample collected at home: registers the patient if needed and creates the lab order (status COLLECTED). */
    @PostMapping("/lab/bookings/{id}/collect")
    @Transactional
    public Order collect(@PathVariable long id) {
        Order o = get("LAB", id);
        if (o.refId() != null) throw new ResponseStatusException(HttpStatus.CONFLICT, "Sample already collected");
        Long patientId = o.patientId();
        String phone = com.medflow.patient.Phones.normalize(o.phone());
        if (patientId == null && phone != null) {
            // A number can be shared by a family, so match on the name as well.
            patientId = db.sql("select id from patient where tenant_id=? and phone=? and lower(full_name)=? order by id limit 1")
                    .params(Tenant.id(), phone, o.customerName() == null ? "" : o.customerName().trim().toLowerCase())
                    .query(Long.class).optional().orElse(null);
        }
        if (patientId == null) {
            long next = db.sql("select coalesce(max(id),0)+1 from patient").query(Long.class).single();
            String uhid = "UH" + String.format("%06d", next);
            db.sql("insert into patient (tenant_id, uhid, full_name, phone, address) values (?,?,?,?,?)")
                    .params(Tenant.id(), uhid, o.customerName(), phone, o.address()).update();
            patientId = db.sql("select id from patient where tenant_id=? and uhid=?").params(Tenant.id(), uhid).query(Long.class).single();
        }
        Set<Long> tests = new LinkedHashSet<>();
        List<Long> packages = new ArrayList<>();
        for (Line l : o.items()) {
            if ("PACKAGE".equals(l.kind())) packages.add(l.refId());
            else tests.add(l.refId());
        }
        var created = lab.create(new LabController.NewOrder(patientId, null, new ArrayList<>(tests), "ROUTINE", packages));
        db.sql("update lab_order set status='COLLECTED', collected_at=current_timestamp, source='HOME' where id=?").param(created.id()).update();
        db.sql("update customer_order set status='COLLECTED', ref_id=?, patient_id=? where id=?").params(created.id(), patientId, id).update();
        return get("LAB", id);
    }
}
