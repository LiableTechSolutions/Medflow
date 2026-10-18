package com.medflow.pharmacy;

import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import com.medflow.platform.Numbers;
import com.medflow.platform.Tenant;
import jakarta.servlet.http.HttpServletRequest;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Suppliers, purchase orders and goods receipt (GRN) that feed pharmacy stock. */
@RestController
@RequestMapping("/api/v1/pharmacy")
public class ProcurementController {
    private final JdbcClient db;

    public ProcurementController(JdbcClient db) {
        this.db = db;
    }

    public record Supplier(Long id, String name, String contact, String phone, String email, String gstin, String address, boolean active) {}

    public record PoItem(Long id, Long itemId, String name, int qty, BigDecimal rate, int receivedQty, String batch, LocalDate expiry) {}

    public record Po(Long id, String poNo, Long supplierId, String supplierName, String status, LocalDate orderDate,
                     LocalDate expectedDate, BigDecimal total, String notes, LocalDateTime receivedAt, List<PoItem> items) {}

    public record NewPo(Long supplierId, LocalDate expectedDate, String notes, List<PoItem> items) {}

    public record Receipt(Long id, int receivedQty, String batch, LocalDate expiry) {}

    @GetMapping("/suppliers")
    public List<Supplier> suppliers() {
        return db.sql("select id, name, contact, phone, email, gstin, address, active from supplier where tenant_id=? order by name")
                .param(Tenant.id()).query(Supplier.class).list();
    }

    @PostMapping("/suppliers")
    public List<Supplier> saveSupplier(@RequestBody Supplier s) {
        if (s.name() == null || s.name().isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Supplier name is required");
        if (s.id() == null) {
            db.sql("insert into supplier (tenant_id, name, contact, phone, email, gstin, address, active) values (?,?,?,?,?,?,?,?)")
                    .params(Tenant.id(), s.name().trim(), s.contact(), s.phone(), s.email(), s.gstin(), s.address(), true).update();
        } else {
            db.sql("update supplier set name=?, contact=?, phone=?, email=?, gstin=?, address=?, active=? where tenant_id=? and id=?")
                    .params(s.name().trim(), s.contact(), s.phone(), s.email(), s.gstin(), s.address(), s.active(), Tenant.id(), s.id()).update();
        }
        return suppliers();
    }

    private List<PoItem> items(long poId) {
        return db.sql("select id, item_id, name, qty, rate, received_qty, batch, expiry from purchase_order_item where po_id=? order by id")
                .param(poId).query(PoItem.class).list();
    }

    @GetMapping("/purchase-orders")
    public List<Po> orders() {
        return db.sql("""
                select p.id, p.po_no, p.supplier_id, s.name, p.status, p.order_date, p.expected_date, p.total, p.notes, p.received_at
                from purchase_order p join supplier s on s.id = p.supplier_id where p.tenant_id=? order by p.id desc""")
                .param(Tenant.id())
                .query((rs, i) -> new Po(rs.getLong(1), rs.getString(2), rs.getLong(3), rs.getString(4), rs.getString(5),
                        rs.getDate(6).toLocalDate(), rs.getDate(7) == null ? null : rs.getDate(7).toLocalDate(), rs.getBigDecimal(8),
                        rs.getString(9), rs.getTimestamp(10) == null ? null : rs.getTimestamp(10).toLocalDateTime(), items(rs.getLong(1))))
                .list();
    }

    private Po get(long id) {
        return orders().stream().filter(p -> p.id() == id).findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Purchase order not found"));
    }

    @PostMapping("/purchase-orders")
    @Transactional
    public Po create(@RequestBody NewPo req) {
        if (req.supplierId() == null || req.items() == null || req.items().isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a supplier and add at least one item");
        }
        BigDecimal total = req.items().stream().map(i -> i.rate().multiply(BigDecimal.valueOf(i.qty()))).reduce(BigDecimal.ZERO, BigDecimal::add);
        String no = Numbers.next(db, "purchase_order", "PO");
        db.sql("insert into purchase_order (tenant_id, po_no, supplier_id, status, order_date, expected_date, total, notes) values (?,?,?,?,?,?,?,?)")
                .params(Tenant.id(), no, req.supplierId(), "ORDERED", LocalDate.now(), req.expectedDate(), total, req.notes()).update();
        long id = db.sql("select id from purchase_order where tenant_id=? and po_no=?").params(Tenant.id(), no).query(Long.class).single();
        for (PoItem i : req.items()) {
            if (i.qty() <= 0) continue;
            db.sql("insert into purchase_order_item (po_id, item_id, name, qty, rate) values (?,?,?,?,?)")
                    .params(id, i.itemId(), i.name(), i.qty(), i.rate()).update();
        }
        return get(id);
    }

    /** Goods receipt: adds received quantities to stock (creating new items when needed) and writes the stock ledger. */
    @PostMapping("/purchase-orders/{id}/receive")
    @Transactional
    public Po receive(@PathVariable long id, @RequestBody List<Receipt> lines, HttpServletRequest http) {
        Po po = get(id);
        if (!"ORDERED".equals(po.status())) throw new ResponseStatusException(HttpStatus.CONFLICT, "Only open purchase orders can be received");
        AuthController.User user = (AuthController.User) http.getAttribute(AuthInterceptor.USER_ATTR);
        for (Receipt r : lines) {
            PoItem line = po.items().stream().filter(x -> x.id().equals(r.id())).findFirst()
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown line"));
            if (r.receivedQty() <= 0) continue;
            Long itemId = line.itemId();
            if (itemId == null) {
                long n = db.sql("select count(*)+1 from inventory_item where tenant_id=?").param(Tenant.id()).query(Long.class).single();
                String sku = "ITM-" + String.format("%04d", n);
                db.sql("insert into inventory_item (tenant_id, sku, name, category, batch, expiry, qty, reorder_level, mrp) values (?,?,?,?,?,?,?,?,?)")
                        .params(Tenant.id(), sku, line.name(), "Tablet", r.batch(), r.expiry(), 0, 10, line.rate()).update();
                itemId = db.sql("select id from inventory_item where tenant_id=? and sku=?").params(Tenant.id(), sku).query(Long.class).single();
                db.sql("update purchase_order_item set item_id=? where id=?").params(itemId, line.id()).update();
            }
            // A different batch of the same medicine becomes its own stock row (batches are never mixed).
            String rowBatch = db.sql("select batch from inventory_item where id=?").param(itemId).query(String.class).optional().orElse(null);
            String newBatch = blank(r.batch());
            if (newBatch != null && rowBatch != null && !newBatch.equalsIgnoreCase(rowBatch)) {
                Long same = db.sql("select id from inventory_item where tenant_id=? and sku=(select sku from inventory_item where id=?) and upper(batch)=upper(?) order by id")
                        .params(Tenant.id(), itemId, newBatch).query(Long.class).list().stream().findFirst().orElse(null);
                if (same == null) {
                    db.sql("""
                            insert into inventory_item (tenant_id, sku, name, category, batch, expiry, qty, reorder_level, mrp, generic_name, manufacturer,
                              pack_size, hsn, gst_pct, schedule, rack, purchase_rate, barcode, active)
                            select tenant_id, sku, name, category, ?, ?, 0, reorder_level, mrp, generic_name, manufacturer, pack_size, hsn, gst_pct, schedule,
                              rack, purchase_rate, barcode, true from inventory_item where id=?""").params(newBatch, r.expiry(), itemId).update();
                    same = db.sql("select max(id) from inventory_item where tenant_id=? and sku=(select sku from inventory_item where id=?)")
                            .params(Tenant.id(), itemId).query(Long.class).single();
                }
                itemId = same;
            }
            db.sql("""
                    update inventory_item set qty = qty + ?, batch = coalesce(?, batch), expiry = coalesce(?, expiry)
                    where tenant_id=? and id=?""").params(r.receivedQty(), newBatch, r.expiry(), Tenant.id(), itemId).update();
            db.sql("update purchase_order_item set received_qty=?, batch=?, expiry=? where id=?")
                    .params(r.receivedQty(), blank(r.batch()), r.expiry(), line.id()).update();
            db.sql("insert into stock_txn (tenant_id, item_id, txn_type, qty, ref, user_name) values (?,?,?,?,?,?)")
                    .params(Tenant.id(), itemId, "GRN", r.receivedQty(), po.poNo() + " · " + po.supplierName(), user == null ? null : user.fullName()).update();
        }
        db.sql("update purchase_order set status='RECEIVED', received_at=current_timestamp where id=?").param(id).update();
        return get(id);
    }

    @PutMapping("/purchase-orders/{id}/cancel")
    public Po cancel(@PathVariable long id) {
        db.sql("update purchase_order set status='CANCELLED' where tenant_id=? and id=? and status='ORDERED'").params(Tenant.id(), id).update();
        return get(id);
    }

    /** Suggested re-order: items at or below reorder level, quantity to bring them to 3x reorder level. */
    @GetMapping("/reorder-suggestions")
    public List<Map<String, Object>> suggestions() {
        return db.sql("""
                select min(id) as id, sku, max(name) as name, sum(qty) as qty, max(reorder_level) as reorder_level, max(mrp) as mrp,
                  (max(reorder_level) * 3 - sum(qty)) as suggested
                from inventory_item where tenant_id=? and active=true group by sku having sum(qty) <= max(reorder_level) order by 4""").param(Tenant.id()).query().listOfRows();
    }

    private static String blank(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }
}
