package com.medflow.messaging;

import com.medflow.files.PdfService;
import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import com.medflow.platform.Tenant;
import jakarta.servlet.http.HttpServletRequest;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Settings → Email & SMS (administrators), sending (with a bill PDF attached when asked), the message log and resend. */
@RestController
@RequestMapping("/api/v1/messaging")
public class MessagingController {
    static final Set<String> PUBLIC = Set.of("email.host", "email.port", "email.username", "email.security", "email.from", "email.fromName",
            "sms.provider", "sms.sender", "sms.accountSid", "sms.urlTemplate", "sms.baseUrl");
    static final Set<String> SECRET = Set.of("email.password", "sms.apiKey", "sms.authToken");
    private final JdbcClient db;
    private final MessagingService msg;
    private final PdfService pdf;

    public MessagingController(JdbcClient db, MessagingService msg, PdfService pdf) {
        this.db = db;
        this.msg = msg;
        this.pdf = pdf;
    }

    public record Send(String channel, String to, String subject, String body, String attach, Long attachId, String context) {}

    @GetMapping("/settings")
    public Map<String, Object> settings(HttpServletRequest req) {
        admin(req);
        Map<String, Object> m = new LinkedHashMap<>();
        PUBLIC.forEach(k -> m.put(k, msg.cfg(Tenant.id(), "tenant", k, "")));
        SECRET.forEach(k -> m.put(k + "Set", !msg.cfg(Tenant.id(), "secret", k, "").isEmpty()));
        m.put("emailReady", msg.emailReady(Tenant.id()));
        m.put("smsReady", msg.smsReady(Tenant.id()));
        return m;
    }

    @PutMapping("/settings")
    public Map<String, Object> save(@RequestBody Map<String, String> body, HttpServletRequest req) {
        admin(req);
        body.forEach((k, v) -> {
            if (PUBLIC.contains(k)) msg.set(Tenant.id(), "tenant", k, v == null ? "" : v.trim());
            else if (SECRET.contains(k) && v != null && !v.isBlank()) msg.set(Tenant.id(), "secret", k, v.trim());
        });
        return settings(req);
    }

    @PostMapping("/send")
    public Map<String, Object> send(@RequestBody Send s, HttpServletRequest req) {
        AuthController.User me = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        String channel = s.channel() == null ? "" : s.channel().toUpperCase();
        if (!Set.of("EMAIL", "SMS").contains(channel)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Channel must be EMAIL or SMS");
        if (s.to() == null || s.to().isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter who to send it to");
        if ("EMAIL".equals(channel) && !s.to().matches("[^@\\s]+@[^@\\s]+\\.[^@\\s]+")) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter a valid email address");
        if ("SMS".equals(channel) && s.to().replaceAll("\\D", "").length() < 10) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter a valid mobile number");
        if (s.body() == null || s.body().isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Write a message");
        if ("EMAIL".equals(channel) && !msg.emailReady(Tenant.id())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Email is not set up yet (Settings → Email & SMS)");
        if ("SMS".equals(channel) && !msg.smsReady(Tenant.id())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "SMS is not set up yet (Settings → Email & SMS)");
        MessagingService.Attachment att = null;
        if ("EMAIL".equals(channel) && s.attach() != null && s.attachId() != null) {
            att = switch (s.attach()) {
                case "pharmacy-sale" -> new MessagingService.Attachment("Bill-" + s.attachId() + ".pdf", "application/pdf", pdf.pharmacySale(s.attachId()));
                case "invoice" -> new MessagingService.Attachment("Invoice-" + s.attachId() + ".pdf", "application/pdf", pdf.invoice(s.attachId()));
                default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown attachment");
            };
        }
        long id = msg.send(Tenant.id(), channel, s.to().trim(), s.subject(), s.body().trim(), att, s.context(), me.email());
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", id);
        out.put("status", msg.status(id));
        out.put("error", db.sql("select error from message_outbox where id=?").param(id).query(String.class).optional().orElse(null));
        return out;
    }

    /** Sends a test to check the settings. */
    @PostMapping("/test")
    public Map<String, Object> test(@RequestBody Map<String, String> body, HttpServletRequest req) {
        admin(req);
        String channel = body.getOrDefault("channel", "EMAIL");
        return send(new Send(channel, body.get("to"), "Test from " + msg.cfg(Tenant.id(), "tenant", "brand.name", "MedFlow"),
                "This is a test message from MedFlow. If you can read it, " + ("EMAIL".equalsIgnoreCase(channel) ? "email" : "SMS") + " is working.",
                null, null, "test"), req);
    }

    @GetMapping("/messages")
    public List<Map<String, Object>> messages(HttpServletRequest req) {
        AuthController.User me = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        StringBuilder sql = new StringBuilder("select id, channel, recipient, subject, body, attachment, context, status, error, attempts, sent_by, created_at, sent_at from message_outbox where tenant_id=?");
        List<Object> args = new ArrayList<>(List.of(Tenant.id()));
        if (!me.isAdmin()) { sql.append(" and sent_by=?"); args.add(me.email()); }
        // One-time codes never appear in the log.
        sql.append(" and coalesce(context,'') <> 'otp' order by id desc limit 500");
        return db.sql(sql.toString()).params(args).query().listOfRows();
    }

    @PostMapping("/messages/{id}/retry")
    public Map<String, Object> retry(@PathVariable long id, HttpServletRequest req) {
        req.getAttribute(AuthInterceptor.USER_ATTR);
        if (db.sql("select count(*) from message_outbox where tenant_id=? and id=?").params(Tenant.id(), id).query(Long.class).single() == 0) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Message not found");
        }
        db.sql("update message_outbox set attempts=0 where id=?").param(id).update();
        return Map.of("id", id, "status", msg.deliver(Tenant.id(), id, null));
    }

    private static void admin(HttpServletRequest req) {
        AuthController.User me = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        if (me == null || !me.isAdmin()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only an administrator can change email and SMS settings");
    }
}
