package com.medflow.platform;

import jakarta.servlet.http.HttpServletRequest;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;

/** Global search across every module the user may view (command bar / Ctrl+K). */
@RestController
@RequestMapping("/api/v1/search")
public class SearchController {
    private final JdbcClient db;
    private final AccessService access;

    public SearchController(JdbcClient db, AccessService access) {
        this.db = db;
        this.access = access;
    }

    private record Source(String module, String type, String sql, String link) {}

    // Each query returns (id, title, subtitle) for the tenant and a LIKE pattern
    private static final List<Source> SOURCES = List.of(
            new Source("PAT", "Patient", "select id, full_name, uhid || ' · ' || coalesce(phone,'') from patient where tenant_id=? and (lower(full_name) like ? or lower(uhid) like ? or coalesce(phone,'') like ?)", "/app/patients/{id}"),
            new Source("BIL", "Invoice", "select i.id, i.invoice_no, p.full_name || ' · ' || i.status from invoice i join patient p on p.id = i.patient_id where i.tenant_id=? and (lower(i.invoice_no) like ? or lower(p.full_name) like ? or p.phone like ?)", "/app/billing?invoice={id}"),
            new Source("LAB", "Lab order", "select o.id, o.order_no, p.full_name || ' · ' || o.status from lab_order o join patient p on p.id = o.patient_id where o.tenant_id=? and (lower(o.order_no) like ? or lower(p.full_name) like ? or p.phone like ?)", "/app/lab?tab=worklist"),
            new Source("LAB", "Lab test", "select id, name, code || ' · ' || category from lab_test where tenant_id=? and (lower(name) like ? or lower(code) like ? or lower(category) like ?)", "/app/lab?tab=catalog"),
            new Source("LAB", "Home collection", "select id, order_no, customer_name || ' · ' || status from customer_order where tenant_id=? and order_type='LAB' and (lower(order_no) like ? or lower(customer_name) like ? or coalesce(phone,'') like ?)", "/app/lab?tab=bookings"),
            new Source("PHM", "Medicine / item", "select id, name, sku || ' · ' || qty || ' in stock' from inventory_item where tenant_id=? and (lower(name) like ? or lower(sku) like ? or lower(coalesce(batch,'')) like ?)", "/app/pharmacy?tab=inventory"),
            new Source("PHM", "Pharmacy bill", "select id, sale_no, customer_name || ' · ' || method from pharmacy_sale where tenant_id=? and (lower(sale_no) like ? or lower(customer_name) like ? or lower(method) like ?)", "/app/pharmacy?tab=sales"),
            new Source("PHM", "Pharmacy order", "select id, order_no, customer_name || ' · ' || status from customer_order where tenant_id=? and order_type='PHARMACY' and (lower(order_no) like ? or lower(customer_name) like ? or coalesce(phone,'') like ?)", "/app/pharmacy?tab=orders"),
            new Source("PHM", "Purchase order", "select p.id, p.po_no, s.name || ' · ' || p.status from purchase_order p join supplier s on s.id = p.supplier_id where p.tenant_id=? and (lower(p.po_no) like ? or lower(s.name) like ? or lower(p.status) like ?)", "/app/pharmacy?tab=purchase"),
            new Source("PHM", "Supplier", "select id, name, coalesce(phone,'') from supplier where tenant_id=? and (lower(name) like ? or coalesce(phone,'') like ? or lower(coalesce(gstin,'')) like ?)", "/app/pharmacy?tab=suppliers"),
            new Source("APT", "Doctor", "select id, full_name, specialty from doctor where tenant_id=? and (lower(full_name) like ? or lower(specialty) like ? or lower(coalesce(qualification,'')) like ?)", "/app/appointments"));

    @GetMapping
    public List<Map<String, Object>> search(@RequestParam String q, HttpServletRequest req) {
        String term = q == null ? "" : q.trim().toLowerCase();
        if (term.length() < 2) return List.of();
        AuthController.User u = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        var perms = access.forUser(u);
        var enabled = db.sql("select code from module_registry where tenant_id=? and enabled=true").param(Tenant.id()).query(String.class).list();
        String like = "%" + term + "%";
        List<Map<String, Object>> out = new ArrayList<>();
        for (Source s : SOURCES) {
            var p = perms.get(s.module());
            if (p == null || !p.view() || !enabled.contains(s.module())) continue;
            db.sql(s.sql() + " order by 1 desc limit 5").params(Tenant.id(), like, like, like)
                    .query((rs, i) -> {
                        Map<String, Object> m = new LinkedHashMap<>();
                        m.put("type", s.type());
                        m.put("title", rs.getString(2));
                        m.put("subtitle", rs.getString(3));
                        m.put("link", s.link().replace("{id}", String.valueOf(rs.getLong(1))));
                        return out.add(m);
                    }).list();
        }
        return out;
    }
}
