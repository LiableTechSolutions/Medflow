package com.medflow.pharmacy;

import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import com.medflow.platform.Tenant;
import jakarta.servlet.http.HttpServletRequest;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Returns. SALE: a customer brings medicines back — stock goes back to the same batch; the refund first clears what the
 * customer still owes on that bill, the rest is paid out (cash / UPI / card). SUPPLIER: medicines sent back to the
 * distributor at purchase cost, which lowers what we owe them. EXPIRY: expired or damaged stock written off at cost.
 */
@RestController
@RequestMapping("/api/v1/pharmacy/returns")
public class ReturnsController {
    private static final Set<String> REFUND = Set.of("CASH", "UPI", "CARD");
    private final JdbcClient db;
    private final PharmacyController pharmacy;

    public ReturnsController(JdbcClient db, PharmacyController pharmacy) {
        this.db = db;
        this.pharmacy = pharmacy;
    }

    public record SaleReturnLine(Long saleItemId, int qty) {}

    public record SaleReturn(List<SaleReturnLine> lines, String refundMethod, String reason) {}

    public record StockLine(Long itemId, int qty) {}

    public record StockReturn(Long supplierId, List<StockLine> lines, String reason) {}

    @GetMapping
    public List<Map<String, Object>> list(@RequestParam(required = false) LocalDate from, @RequestParam(required = false) LocalDate to) {
        LocalDate f = from == null ? LocalDate.now().minusDays(90) : from, t = to == null ? LocalDate.now() : to;
        return db.sql("""
                select r.id, r.return_no, r.kind, r.at, r.total, r.tax, r.refund_method, r.reason, r.by_user, s.sale_no,
                  coalesce(p.full_name, s.customer_name) as customer, sp.name as supplier,
                  (select count(*) from pharmacy_return_item i where i.return_id = r.id) as items
                from pharmacy_return r left join pharmacy_sale s on s.id = r.sale_id left join patient p on p.id = r.patient_id
                  left join supplier sp on sp.id = r.supplier_id
                where r.tenant_id=? and r.at >= ? and r.at < ? order by r.id desc""")
                .params(Tenant.id(), f.atStartOfDay(), t.plusDays(1).atStartOfDay()).query().listOfRows().stream().map(r -> {
                    Map<String, Object> m = new java.util.LinkedHashMap<>(r);
                    m.put("item_list", String.join(", ", db.sql("select name || ' x' || qty from pharmacy_return_item where return_id=? order by id")
                            .param(r.get("id")).query(String.class).list()));
                    return m;
                }).toList();
    }

    @PostMapping("/sale/{saleId}")
    @Transactional
    public Map<String, Object> saleReturn(@PathVariable long saleId, @RequestBody SaleReturn req, HttpServletRequest http) {
        String t = Tenant.id();
        AuthController.User user = (AuthController.User) http.getAttribute(AuthInterceptor.USER_ATTR);
        Map<String, Object> sale = db.sql("select id, sale_no, patient_id, total, returned, due from pharmacy_sale where tenant_id=? and id=?")
                .params(t, saleId).query().listOfRows().stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Bill not found"));
        if (req.lines() == null || req.lines().stream().noneMatch(l -> l.qty() > 0)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose what is being returned");
        String no = pharmacy.nextNo("RT-", "pharmacy_return", "return_no");
        long rid = insertReturn(no, "SALE", saleId, null, (Long) asLong(sale.get("patient_id")), req.reason(), user);
        BigDecimal total = BigDecimal.ZERO, tax = BigDecimal.ZERO;
        for (SaleReturnLine l : req.lines()) {
            if (l.qty() <= 0) continue;
            Map<String, Object> it = db.sql("select id, item_id, name, batch, qty, returned_qty, amount, tax from pharmacy_sale_item where sale_id=? and id=?")
                    .params(saleId, l.saleItemId()).query().listOfRows().stream().findFirst()
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "That medicine is not on this bill"));
            int sold = ((Number) it.get("qty")).intValue(), back = ((Number) it.get("returned_qty")).intValue();
            if (l.qty() > sold - back) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Only " + (sold - back) + " of " + it.get("name") + " can be returned");
            BigDecimal amt = ((BigDecimal) it.get("amount")).multiply(BigDecimal.valueOf(l.qty())).divide(BigDecimal.valueOf(sold), 2, RoundingMode.HALF_UP);
            BigDecimal tx = ((BigDecimal) it.get("tax")).multiply(BigDecimal.valueOf(l.qty())).divide(BigDecimal.valueOf(sold), 2, RoundingMode.HALF_UP);
            long itemId = ((Number) it.get("item_id")).longValue();
            db.sql("insert into pharmacy_return_item (return_id, item_id, sale_item_id, name, batch, qty, amount, tax) values (?,?,?,?,?,?,?,?)")
                    .params(rid, itemId, l.saleItemId(), it.get("name"), it.get("batch"), l.qty(), amt, tx).update();
            db.sql("update pharmacy_sale_item set returned_qty = returned_qty + ? where id=?").params(l.qty(), l.saleItemId()).update();
            db.sql("update inventory_item set qty = qty + ? where tenant_id=? and id=?").params(l.qty(), t, itemId).update();
            db.sql("insert into stock_txn (tenant_id, item_id, txn_type, qty, ref, user_name) values (?,?,?,?,?,?)")
                    .params(t, itemId, "RETURN", l.qty(), no + " · bill " + sale.get("sale_no"), user.fullName()).update();
            total = total.add(amt);
            tax = tax.add(tx);
        }
        // Refund: first reduce what is still owed on the bill, pay out the rest.
        BigDecimal due = (BigDecimal) sale.get("due");
        BigDecimal offDue = due.min(total), refund = total.subtract(offDue);
        String method = refund.signum() == 0 ? "ADJUST_DUE" : req.refundMethod() == null || !REFUND.contains(req.refundMethod()) ? "CASH" : req.refundMethod();
        db.sql("update pharmacy_return set total=?, tax=?, refund_method=? where id=?").params(total, tax, method, rid).update();
        BigDecimal returned = ((BigDecimal) sale.get("returned")).add(total);
        String status = returned.compareTo((BigDecimal) sale.get("total")) >= 0 ? "RETURNED" : "PART_RETURNED";
        db.sql("update pharmacy_sale set returned=?, due=due-?, status=? where id=?").params(returned, offDue, status, saleId).update();
        if (refund.signum() > 0) {
            db.sql("insert into pharmacy_payment (tenant_id, sale_id, patient_id, kind, method, amount, ref, by_user) values (?,?,?,?,?,?,?,?)")
                    .params(t, saleId, sale.get("patient_id"), "REFUND", method, refund.negate(), no, user.fullName()).update();
        }
        return Map.of("returnNo", no, "total", total, "refund", refund, "offDue", offDue, "refundMethod", method, "sale", pharmacy.sale(saleId));
    }

    @PostMapping("/supplier")
    @Transactional
    public Map<String, Object> supplierReturn(@RequestBody StockReturn req, HttpServletRequest http) {
        if (req.supplierId() == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose the supplier");
        return stockOut("SUPPLIER", req, http);
    }

    @PostMapping("/expiry")
    @Transactional
    public Map<String, Object> expiryWriteOff(@RequestBody StockReturn req, HttpServletRequest http) {
        return stockOut("EXPIRY", new StockReturn(null, req.lines(), req.reason()), http);
    }

    private Map<String, Object> stockOut(String kind, StockReturn req, HttpServletRequest http) {
        String t = Tenant.id();
        AuthController.User user = (AuthController.User) http.getAttribute(AuthInterceptor.USER_ATTR);
        if (req.lines() == null || req.lines().stream().noneMatch(l -> l.qty() > 0)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose the medicines and quantities");
        String no = pharmacy.nextNo(kind.equals("EXPIRY") ? "WO-" : "SR-", "pharmacy_return", "return_no");
        long rid = insertReturn(no, kind, null, req.supplierId(), null, req.reason(), user);
        BigDecimal total = BigDecimal.ZERO;
        for (StockLine l : req.lines()) {
            if (l.qty() <= 0) continue;
            Map<String, Object> it = db.sql("select id, name, batch, qty, purchase_rate, pack_size from inventory_item where tenant_id=? and id=?")
                    .params(t, l.itemId()).query().listOfRows().stream().findFirst()
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Medicine not found"));
            if (((Number) it.get("qty")).intValue() < l.qty()) throw new ResponseStatusException(HttpStatus.CONFLICT, "Only " + it.get("qty") + " in stock of " + it.get("name"));
            BigDecimal amt = ((BigDecimal) it.get("purchase_rate")).multiply(BigDecimal.valueOf(l.qty()))
                    .divide(BigDecimal.valueOf(Math.max(1, ((Number) it.get("pack_size")).intValue())), 2, RoundingMode.HALF_UP);
            db.sql("insert into pharmacy_return_item (return_id, item_id, name, batch, qty, amount) values (?,?,?,?,?,?)")
                    .params(rid, l.itemId(), it.get("name"), it.get("batch"), l.qty(), amt).update();
            db.sql("update inventory_item set qty = qty - ? where tenant_id=? and id=?").params(l.qty(), t, l.itemId()).update();
            db.sql("insert into stock_txn (tenant_id, item_id, txn_type, qty, ref, user_name) values (?,?,?,?,?,?)")
                    .params(t, l.itemId(), kind.equals("EXPIRY") ? "WRITEOFF" : "SUP_RETURN", -l.qty(), no + (req.reason() == null ? "" : " · " + req.reason()), user.fullName()).update();
            total = total.add(amt);
        }
        db.sql("update pharmacy_return set total=? where id=?").params(total, rid).update();
        return Map.of("returnNo", no, "total", total);
    }

    private long insertReturn(String no, String kind, Long saleId, Long supplierId, Long patientId, String reason, AuthController.User user) {
        db.sql("insert into pharmacy_return (tenant_id, return_no, kind, sale_id, supplier_id, patient_id, reason, by_user) values (?,?,?,?,?,?,?,?)")
                .params(Tenant.id(), no, kind, saleId, supplierId, patientId, InventoryController.blank(reason), user.fullName()).update();
        return db.sql("select id from pharmacy_return where tenant_id=? and return_no=?").params(Tenant.id(), no).query(Long.class).single();
    }

    private static Object asLong(Object o) {
        return o == null ? null : ((Number) o).longValue();
    }
}
