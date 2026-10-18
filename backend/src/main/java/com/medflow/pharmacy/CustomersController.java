package com.medflow.pharmacy;

import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import com.medflow.platform.Tenant;
import jakarta.servlet.http.HttpServletRequest;
import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Pharmacy customers: who buys, how much, what they owe (credit bills) and what they buy regularly (for refill reminders).
 * A payment towards dues clears the oldest unpaid bills first.
 */
@RestController
@RequestMapping("/api/v1/pharmacy/customers")
public class CustomersController {
    private final JdbcClient db;

    public CustomersController(JdbcClient db) {
        this.db = db;
    }

    public record Collect(BigDecimal amount, String method, String ref) {}

    @GetMapping
    public List<Map<String, Object>> list(@RequestParam(required = false) String q, @RequestParam(required = false) Boolean withDues) {
        String like = "%" + (q == null ? "" : q.trim().toLowerCase()) + "%";
        return db.sql("""
                select p.id, p.uhid, p.full_name, p.phone, count(s.id) as bills, coalesce(sum(s.total - s.returned), 0) as spent,
                  coalesce(sum(s.due), 0) as due, max(s.sale_at) as last_visit
                from patient p join pharmacy_sale s on s.patient_id = p.id
                where p.tenant_id = ? and (lower(p.full_name) like ? or coalesce(p.phone,'') like ? or lower(p.uhid) like ?)
                group by p.id, p.uhid, p.full_name, p.phone""" + (Boolean.TRUE.equals(withDues) ? " having sum(s.due) > 0" : "")
                + " order by max(s.sale_at) desc")
                .params(Tenant.id(), like, like, like).query().listOfRows();
    }

    @GetMapping("/{patientId}")
    public Map<String, Object> detail(@PathVariable long patientId) {
        String t = Tenant.id();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("customer", db.sql("select id, uhid, full_name, phone from patient where tenant_id=? and id=?").params(t, patientId).query().listOfRows()
                .stream().findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Customer not found")));
        out.put("bills", db.sql("""
                select id, sale_no, sale_at, total, paid, due, returned, status, method from pharmacy_sale
                where tenant_id=? and patient_id=? order by sale_at desc""").params(t, patientId).query().listOfRows());
        out.put("payments", db.sql("""
                select pp.kind, pp.method, pp.amount, pp.at, pp.ref, s.sale_no from pharmacy_payment pp left join pharmacy_sale s on s.id = pp.sale_id
                where pp.tenant_id=? and pp.patient_id=? order by pp.at desc""").params(t, patientId).query().listOfRows());
        // What they buy again and again (bought on 2+ bills) — refill candidates.
        out.put("regulars", db.sql("""
                select si.name, count(distinct s.id) as times, sum(si.qty) as qty, max(s.sale_at) as last_bought
                from pharmacy_sale_item si join pharmacy_sale s on s.id = si.sale_id
                where s.tenant_id=? and s.patient_id=? group by si.name having count(distinct s.id) >= 2 order by 2 desc""")
                .params(t, patientId).query().listOfRows());
        out.put("due", db.sql("select coalesce(sum(due),0) from pharmacy_sale where tenant_id=? and patient_id=?").params(t, patientId).query(BigDecimal.class).single());
        return out;
    }

    @PostMapping("/{patientId}/collect")
    @Transactional
    public Map<String, Object> collect(@PathVariable long patientId, @RequestBody Collect c, HttpServletRequest http) {
        if (c.amount() == null || c.amount().signum() <= 0) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter the amount received");
        if (!PharmacyController.PAY_METHODS.contains(c.method())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Payment method must be CASH, UPI or CARD");
        String t = Tenant.id();
        AuthController.User user = (AuthController.User) http.getAttribute(AuthInterceptor.USER_ATTR);
        BigDecimal owed = db.sql("select coalesce(sum(due),0) from pharmacy_sale where tenant_id=? and patient_id=?").params(t, patientId).query(BigDecimal.class).single();
        if (owed.signum() == 0) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Nothing is due from this customer");
        if (c.amount().compareTo(owed) > 0) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Only " + owed + " is due");
        BigDecimal left = c.amount();
        for (Map<String, Object> s : db.sql("select id, due from pharmacy_sale where tenant_id=? and patient_id=? and due > 0 order by sale_at, id")
                .params(t, patientId).query().listOfRows()) {
            if (left.signum() <= 0) break;
            BigDecimal take = left.min((BigDecimal) s.get("due"));
            db.sql("update pharmacy_sale set due = due - ?, paid = paid + ? where id=?").params(take, take, s.get("id")).update();
            db.sql("insert into pharmacy_payment (tenant_id, sale_id, patient_id, kind, method, amount, ref, by_user) values (?,?,?,?,?,?,?,?)")
                    .params(t, s.get("id"), patientId, "COLLECTION", c.method(), take, InventoryController.blank(c.ref()), user.fullName()).update();
            left = left.subtract(take);
        }
        return detail(patientId);
    }
}
