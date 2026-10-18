package com.medflow.whatsapp;

import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import com.medflow.platform.Tenant;
import jakarta.servlet.http.HttpServletRequest;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * WhatsApp module (WAP). Messages to any number, saved as a patient or not. Two ways, per workspace:
 *
 * LINK (default, free, nothing to set up): MedFlow opens WhatsApp (app or web) on the user's computer with the number and
 * message filled in; the user presses Send.
 *
 * EVOLUTION (automatic): the hospital links its own WhatsApp number to an Evolution API server by scanning a QR code;
 * MedFlow sends directly. Messages that can't go out right now wait in the outbox (see WhatsAppService).
 *
 * Module access: view = see the message log, edit = send. Settings and the connection need an administrator.
 */
@RestController
@RequestMapping("/api/v1/whatsapp")
public class WhatsAppController {
    static final List<String> MODES = List.of("LINK", "EVOLUTION");
    static final int MAX_BULK = 500;
    private final JdbcClient db;
    private final WhatsAppService wa;

    public WhatsAppController(JdbcClient db, WhatsAppService wa) {
        this.db = db;
        this.wa = wa;
    }

    public record SettingsForm(String mode, String countryCode, String linkTarget, String evolutionUrl, String evolutionApiKey,
                               String evolutionInstance) {}

    public record SendForm(String phone, String text, Long patientId, String name, String context, WhatsAppService.Attachment attachment) {}

    public record Recipient(String phone, Long patientId, String name) {}

    public record BulkForm(List<Recipient> recipients, String text, String context) {}

    @GetMapping("/settings")
    public Map<String, Object> settings(HttpServletRequest req) {
        admin(req);
        String t = Tenant.id();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("mode", wa.mode(t));
        m.put("countryCode", wa.cfg(t, "tenant", "whatsapp.countryCode", "91"));
        m.put("linkTarget", wa.cfg(t, "tenant", "whatsapp.linkTarget", "AUTO"));
        m.put("evolutionUrl", wa.cfg(t, "secret", "whatsapp.evolution.url", ""));
        m.put("evolutionInstance", wa.cfg(t, "secret", "whatsapp.evolution.instance", "medflow"));
        String key = wa.cfg(t, "secret", "whatsapp.evolution.apiKey", "");
        m.put("evolutionApiKeySet", !key.isEmpty());
        m.put("evolutionApiKeyHint", key.length() > 4 ? "••••" + key.substring(key.length() - 4) : key.isEmpty() ? "" : "••••");
        return m;
    }

    @PutMapping("/settings")
    public Map<String, Object> save(@RequestBody SettingsForm f, HttpServletRequest req) {
        admin(req);
        String t = Tenant.id();
        if (f.mode() != null) {
            if (!MODES.contains(f.mode())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown WhatsApp mode");
            wa.set(t, "tenant", "whatsapp.mode", f.mode());
        }
        if (f.countryCode() != null) wa.set(t, "tenant", "whatsapp.countryCode", f.countryCode().replaceAll("\\D", ""));
        if (f.linkTarget() != null) wa.set(t, "tenant", "whatsapp.linkTarget", f.linkTarget());
        if (f.evolutionUrl() != null) wa.set(t, "secret", "whatsapp.evolution.url", f.evolutionUrl().trim());
        if (f.evolutionInstance() != null) wa.set(t, "secret", "whatsapp.evolution.instance", f.evolutionInstance().trim());
        // The key is never sent back; an empty value keeps the saved one.
        if (f.evolutionApiKey() != null && !f.evolutionApiKey().isBlank()) wa.set(t, "secret", "whatsapp.evolution.apiKey", f.evolutionApiKey().trim());
        return settings(req);
    }

    @GetMapping("/connection")
    public Map<String, Object> connection(HttpServletRequest req) {
        admin(req);
        try {
            return Map.of("state", wa.evolution(Tenant.id()).state());
        } catch (EvolutionClient.WhatsAppException e) {
            return Map.of("state", "error", "message", e.getMessage());
        }
    }

    /** Starts linking the hospital's WhatsApp number: returns a QR code to scan, or a pairing code when a phone number is given. */
    @PostMapping("/connection")
    public Map<String, Object> connect(@RequestBody(required = false) Map<String, String> body, HttpServletRequest req) {
        admin(req);
        String pair = body == null ? null : body.get("pairPhone");
        try {
            return wa.evolution(Tenant.id()).connect(pair == null || pair.isBlank() ? null : wa.number(Tenant.id(), pair));
        } catch (EvolutionClient.WhatsAppException e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, e.getMessage());
        }
    }

    @DeleteMapping("/connection")
    public Map<String, Object> disconnect(HttpServletRequest req) {
        admin(req);
        try {
            wa.evolution(Tenant.id()).logout();
        } catch (EvolutionClient.WhatsAppException e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, e.getMessage());
        }
        return Map.of("state", "close");
    }

    /**
     * LINK: records the message and returns the WhatsApp link to open. EVOLUTION: sends now and returns SENT; QUEUED when
     * the server can't be reached (sent automatically later); FAILED with the reason. A link is always included as a fallback.
     */
    @PostMapping("/send")
    public Map<String, Object> send(@RequestBody SendForm f, HttpServletRequest req) {
        AuthController.User me = user(req);
        String t = Tenant.id();
        String number = wa.number(t, f.phone());
        String text = text(f.text());
        String mode = wa.mode(t);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("phone", number);
        out.put("link", wa.link(t, number, text));
        out.put("mode", mode);
        String attachment = f.attachment() == null ? null : f.attachment().fileName();
        if (!"EVOLUTION".equals(mode)) {
            wa.record(t, number, f.patientId(), f.name(), text, attachment, "LINK", "OPENED", f.context(), me.email());
            out.put("status", "OPENED");
            return out;
        }
        long id = wa.record(t, number, f.patientId(), f.name(), text, attachment, "EVOLUTION", "SENDING", f.context(), me.email());
        String status = wa.deliver(t, id, f.attachment());
        out.put("id", id);
        out.put("status", status);
        if (!"SENT".equals(status)) out.put("error", db.sql("select error from whatsapp_message where id=?").param(id).query(String.class).single());
        return out;
    }

    /**
     * A message to a list (e.g. refill reminders). {name} in the text becomes each person's name. With a connected number
     * everything is queued and goes out in the background; with LINK the list of links comes back to open one by one.
     */
    @PostMapping("/send-bulk")
    public Map<String, Object> bulk(@RequestBody BulkForm f, HttpServletRequest req) {
        AuthController.User me = user(req);
        String t = Tenant.id();
        if (f.recipients() == null || f.recipients().isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Add at least one number");
        if (f.recipients().size() > MAX_BULK) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "At most " + MAX_BULK + " numbers at a time");
        String tpl = text(f.text());
        boolean auto = "EVOLUTION".equals(wa.mode(t));
        List<Map<String, Object>> items = new ArrayList<>();
        List<String> skipped = new ArrayList<>();
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (Recipient r : f.recipients()) {
            String number;
            try {
                number = wa.number(t, r.phone());
            } catch (ResponseStatusException e) {
                skipped.add(r.name() == null ? String.valueOf(r.phone()) : r.name() + " (" + r.phone() + ")");
                continue;
            }
            if (!seen.add(number)) continue; // same number twice (e.g. a family) gets one message
            String body = tpl.replace("{name}", r.name() == null ? "" : r.name()).replaceAll(" {2,}", " ");
            long id = wa.record(t, number, r.patientId(), r.name(), body, null, auto ? "EVOLUTION" : "LINK", auto ? "QUEUED" : "OPENED", f.context(), me.email());
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("id", id);
            item.put("phone", number);
            item.put("name", r.name());
            item.put("link", wa.link(t, number, body));
            items.add(item);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("mode", auto ? "EVOLUTION" : "LINK");
        out.put("queued", auto ? items.size() : 0);
        out.put("items", items);
        out.put("skipped", skipped);
        return out;
    }

    /** Puts a failed (or still queued) message back in the outbox to be sent now. */
    @PostMapping("/messages/{id}/retry")
    public Map<String, Object> retry(@PathVariable long id, HttpServletRequest req) {
        user(req);
        String t = Tenant.id();
        String channel = db.sql("select channel from whatsapp_message where id=? and tenant_id=?").params(id, t).query(String.class).optional()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Message not found"));
        if (!"EVOLUTION".equals(channel)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Only messages sent through the connected number can be resent here");
        db.sql("update whatsapp_message set attempts=0 where id=?").param(id).update();
        String status = wa.deliver(t, id, null);
        return Map.of("id", id, "status", status);
    }

    /** Recent messages (all for administrators; your own for everyone else), optionally for one patient. */
    @GetMapping("/messages")
    public List<Map<String, Object>> messages(@RequestParam(required = false) Long patientId, HttpServletRequest req) {
        AuthController.User me = user(req);
        StringBuilder sql = new StringBuilder("""
                select m.id, m.phone, m.patient_id, coalesce(p.full_name, m.recipient_name) as patient_name, m.body, m.attachment, m.channel,
                       m.status, m.error, m.context, m.sent_by, m.created_at, m.sent_at, m.attempts
                from whatsapp_message m left join patient p on p.id = m.patient_id where m.tenant_id = ?""");
        List<Object> args = new ArrayList<>(List.of(Tenant.id()));
        if (patientId != null) { sql.append(" and m.patient_id = ?"); args.add(patientId); }
        if (!me.isAdmin()) { sql.append(" and m.sent_by = ?"); args.add(me.email()); }
        sql.append(" order by m.id desc limit 1000");
        return db.sql(sql.toString()).params(args).query().listOfRows();
    }

    private static String text(String raw) {
        String text = raw == null ? "" : raw.trim();
        if (text.isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Write a message");
        if (text.length() > 4000) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "The message is too long (max 4000 characters)");
        return text;
    }

    private static AuthController.User user(HttpServletRequest req) {
        return (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
    }

    private static void admin(HttpServletRequest req) {
        AuthController.User me = user(req);
        if (me == null || !me.isAdmin()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only an administrator can change WhatsApp settings");
    }
}
