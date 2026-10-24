package com.medflow.notify;

import com.medflow.license.LicenseService;
import com.medflow.platform.AccessService;
import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import com.medflow.platform.Tenant;
import jakarta.servlet.http.HttpServletRequest;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;

/**
 * The bell: things that need someone's attention, worked out live from the data and shown only to people whose role
 * covers that area (low stock, expiring batches, customer dues, new online bookings, leave to approve, messages that
 * failed, licence ending). Reading a note hides it for that person; daily notes come back the next day if still true.
 */
@RestController
@RequestMapping("/api/v1/notifications")
public class NotificationController {
    private final JdbcClient db;
    private final AccessService access;
    private final LicenseService license;

    public NotificationController(JdbcClient db, AccessService access, LicenseService license) {
        this.db = db;
        this.access = access;
        this.license = license;
    }

    public record Note(String key, String kind, String severity, String title, String detail, String link) {}

    @GetMapping
    public Map<String, Object> list(HttpServletRequest req) {
        AuthController.User me = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        String t = Tenant.id();
        String day = LocalDate.now().toString();
        var perms = access.forUser(me);
        Set<String> on = Set.copyOf(db.sql("select code from module_registry where tenant_id=? and enabled and licensed").param(t).query(String.class).list());
        java.util.function.Predicate<String> may = m -> me.isAdmin() || (on.contains(m) && perms.get(m) != null && perms.get(m).view());
        List<Note> notes = new ArrayList<>();

        if (on.contains("PHM") && may.test("PHM")) {
            long low = db.sql("select count(*) from (select sku from inventory_item where tenant_id=? and active=true group by sku having sum(qty) <= max(reorder_level)) x")
                    .param(t).query(Long.class).single();
            if (low > 0) notes.add(new Note("low-stock-" + day, "stock", "warn", low + " medicines at or below reorder level", "Order them before they run out",
                    "/app/pharmacy?tab=inventory"));
            long exp = db.sql("select count(*) from inventory_item where tenant_id=? and qty > 0 and expiry is not null and expiry <= ?")
                    .params(t, LocalDate.now().plusDays(30)).query(Long.class).single();
            if (exp > 0) notes.add(new Note("expiring-" + day, "expiry", "bad", exp + " batches expire within 30 days (or already have)", "Sell first, return to the supplier or write off",
                    "/app/pharmacy?tab=returns"));
            BigDecimal dues = db.sql("select coalesce(sum(due),0) from pharmacy_sale where tenant_id=?").param(t).query(BigDecimal.class).single();
            if (dues.signum() > 0) notes.add(new Note("dues-" + day, "money", "info", "Customers owe ₹" + dues.setScale(0, java.math.RoundingMode.HALF_UP), "Collect or send a reminder",
                    "/app/pharmacy?tab=customers"));
        }
        if (on.contains("APT") && may.test("APT")) {
            db.sql("""
                    select a.id, a.guest_name, a.appt_date, a.start_time, d.full_name as doctor from appointment a join doctor d on d.id = a.doctor_id
                    where a.tenant_id=? and a.source='ONLINE' and a.status='BOOKED' and a.appt_date >= ? order by a.id desc limit 20""")
                    .params(t, LocalDate.now()).query().listOfRows().forEach(r -> notes.add(new Note("booking-" + r.get("id"), "booking", "info",
                            "Online booking: " + (r.get("guest_name") == null ? "patient" : r.get("guest_name")),
                            r.get("appt_date") + " " + r.get("start_time") + " with " + r.get("doctor"), "/app/appointments")));
        }
        if (on.contains("HRM") && (me.isAdmin() || may.test("HRM"))) {
            db.sql("""
                    select l.id, s.full_name, l.from_date, l.to_date, l.leave_type from leave_request l join staff s on s.id = l.staff_id
                    where l.tenant_id=? and l.status='PENDING' order by l.from_date""").param(t).query().listOfRows()
                    .forEach(r -> notes.add(new Note("leave-" + r.get("id"), "leave", "info", "Leave to approve: " + r.get("full_name"),
                            r.get("leave_type") + " " + r.get("from_date") + " – " + r.get("to_date"), "/app/hr")));
        }
        if (on.contains("WAP") && may.test("WAP")) {
            long failed = db.sql("select count(*) from whatsapp_message where tenant_id=? and status='FAILED' and created_at >= ?")
                    .params(t, LocalDate.now().minusDays(7).atStartOfDay()).query(Long.class).single();
            if (failed > 0) notes.add(new Note("wa-failed-" + day, "message", "bad", failed + " WhatsApp messages failed this week", "Open the message log to resend",
                    "/app/whatsapp?tab=messages"));
        }
        if (me.isAdmin()) {
            long failed = db.sql("select count(*) from message_outbox where tenant_id=? and status='FAILED' and created_at >= ?")
                    .params(t, LocalDate.now().minusDays(7).atStartOfDay()).query(Long.class).single();
            if (failed > 0) notes.add(new Note("outbox-failed-" + day, "message", "bad", failed + " emails / SMS failed this week", "Check Settings → Email & SMS",
                    "/app/settings?tab=messaging"));
            if (license.isClient()) {
                var s = license.state();
                if (s.status() != LicenseService.Status.VALID) notes.add(new Note("licence-" + s.status() + "-" + day, "licence",
                        s.writeAllowed() ? "warn" : "bad", "Licence: " + s.status().name().toLowerCase().replace('_', ' '),
                        s.message() == null ? "" : s.message(), "/app/settings?tab=license"));
            }
        }
        Set<String> read = Set.copyOf(db.sql("select note_key from notification_read where user_id=?").param(me.id()).query(String.class).list());
        List<Note> unread = notes.stream().filter(n -> !read.contains(n.key())).toList();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("unread", unread.size());
        out.put("items", notes.stream().map(n -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("key", n.key()); m.put("kind", n.kind()); m.put("severity", n.severity()); m.put("title", n.title());
            m.put("detail", n.detail()); m.put("link", n.link()); m.put("read", read.contains(n.key()));
            return m;
        }).toList());
        return out;
    }

    @PostMapping("/read")
    public Map<String, Object> read(@RequestBody List<String> keys, HttpServletRequest req) {
        AuthController.User me = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        for (String k : keys) {
            if (k == null || k.length() > 120) continue;
            if (db.sql("select count(*) from notification_read where user_id=? and note_key=?").params(me.id(), k).query(Long.class).single() == 0) {
                db.sql("insert into notification_read (user_id, note_key) values (?,?)").params(me.id(), k).update();
            }
        }
        // Old read marks (daily keys) are cleaned up after a month.
        db.sql("delete from notification_read where user_id=? and at < ?").params(me.id(), LocalDate.now().minusDays(30).atStartOfDay()).update();
        return list(req);
    }
}
