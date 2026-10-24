package com.medflow.whatsapp;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Sending, the outbox and per-workspace settings. Works the same online (cloud) and offline (installed copy):
 * with a connected number, a message that can't go out right now (no internet, gateway down) is QUEUED and retried
 * every minute or so until it is sent (up to a day); permanent problems are FAILED and can be resent by hand.
 */
@Service
public class WhatsAppService {
    /** Tells the outbox job when there is work, so it doesn't query the database every few seconds. */
    @org.springframework.beans.factory.annotation.Autowired
    com.medflow.platform.WorkHint hint;

    private static final Logger log = LoggerFactory.getLogger(WhatsAppService.class);
    static final int MAX_ATTEMPTS = 60;
    private final JdbcClient db;

    public WhatsAppService(JdbcClient db) {
        this.db = db;
    }

    public record Attachment(String fileName, String mimeType, String base64) {}

    String cfg(String tenant, String scope, String key, String def) {
        return db.sql("select config_val from config_entry where tenant_id=? and scope=? and config_key=?").params(tenant, scope, key)
                .query(String.class).optional().orElse(def);
    }

    void set(String tenant, String scope, String key, String value) {
        if (db.sql("update config_entry set config_val=? where tenant_id=? and scope=? and config_key=?").params(value, tenant, scope, key).update() == 0) {
            db.sql("insert into config_entry (tenant_id, scope, config_key, config_val) values (?,?,?,?)").params(tenant, scope, key, value).update();
        }
    }

    String mode(String tenant) {
        return cfg(tenant, "tenant", "whatsapp.mode", "LINK");
    }

    EvolutionClient evolution(String tenant) {
        return new EvolutionClient(cfg(tenant, "secret", "whatsapp.evolution.url", ""), cfg(tenant, "secret", "whatsapp.evolution.apiKey", ""),
                cfg(tenant, "secret", "whatsapp.evolution.instance", "medflow"));
    }

    /** Digits with country code: "98765 43210" → "919876543210" (country code from settings, default India 91). */
    String number(String tenant, String phone) {
        String d = com.medflow.patient.Phones.international(phone, cfg(tenant, "tenant", "whatsapp.countryCode", "91"));
        if (d.length() < 11 || d.length() > 15) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter a valid mobile number");
        return d;
    }

    String link(String tenant, String number, String text) {
        String t = URLEncoder.encode(text, StandardCharsets.UTF_8).replace("+", "%20");
        return switch (cfg(tenant, "tenant", "whatsapp.linkTarget", "AUTO")) {
            case "APP" -> "whatsapp://send?phone=" + number + "&text=" + t;
            case "WEB" -> "https://web.whatsapp.com/send?phone=" + number + "&text=" + t;
            default -> "https://wa.me/" + number + "?text=" + t;
        };
    }

    /** Records a message; returns its id. */
    long record(String tenant, String number, Long patientId, String name, String text, String attachment, String channel, String status,
                String context, String by) {
        var keys = new org.springframework.jdbc.support.GeneratedKeyHolder();
        db.sql("""
                insert into whatsapp_message (tenant_id, phone, patient_id, recipient_name, body, attachment, channel, status, context, sent_by, next_try_at)
                values (?,?,?,?,?,?,?,?,?,?,?)""")
                .params(tenant, number, patientId, name, text, attachment, channel, status, context, by, "QUEUED".equals(status) ? LocalDateTime.now() : null)
                .update(keys, "id");
        if ("QUEUED".equals(status)) hint.soon("whatsapp");
        return keys.getKey().longValue();
    }

    /**
     * Tries to deliver one message through the connected number. Returns the new status: SENT, QUEUED (will retry) or FAILED.
     * Documents are sent only on the first attempt (they aren't stored).
     */
    String deliver(String tenant, long id, Attachment attachment) {
        Map<String, Object> m = db.sql("select phone, body, attempts from whatsapp_message where id=? and tenant_id=?").params(id, tenant).query().singleRow();
        int attempts = ((Number) m.get("attempts")).intValue() + 1;
        try {
            EvolutionClient c = evolution(tenant);
            if (attachment != null && attachment.base64() != null) {
                c.sendDocument((String) m.get("phone"), (String) m.get("body"), attachment.fileName(),
                        attachment.mimeType() == null ? "application/pdf" : attachment.mimeType(), attachment.base64().replaceFirst("^data:[^,]+,", ""));
            } else {
                c.sendText((String) m.get("phone"), (String) m.get("body"));
            }
            db.sql("update whatsapp_message set status='SENT', error=null, attempts=?, sent_at=CURRENT_TIMESTAMP, next_try_at=null where id=?").params(attempts, id).update();
            return "SENT";
        } catch (EvolutionClient.WhatsAppException e) {
            boolean retry = e.retryable && attempts < MAX_ATTEMPTS;
            // Back off: 1, 2, 4 … minutes, at most 30.
            LocalDateTime next = retry ? LocalDateTime.now().plusMinutes(Math.min(30, 1L << Math.min(attempts - 1, 5))) : null;
            db.sql("update whatsapp_message set status=?, error=?, attempts=?, next_try_at=? where id=?")
                    .params(retry ? "QUEUED" : "FAILED", e.getMessage(), attempts, next, id).update();
            if (retry) hint.soon("whatsapp");
            return retry ? "QUEUED" : "FAILED";
        }
    }

    /** The outbox: retries queued messages of every workspace that uses a connected number. */
    @Scheduled(initialDelay = 30_000, fixedDelay = 30_000)
    public void processOutbox() {
        if (!hint.due("whatsapp")) return;
        try {
            processDue();
        } finally {
            hint.after("whatsapp", db.sql("select min(next_try_at) from whatsapp_message where status='QUEUED' and channel='EVOLUTION'")
                    .query(LocalDateTime.class).optional().orElse(null));
        }
    }

    private void processDue() {
        List<Map<String, Object>> due = db.sql("""
                select id, tenant_id from whatsapp_message where status='QUEUED' and channel='EVOLUTION'
                  and (next_try_at is null or next_try_at <= ?) order by id limit 50""").param(LocalDateTime.now()).query().listOfRows();
        String unreachable = null;
        for (Map<String, Object> r : due) {
            String tenant = (String) r.get("tenant_id");
            if (tenant.equals(unreachable)) continue; // server still down for this workspace; try again next round
            try {
                if ("QUEUED".equals(deliver(tenant, ((Number) r.get("id")).longValue(), null))) unreachable = tenant;
                Thread.sleep(1200); // gentle pace, like a person sending
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return;
            } catch (Exception e) {
                log.warn("WhatsApp outbox: {}", e.getMessage());
            }
        }
    }
}
