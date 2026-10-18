package com.medflow.lab;

import com.medflow.billing.BillingController;
import com.medflow.platform.Numbers;
import com.medflow.platform.Tenant;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/lab")
public class LabController {
    private static final Set<String> STATUSES = Set.of("ORDERED", "COLLECTED", "RESULTED", "VERIFIED");
    private final JdbcClient db;
    private final BillingController billing;

    public LabController(JdbcClient db, BillingController billing) {
        this.db = db;
        this.billing = billing;
    }

    public record Test(Long id, String code, String name, String sample, BigDecimal price, String unit,
                       BigDecimal refLow, BigDecimal refHigh, String category, int tatHours, boolean active) {}

    public record OrderItem(Long id, Long testId, String code, String name, String unit, BigDecimal refLow,
                            BigDecimal refHigh, String result, String flag, BigDecimal price, int tatHours) {}

    public record Order(Long id, String orderNo, Long patientId, String patientName, String uhid, String gender,
                        LocalDate dob, String doctorName, String status, String priority, LocalDateTime orderedAt,
                        LocalDateTime collectedAt, LocalDateTime resultedAt, LocalDateTime verifiedAt, Long invoiceId,
                        List<OrderItem> items) {}

    public record NewOrder(Long patientId, Long doctorId, List<Long> testIds, String priority, List<Long> packageIds) {}

    public record Package(Long id, String code, String name, String description, BigDecimal price, boolean active, List<Long> testIds) {}

    @GetMapping("/packages")
    public List<Package> packages() {
        return db.sql("select id, code, name, description, price, active from lab_package where tenant_id=? order by name")
                .param(Tenant.id())
                .query((rs, i) -> new Package(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getBigDecimal(5),
                        rs.getBoolean(6), db.sql("select test_id from lab_package_test where package_id=?").param(rs.getLong(1))
                        .query(Long.class).list()))
                .list();
    }

    @PostMapping("/packages")
    @Transactional
    public List<Package> savePackage(@RequestBody Package p) {
        if (p.code() == null || p.code().isBlank() || p.name() == null || p.name().isBlank() || p.price() == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Code, name and price are required");
        }
        long id;
        if (p.id() == null) {
            db.sql("insert into lab_package (tenant_id, code, name, description, price, active) values (?,?,?,?,?,?)")
                    .params(Tenant.id(), p.code().trim().toUpperCase(), p.name(), p.description(), p.price(), true).update();
            id = db.sql("select max(id) from lab_package where tenant_id=?").param(Tenant.id()).query(Long.class).single();
        } else {
            id = p.id();
            db.sql("update lab_package set code=?, name=?, description=?, price=?, active=? where tenant_id=? and id=?")
                    .params(p.code().trim().toUpperCase(), p.name(), p.description(), p.price(), p.active(), Tenant.id(), id).update();
            db.sql("delete from lab_package_test where package_id=?").param(id).update();
        }
        for (Long t : p.testIds() == null ? List.<Long>of() : p.testIds()) {
            db.sql("insert into lab_package_test (package_id, test_id) values (?,?)").params(id, t).update();
        }
        return packages();
    }

    public record Result(Long itemId, String result) {}

    @GetMapping("/tests")
    public List<Test> tests() {
        return db.sql("select id, code, name, sample, price, unit, ref_low, ref_high, category, tat_hours, active "
                        + "from lab_test where tenant_id=? order by category, name")
                .param(Tenant.id()).query(Test.class).list();
    }

    @PostMapping("/tests")
    public List<Test> saveTest(@RequestBody Test t) {
        if (t.code() == null || t.code().isBlank() || t.name() == null || t.name().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Code and name are required");
        }
        if (t.id() == null) {
            db.sql("""
                    insert into lab_test (tenant_id, code, name, sample, price, unit, ref_low, ref_high, category, tat_hours, active)
                    values (?,?,?,?,?,?,?,?,?,?,?)""")
                    .params(Tenant.id(), t.code(), t.name(), t.sample() == null ? "Blood" : t.sample(),
                            t.price() == null ? BigDecimal.ZERO : t.price(), t.unit(), t.refLow(), t.refHigh(),
                            t.category() == null ? "Biochemistry" : t.category(), t.tatHours() <= 0 ? 24 : t.tatHours(), true)
                    .update();
        } else {
            db.sql("""
                    update lab_test set code=?, name=?, sample=?, price=?, unit=?, ref_low=?, ref_high=?, category=?, tat_hours=?, active=?
                    where tenant_id=? and id=?""")
                    .params(t.code(), t.name(), t.sample(), t.price(), t.unit(), t.refLow(), t.refHigh(), t.category(),
                            t.tatHours(), t.active(), Tenant.id(), t.id()).update();
        }
        return tests();
    }

    private List<OrderItem> items(long orderId) {
        return db.sql("""
                select i.id, i.test_id, t.code, t.name, t.unit, t.ref_low, t.ref_high, i.result, i.flag, t.price, t.tat_hours
                from lab_order_item i join lab_test t on t.id = i.test_id where i.order_id=? order by i.id""")
                .param(orderId).query(OrderItem.class).list();
    }

    private List<Order> query(String where, Object... params) {
        return db.sql("""
                select o.id, o.order_no, o.patient_id, p.full_name, p.uhid, p.gender, p.dob, d.full_name, o.status, o.priority,
                       o.ordered_at, o.collected_at, o.resulted_at, o.verified_at, o.invoice_id
                from lab_order o join patient p on p.id = o.patient_id left join doctor d on d.id = o.doctor_id
                """ + where).params(params)
                .query((rs, i) -> new Order(rs.getLong(1), rs.getString(2), rs.getLong(3), rs.getString(4), rs.getString(5),
                        rs.getString(6), rs.getDate(7) == null ? null : rs.getDate(7).toLocalDate(), rs.getString(8),
                        rs.getString(9), rs.getString(10), ts(rs, 11), ts(rs, 12), ts(rs, 13), ts(rs, 14),
                        (Long) rs.getObject(15, Long.class), items(rs.getLong(1))))
                .list();
    }

    private static LocalDateTime ts(java.sql.ResultSet rs, int col) throws java.sql.SQLException {
        var t = rs.getTimestamp(col);
        return t == null ? null : t.toLocalDateTime();
    }

    @GetMapping("/orders")
    public List<Order> orders(@RequestParam(required = false) Long patientId) {
        if (patientId != null) return query(" where o.tenant_id=? and o.patient_id=? order by o.id desc", Tenant.id(), patientId);
        return query(" where o.tenant_id=? order by o.id desc limit 200", Tenant.id());
    }

    public Order get(long id) {
        return query(" where o.tenant_id=? and o.id=?", Tenant.id(), id).stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Order not found"));
    }

    @PostMapping("/orders")
    @Transactional
    public Order create(@RequestBody NewOrder req) {
        java.util.LinkedHashSet<Long> testIds = new java.util.LinkedHashSet<>(req.testIds() == null ? List.of() : req.testIds());
        List<Long> pkgs = req.packageIds() == null ? List.of() : req.packageIds();
        for (Long p : pkgs) {
            testIds.addAll(db.sql("select t.test_id from lab_package_test t join lab_package p on p.id = t.package_id where p.id=? and p.tenant_id=?")
                    .params(p, Tenant.id()).query(Long.class).list());
        }
        if (req.patientId() == null || testIds.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Patient and tests are required");
        }
        String no = Numbers.next(db, "lab_order", "LAB");
        db.sql("insert into lab_order (tenant_id, order_no, patient_id, doctor_id, priority, package_id) values (?,?,?,?,?,?)")
                .params(Tenant.id(), no, req.patientId(), req.doctorId(), "STAT".equals(req.priority()) ? "STAT" : "ROUTINE",
                        pkgs.size() == 1 && (req.testIds() == null || req.testIds().isEmpty()) ? pkgs.get(0) : null).update();
        long id = db.sql("select id from lab_order where tenant_id=? and order_no=?").params(Tenant.id(), no)
                .query(Long.class).single();
        for (Long t : testIds) {
            db.sql("insert into lab_order_item (order_id, test_id) values (?,?)").params(id, t).update();
        }
        return get(id);
    }

    @PutMapping("/orders/{id}/status")
    public Order status(@PathVariable long id, @RequestBody Map<String, String> body) {
        String s = body.get("status");
        if (!STATUSES.contains(s)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown status");
        String stamp = switch (s) {
            case "COLLECTED" -> ", collected_at = current_timestamp";
            case "RESULTED" -> ", resulted_at = current_timestamp";
            case "VERIFIED" -> ", verified_at = current_timestamp";
            default -> "";
        };
        db.sql("update lab_order set status=?" + stamp + " where tenant_id=? and id=?").params(s, Tenant.id(), id).update();
        return get(id);
    }

    /** Saves results and flags each value against its reference range. */
    @PutMapping("/orders/{id}/results")
    @Transactional
    public Order results(@PathVariable long id, @RequestBody List<Result> results) {
        get(id); // tenant check
        for (Result r : results) {
            String flag = null;
            if (r.result() != null && !r.result().isBlank()) {
                Map<String, Object> range = db.sql("""
                        select t.ref_low, t.ref_high from lab_order_item i join lab_test t on t.id = i.test_id
                        where i.id=? and i.order_id=?""").params(r.itemId(), id).query().singleRow();
                flag = flag(r.result(), (BigDecimal) range.get("ref_low"), (BigDecimal) range.get("ref_high"));
            }
            db.sql("update lab_order_item set result=?, flag=? where id=? and order_id=?")
                    .params(r.result(), flag, r.itemId(), id).update();
        }
        db.sql("""
                update lab_order set status='RESULTED', resulted_at=current_timestamp,
                  collected_at = coalesce(collected_at, current_timestamp)
                where id=? and status in ('ORDERED','COLLECTED')""").param(id).update();
        return get(id);
    }

    /** Raises an invoice for the order's tests (once). */
    @PostMapping("/orders/{id}/bill")
    @Transactional
    public Order bill(@PathVariable long id) {
        Order o = get(id);
        if (o.invoiceId() != null) throw new ResponseStatusException(HttpStatus.CONFLICT, "Order already billed");
        var pkg = db.sql("select p.name, p.price from lab_order o join lab_package p on p.id = o.package_id where o.id=?")
                .param(id).query().listOfRows();
        var items = !pkg.isEmpty()
                ? List.of(new BillingController.Item(null, pkg.get(0).get("name") + " (package)", 1, (BigDecimal) pkg.get(0).get("price"),
                        BigDecimal.ZERO, (BigDecimal) pkg.get(0).get("price")))
                : o.items().stream().map(i -> new BillingController.Item(null, i.name() + " (" + i.code() + ")", 1,
                        i.price(), BigDecimal.ZERO, i.price())).toList();
        var inv = billing.create(new BillingController.NewInvoice(o.patientId(), items, BigDecimal.ZERO, null, null));
        db.sql("update lab_order set invoice_id=? where id=?").params(inv.invoice().id(), id).update();
        return get(id);
    }

    @GetMapping("/dashboard")
    public Map<String, Object> dashboard() {
        String t = Tenant.id();
        LocalDate today = LocalDate.now();
        List<Order> recent = query(" where o.tenant_id=? and o.ordered_at >= ? order by o.id desc", t, today.minusDays(30).atStartOfDay());
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ordersToday", recent.stream().filter(o -> !o.orderedAt().toLocalDate().isBefore(today)).count());
        Map<String, Long> stages = new LinkedHashMap<>();
        for (String s : List.of("ORDERED", "COLLECTED", "RESULTED", "VERIFIED")) {
            stages.put(s, recent.stream().filter(o -> o.status().equals(s)).count());
        }
        out.put("stages", stages);
        List<Long> tatMinutes = new ArrayList<>();
        List<Map<String, Object>> breaches = new ArrayList<>();
        LocalDateTime now = LocalDateTime.now();
        for (Order o : recent) {
            int allowed = o.items().stream().mapToInt(OrderItem::tatHours).max().orElse(24);
            LocalDateTime done = o.resultedAt() != null ? o.resultedAt() : null;
            long mins = Duration.between(o.orderedAt(), done == null ? now : done).toMinutes();
            if (done != null) tatMinutes.add(mins);
            if (mins > allowed * 60L && (done == null || "RESULTED".equals(o.status()) || "VERIFIED".equals(o.status()))) {
                if (done == null) {
                    breaches.add(Map.of("orderNo", o.orderNo(), "patient", o.patientName(), "hours", mins / 60, "allowed", allowed, "status", o.status()));
                }
            }
        }
        out.put("avgTatHours", tatMinutes.isEmpty() ? null : Math.round(tatMinutes.stream().mapToLong(Long::longValue).average().orElse(0) / 6.0) / 10.0);
        out.put("tatBreaches", breaches);
        out.put("abnormal", db.sql("""
                select o.order_no, p.full_name as patient, t.name as test, i.result, t.unit, i.flag
                from lab_order_item i join lab_order o on o.id = i.order_id join lab_test t on t.id = i.test_id
                join patient p on p.id = o.patient_id where o.tenant_id=? and i.flag in ('HIGH','LOW') order by o.id desc limit 8""")
                .param(t).query().listOfRows());
        out.put("byCategory", db.sql("""
                select t.category as label, count(*) as n from lab_order_item i join lab_order o on o.id = i.order_id
                join lab_test t on t.id = i.test_id where o.tenant_id=? and o.ordered_at >= ? group by t.category order by 2 desc""")
                .params(t, today.minusDays(30).atStartOfDay()).query().listOfRows());
        out.put("revenue30d", db.sql("""
                select coalesce(sum(t.price),0) from lab_order_item i join lab_order o on o.id = i.order_id
                join lab_test t on t.id = i.test_id where o.tenant_id=? and o.ordered_at >= ?""")
                .params(t, today.minusDays(30).atStartOfDay()).query(BigDecimal.class).single());
        out.put("stat", recent.stream().filter(o -> "STAT".equals(o.priority()) && !"VERIFIED".equals(o.status())).count());
        return out;
    }

    static String flag(String value, BigDecimal low, BigDecimal high) {
        try {
            BigDecimal v = new BigDecimal(value.trim());
            if (low != null && v.compareTo(low) < 0) return "LOW";
            if (high != null && v.compareTo(high) > 0) return "HIGH";
            return "NORMAL";
        } catch (NumberFormatException e) {
            return null;
        }
    }
}
