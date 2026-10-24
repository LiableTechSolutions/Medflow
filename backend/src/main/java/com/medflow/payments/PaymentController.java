package com.medflow.payments;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import com.medflow.platform.Tenant;
import com.medflow.webhooks.WebhookService;
import jakarta.servlet.http.HttpServletRequest;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Collecting money online. UPI ID: printed and shown as a QR on every bill (free; staff mark it paid). Razorpay payment
 * links: a link per bill sent by WhatsApp / SMS / email; when the customer pays, Razorpay's webhook (or "check status")
 * marks the bill paid automatically. Keys are per workspace and kept in the secret store.
 */
@RestController
public class PaymentController {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(8)).build();
    private final JdbcClient db;
    private final WebhookService webhooks;

    public PaymentController(JdbcClient db, WebhookService webhooks) {
        this.db = db;
        this.webhooks = webhooks;
    }

    public record NewLink(String kind, Long refId) {}

    // ---- settings

    @GetMapping("/api/v1/payments/settings")
    public Map<String, Object> settings(HttpServletRequest req) {
        admin(req);
        String t = Tenant.id();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("upiId", cfg(t, "tenant", "payments.upiId"));
        m.put("upiName", cfg(t, "tenant", "payments.upiName"));
        m.put("razorpayKeyId", cfg(t, "tenant", "payments.razorpayKeyId"));
        m.put("razorpayBase", cfg(t, "tenant", "payments.razorpayBase"));
        m.put("razorpayKeySecretSet", !cfg(t, "secret", "payments.razorpayKeySecret").isEmpty());
        m.put("webhookSecretSet", !cfg(t, "secret", "payments.webhookSecret").isEmpty());
        String slug = db.sql("select slug from tenant where id=?").param(t).query(String.class).optional().orElse("");
        m.put("webhookPath", "/api/v1/public/payments/razorpay-webhook?tenant=" + slug);
        return m;
    }

    @PutMapping("/api/v1/payments/settings")
    public Map<String, Object> save(@RequestBody Map<String, String> b, HttpServletRequest req) {
        admin(req);
        String t = Tenant.id();
        for (String k : List.of("upiId", "upiName", "razorpayKeyId", "razorpayBase")) if (b.containsKey(k)) set(t, "tenant", "payments." + k, b.get(k) == null ? "" : b.get(k).trim());
        String upi = cfg(t, "tenant", "payments.upiId");
        if (!upi.isBlank() && !upi.matches("[A-Za-z0-9._-]{2,}@[A-Za-z][A-Za-z0-9.-]{1,}")) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "UPI ID looks wrong (e.g. clinic@okicici)");
        for (String k : List.of("razorpayKeySecret", "webhookSecret")) {
            String v = b.get(k);
            if (v != null && !v.isBlank()) set(t, "secret", "payments." + k, v.trim());
        }
        return settings(req);
    }

    // ---- payment links

    @GetMapping("/api/v1/payments/links")
    public List<Map<String, Object>> links(@RequestParam String kind, @RequestParam long refId) {
        return db.sql("select id, kind, ref_id, provider_id, short_url, amount, status, paid_at, created_by, created_at from payment_link where tenant_id=? and kind=? and ref_id=? order by id desc")
                .params(Tenant.id(), kind, refId).query().listOfRows();
    }

    @PostMapping("/api/v1/payments/links")
    @Transactional
    public Map<String, Object> create(@RequestBody NewLink n, HttpServletRequest req) {
        AuthController.User me = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        String t = Tenant.id();
        Map<String, Object> bill = bill(t, n.kind(), n.refId());
        BigDecimal due = (BigDecimal) bill.get("due");
        if (due.signum() <= 0) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Nothing is due on this bill");
        String keyId = cfg(t, "tenant", "payments.razorpayKeyId"), secret = cfg(t, "secret", "payments.razorpayKeySecret");
        if (keyId.isBlank() || secret.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Online payments are not set up (Settings → Payments)");
        long linkNo = db.sql("select count(*)+1 from payment_link where tenant_id=?").param(t).query(Long.class).single();
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("amount", due.multiply(BigDecimal.valueOf(100)).setScale(0, RoundingMode.HALF_UP).longValue());
        body.put("currency", "INR");
        body.put("description", bill.get("label"));
        body.put("reference_id", n.kind() + "-" + n.refId() + "-" + linkNo);
        Map<String, Object> cust = new LinkedHashMap<>();
        cust.put("name", bill.get("name"));
        if (bill.get("phone") != null) cust.put("contact", "+" + com.medflow.patient.Phones.international(bill.get("phone").toString(), "91"));
        body.put("customer", cust);
        body.put("notify", Map.of("sms", false, "email", false));
        body.put("reminder_enable", false);
        body.put("notes", Map.of("tenant", t, "kind", n.kind(), "ref", String.valueOf(n.refId())));
        JsonNode r = razorpay(t, "POST", "/v1/payment_links", body);
        db.sql("insert into payment_link (tenant_id, kind, ref_id, provider_id, short_url, amount, status, created_by) values (?,?,?,?,?,?,?,?)")
                .params(t, n.kind(), n.refId(), r.path("id").asText(), r.path("short_url").asText(), due, r.path("status").asText("created").toUpperCase(), me.email()).update();
        return links(n.kind(), n.refId()).get(0);
    }

    /** Asks Razorpay for the link's status (when the webhook can't reach this computer, e.g. the installed app). */
    @PostMapping("/api/v1/payments/links/{id}/refresh")
    @Transactional
    public Map<String, Object> refresh(@PathVariable long id) {
        String t = Tenant.id();
        Map<String, Object> l = db.sql("select * from payment_link where tenant_id=? and id=?").params(t, id).query().listOfRows().stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Payment link not found"));
        JsonNode r = razorpay(t, "GET", "/v1/payment_links/" + l.get("provider_id"), null);
        String status = r.path("status").asText("").toUpperCase();
        if ("PAID".equals(status)) markPaid(t, l, "check");
        else if (!status.isBlank()) db.sql("update payment_link set status=? where id=?").params(status, id).update();
        return db.sql("select id, kind, ref_id, provider_id, short_url, amount, status, paid_at from payment_link where id=?").param(id).query().singleRow();
    }

    /** Razorpay calls this when a link is paid (set it in the Razorpay dashboard with the webhook secret). */
    @PostMapping("/api/v1/public/payments/razorpay-webhook")
    @Transactional
    public Map<String, Object> webhook(@RequestBody String raw, @RequestHeader(value = "X-Razorpay-Signature", required = false) String sig) throws Exception {
        String t = Tenant.id();
        String secret = cfg(t, "secret", "payments.webhookSecret");
        if (secret.isBlank() || sig == null || !java.security.MessageDigest.isEqual(hmac(secret, raw).getBytes(), sig.getBytes())) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Bad signature");
        }
        JsonNode ev = JSON.readTree(raw);
        if (!"payment_link.paid".equals(ev.path("event").asText())) return Map.of("ignored", true);
        String linkId = ev.path("payload").path("payment_link").path("entity").path("id").asText();
        var l = db.sql("select * from payment_link where tenant_id=? and provider_id=?").params(t, linkId).query().listOfRows().stream().findFirst();
        l.ifPresent(x -> markPaid(t, x, "webhook"));
        return Map.of("ok", true);
    }

    private void markPaid(String t, Map<String, Object> link, String via) {
        if ("PAID".equals(link.get("status"))) return; // already recorded
        long refId = ((Number) link.get("ref_id")).longValue();
        BigDecimal amount = (BigDecimal) link.get("amount");
        Map<String, Object> bill = bill(t, (String) link.get("kind"), refId);
        BigDecimal take = amount.min((BigDecimal) bill.get("due"));
        if ("INVOICE".equals(link.get("kind"))) {
            if (take.signum() > 0) {
                db.sql("insert into payment (invoice_id, amount, method) values (?,?,'ONLINE')").params(refId, take).update();
                db.sql("update invoice set paid = paid + ?, status = case when paid + ? >= total then 'PAID' else 'PARTIAL' end where id=?").params(take, take, refId).update();
            }
        } else {
            if (take.signum() > 0) {
                db.sql("update pharmacy_sale set paid = paid + ?, due = due - ? where id=?").params(take, take, refId).update();
                db.sql("insert into pharmacy_payment (tenant_id, sale_id, patient_id, kind, method, amount, ref, by_user) values (?,?,?,?,?,?,?,?)")
                        .params(t, refId, bill.get("patient_id"), "COLLECTION", "ONLINE", take, link.get("provider_id"), "Razorpay").update();
            }
        }
        db.sql("update payment_link set status='PAID', paid_at=CURRENT_TIMESTAMP where id=?").param(link.get("id")).update();
        webhooks.publish(t, "payment.received", com.medflow.webhooks.WebhookService.data("kind", link.get("kind"), "refId", refId, "amount", take, "via", via));
    }

    /** The bill's label, customer, phone and what is still due. */
    private Map<String, Object> bill(String t, String kind, Long refId) {
        if (refId == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Which bill?");
        Map<String, Object> m = new LinkedHashMap<>();
        if ("INVOICE".equals(kind)) {
            var r = db.sql("select i.invoice_no, i.total, i.paid, p.full_name, p.phone, p.id as patient_id from invoice i join patient p on p.id=i.patient_id where i.tenant_id=? and i.id=?")
                    .params(t, refId).query().listOfRows().stream().findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Bill not found"));
            m.put("label", "Invoice " + r.get("invoice_no"));
            m.put("name", r.get("full_name"));
            m.put("phone", r.get("phone"));
            m.put("patient_id", r.get("patient_id"));
            m.put("due", ((BigDecimal) r.get("total")).subtract((BigDecimal) r.get("paid")));
        } else if ("PHARMACY_SALE".equals(kind)) {
            var r = db.sql("select sale_no, due, customer_name, customer_phone, patient_id from pharmacy_sale where tenant_id=? and id=?")
                    .params(t, refId).query().listOfRows().stream().findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Bill not found"));
            m.put("label", "Pharmacy bill " + r.get("sale_no"));
            m.put("name", r.get("customer_name"));
            m.put("phone", r.get("customer_phone"));
            m.put("patient_id", r.get("patient_id"));
            m.put("due", r.get("due"));
        } else {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown bill type");
        }
        return m;
    }

    private JsonNode razorpay(String t, String method, String path, Object body) {
        String base = cfg(t, "tenant", "payments.razorpayBase");
        base = (base.isBlank() ? "https://api.razorpay.com" : base).replaceAll("/+$", "");
        String auth = Base64.getEncoder().encodeToString((cfg(t, "tenant", "payments.razorpayKeyId") + ":" + cfg(t, "secret", "payments.razorpayKeySecret"))
                .getBytes(StandardCharsets.UTF_8));
        try {
            HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(base + path)).timeout(Duration.ofSeconds(20))
                    .header("Authorization", "Basic " + auth).header("Content-Type", "application/json");
            b.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body)));
            HttpResponse<String> r = HTTP.send(b.build(), HttpResponse.BodyHandlers.ofString());
            JsonNode j = r.body() == null || r.body().isBlank() ? JSON.createObjectNode() : JSON.readTree(r.body());
            if (r.statusCode() == 401) throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Razorpay refused the keys — check Settings → Payments");
            if (r.statusCode() >= 300) throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Razorpay: " + j.path("error").path("description").asText("error " + r.statusCode()));
            return j;
        } catch (ResponseStatusException e) {
            throw e;
        } catch (java.io.IOException e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Can't reach Razorpay — online payment links need internet");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Interrupted");
        }
    }

    static String hmac(String secret, String data) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        return HexFormat.of().formatHex(mac.doFinal(data.getBytes(StandardCharsets.UTF_8)));
    }

    private String cfg(String t, String scope, String key) {
        return db.sql("select config_val from config_entry where tenant_id=? and scope=? and config_key=?").params(t, scope, key).query(String.class).optional().orElse("");
    }

    private void set(String t, String scope, String key, String value) {
        if (db.sql("update config_entry set config_val=? where tenant_id=? and scope=? and config_key=?").params(value, t, scope, key).update() == 0) {
            db.sql("insert into config_entry (tenant_id, scope, config_key, config_val) values (?,?,?,?)").params(t, scope, key, value).update();
        }
    }

    private static void admin(HttpServletRequest req) {
        AuthController.User me = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        if (me == null || !me.isAdmin()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only an administrator can change payment settings");
    }
}
