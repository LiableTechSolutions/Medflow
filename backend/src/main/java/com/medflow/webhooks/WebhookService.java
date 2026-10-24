package com.medflow.webhooks;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * Webhooks: when something happens (a patient is added, an appointment booked, a bill created or paid, a pharmacy sale),
 * every subscribed URL gets a JSON POST signed with its secret (header X-MedFlow-Signature: sha256=…). Deliveries are
 * retried with back-off (1, 2, 4 … 60 minutes, 8 tries) and logged.
 */
@Service
public class WebhookService {
    /** Tells the delivery job when there is work, so it doesn't query the database every few seconds. */
    @org.springframework.beans.factory.annotation.Autowired
    com.medflow.platform.WorkHint hint;

    public static final List<String> EVENTS = List.of("patient.created", "appointment.booked", "invoice.created", "invoice.paid",
            "pharmacy.sale.created", "payment.received");
    private static final Logger log = LoggerFactory.getLogger(WebhookService.class);
    private static final ObjectMapper JSON = new ObjectMapper().findAndRegisterModules();
    private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    private final JdbcClient db;

    public WebhookService(JdbcClient db) {
        this.db = db;
    }

    /** Event data from key, value pairs; empty values are allowed (unlike Map.of). */
    public static Map<String, Object> data(Object... kv) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i + 1 < kv.length; i += 2) m.put(String.valueOf(kv[i]), kv[i + 1]);
        return m;
    }

    /** Queues the event for every active endpoint of the workspace that listens to it. Never fails the caller. */
    public void publish(String tenant, String event, Map<String, Object> data) {
        try {
            var endpoints = db.sql("select id, events from webhook_endpoint where tenant_id=? and active=true").param(tenant).query().listOfRows();
            if (endpoints.isEmpty()) return;
            Map<String, Object> body = new LinkedHashMap<>();
            body.put("id", UUID.randomUUID().toString());
            body.put("event", event);
            body.put("at", Instant.now().toString());
            body.put("data", data);
            String payload = JSON.writeValueAsString(body);
            for (var e : endpoints) {
                String evs = (String) e.get("events");
                if (!"*".equals(evs) && !List.of(evs.split(",")).contains(event)) continue;
                db.sql("insert into webhook_delivery (endpoint_id, tenant_id, event, payload, status, next_try_at) values (?,?,?,?,'PENDING',?)")
                        .params(e.get("id"), tenant, event, payload.length() > 8000 ? payload.substring(0, 8000) : payload, LocalDateTime.now()).update();
                hint.soon("webhooks");
            }
        } catch (Exception ex) {
            log.warn("Webhook not queued: {}", ex.getMessage());
        }
    }

    @Scheduled(initialDelay = 20_000, fixedDelay = 15_000)
    public void deliverDue() {
        if (!hint.due("webhooks")) return;
        try {
            deliverWaiting();
        } finally {
            hint.after("webhooks", db.sql("select min(next_try_at) from webhook_delivery where status='PENDING'").query(LocalDateTime.class).optional().orElse(null));
        }
    }

    private void deliverWaiting() {
        var due = db.sql("""
                select d.id, d.payload, d.event, d.attempts, e.url, e.secret from webhook_delivery d join webhook_endpoint e on e.id = d.endpoint_id
                where d.status='PENDING' and (d.next_try_at is null or d.next_try_at <= ?) order by d.id limit 50""")
                .param(LocalDateTime.now()).query().listOfRows();
        for (var d : due) deliver(d);
    }

    /** Sends one delivery now; returns its new status. */
    public String deliver(Map<String, Object> d) {
        long id = ((Number) d.get("id")).longValue();
        int attempts = ((Number) d.get("attempts")).intValue() + 1;
        String payload = (String) d.get("payload");
        Integer code = null;
        String error = null;
        try {
            HttpResponse<String> r = HTTP.send(HttpRequest.newBuilder(URI.create((String) d.get("url"))).timeout(Duration.ofSeconds(10))
                    .header("Content-Type", "application/json").header("User-Agent", "MedFlow-Webhooks/1")
                    .header("X-MedFlow-Event", (String) d.get("event")).header("X-MedFlow-Delivery", String.valueOf(id))
                    .header("X-MedFlow-Signature", "sha256=" + sign((String) d.get("secret"), payload))
                    .POST(HttpRequest.BodyPublishers.ofString(payload)).build(), HttpResponse.BodyHandlers.ofString());
            code = r.statusCode();
            if (code >= 200 && code < 300) {
                db.sql("update webhook_delivery set status='DELIVERED', response_code=?, attempts=?, delivered_at=CURRENT_TIMESTAMP, error=null where id=?")
                        .params(code, attempts, id).update();
                return "DELIVERED";
            }
            error = "HTTP " + code;
        } catch (Exception e) {
            error = e.getClass().getSimpleName() + (e.getMessage() == null ? "" : ": " + e.getMessage());
        }
        boolean retry = attempts < 8;
        db.sql("update webhook_delivery set status=?, response_code=?, attempts=?, error=?, next_try_at=? where id=?")
                .params(retry ? "PENDING" : "FAILED", code, attempts, error.length() > 500 ? error.substring(0, 500) : error,
                        retry ? LocalDateTime.now().plusMinutes(Math.min(60, 1L << Math.min(attempts - 1, 6))) : null, id).update();
        return retry ? "PENDING" : "FAILED";
    }

    public static String sign(String secret, String payload) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal(payload.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
