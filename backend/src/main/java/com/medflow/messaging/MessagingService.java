package com.medflow.messaging;

import jakarta.mail.internet.MimeMessage;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * Email (the workspace's own SMTP account) and SMS (Fast2SMS, Twilio, or any HTTP gateway such as MSG91 via a URL
 * template). Messages go through an outbox: sent now when possible, retried automatically when the server can't be
 * reached (no internet), failed for good on permanent errors. Account settings are per workspace; passwords and keys
 * live in the secret settings store and are never sent back to the browser.
 */
@Service
public class MessagingService {
    /** Tells the outbox job when there is work, so it doesn't query the database every few seconds. */
    @org.springframework.beans.factory.annotation.Autowired
    com.medflow.platform.WorkHint hint;

    private static final Logger log = LoggerFactory.getLogger(MessagingService.class);
    private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(8)).build();
    private final JdbcClient db;

    public MessagingService(JdbcClient db) {
        this.db = db;
    }

    public record Attachment(String fileName, String mimeType, byte[] bytes) {}

    static class SendException extends RuntimeException {
        final boolean retryable;

        SendException(String m, boolean retryable) {
            super(m);
            this.retryable = retryable;
        }
    }

    // ---- settings

    String cfg(String tenant, String scope, String key, String def) {
        return db.sql("select config_val from config_entry where tenant_id=? and scope=? and config_key=?").params(tenant, scope, key)
                .query(String.class).optional().orElse(def);
    }

    void set(String tenant, String scope, String key, String value) {
        if (db.sql("update config_entry set config_val=? where tenant_id=? and scope=? and config_key=?").params(value, tenant, scope, key).update() == 0) {
            db.sql("insert into config_entry (tenant_id, scope, config_key, config_val) values (?,?,?,?)").params(tenant, scope, key, value).update();
        }
    }

    public boolean emailReady(String tenant) {
        return !cfg(tenant, "tenant", "email.host", "").isBlank() && !cfg(tenant, "tenant", "email.from", "").isBlank();
    }

    public boolean smsReady(String tenant) {
        return !cfg(tenant, "tenant", "sms.provider", "").isBlank();
    }

    // ---- sending through the outbox

    /** Queues and immediately tries a message. Returns the outbox id. Attachments are only sent on this first try. */
    public long send(String tenant, String channel, String to, String subject, String body, Attachment att, String context, String by) {
        GeneratedKeyHolder keys = new GeneratedKeyHolder();
        db.sql("""
                insert into message_outbox (tenant_id, channel, recipient, subject, body, attachment, context, status, sent_by, next_try_at)
                values (?,?,?,?,?,?,?,'QUEUED',?,?)""")
                .params(tenant, channel, to, subject, body, att == null ? null : att.fileName(), context, by, LocalDateTime.now()).update(keys, "id");
        long id = keys.getKey().longValue();
        hint.soon("outbox");
        deliver(tenant, id, att);
        return id;
    }

    public String status(long id) {
        return db.sql("select status from message_outbox where id=?").param(id).query(String.class).single();
    }

    String deliver(String tenant, long id, Attachment att) {
        Map<String, Object> m = db.sql("select channel, recipient, subject, body, attempts from message_outbox where id=?").param(id).query().singleRow();
        int attempts = ((Number) m.get("attempts")).intValue() + 1;
        try {
            if ("EMAIL".equals(m.get("channel"))) sendEmail(tenant, (String) m.get("recipient"), (String) m.get("subject"), (String) m.get("body"), att);
            else sendSms(tenant, (String) m.get("recipient"), (String) m.get("body"));
            db.sql("update message_outbox set status='SENT', error=null, attempts=?, sent_at=CURRENT_TIMESTAMP, next_try_at=null where id=?").params(attempts, id).update();
            return "SENT";
        } catch (SendException e) {
            boolean retry = e.retryable && attempts < 30;
            db.sql("update message_outbox set status=?, error=?, attempts=?, next_try_at=? where id=?")
                    .params(retry ? "QUEUED" : "FAILED", cut(e.getMessage()), attempts,
                            retry ? LocalDateTime.now().plusMinutes(Math.min(30, 1L << Math.min(attempts - 1, 5))) : null, id).update();
            if (retry) hint.soon("outbox");
            return retry ? "QUEUED" : "FAILED";
        }
    }

    @Scheduled(initialDelay = 40_000, fixedDelay = 30_000)
    public void processOutbox() {
        if (!hint.due("outbox")) return;
        try {
            processDue();
        } finally {
            hint.after("outbox", db.sql("select min(next_try_at) from message_outbox where status='QUEUED'").query(LocalDateTime.class).optional().orElse(null));
        }
    }

    private void processDue() {
        List<Map<String, Object>> due = db.sql("select id, tenant_id from message_outbox where status='QUEUED' and (next_try_at is null or next_try_at <= ?) order by id limit 50")
                .param(LocalDateTime.now()).query().listOfRows();
        for (Map<String, Object> r : due) {
            try {
                deliver((String) r.get("tenant_id"), ((Number) r.get("id")).longValue(), null);
            } catch (Exception e) {
                log.warn("Outbox: {}", e.getMessage());
            }
        }
    }

    // ---- email

    void sendEmail(String tenant, String to, String subject, String body, Attachment att) {
        String host = cfg(tenant, "tenant", "email.host", "");
        if (host.isBlank()) throw new SendException("Email is not set up (Settings → Email & SMS)", false);
        JavaMailSenderImpl mail = new JavaMailSenderImpl();
        mail.setHost(host);
        mail.setPort(Integer.parseInt(cfg(tenant, "tenant", "email.port", "587")));
        String user = cfg(tenant, "tenant", "email.username", "");
        if (!user.isBlank()) {
            mail.setUsername(user);
            mail.setPassword(cfg(tenant, "secret", "email.password", ""));
        }
        Properties p = mail.getJavaMailProperties();
        String security = cfg(tenant, "tenant", "email.security", "STARTTLS");
        p.put("mail.smtp.auth", String.valueOf(!user.isBlank()));
        p.put("mail.smtp.starttls.enable", String.valueOf("STARTTLS".equals(security)));
        p.put("mail.smtp.ssl.enable", String.valueOf("SSL".equals(security)));
        p.put("mail.smtp.connectiontimeout", "8000");
        p.put("mail.smtp.timeout", "15000");
        p.put("mail.smtp.writetimeout", "15000");
        try {
            MimeMessage msg = mail.createMimeMessage();
            MimeMessageHelper h = new MimeMessageHelper(msg, att != null, "UTF-8");
            String from = cfg(tenant, "tenant", "email.from", user);
            String fromName = cfg(tenant, "tenant", "email.fromName", cfg(tenant, "tenant", "brand.name", "MedFlow"));
            h.setFrom(from, fromName);
            h.setTo(to);
            h.setSubject(subject == null ? fromName : subject);
            h.setText(body);
            if (att != null) h.addAttachment(att.fileName(), new ByteArrayResource(att.bytes()), att.mimeType());
            mail.send(msg);
        } catch (org.springframework.mail.MailAuthenticationException e) {
            throw new SendException("The email server refused the username / password", false);
        } catch (org.springframework.mail.MailSendException e) {
            String why = e.getMessage() == null ? "" : e.getMessage();
            boolean network = why.contains("Couldn't connect") || why.contains("UnknownHost") || why.contains("timed out") || why.contains("Connection refused");
            throw new SendException(network ? "Can't reach the email server " + host + " (no internet?)" : "Email not sent: " + why, network);
        } catch (Exception e) {
            throw new SendException("Email not sent: " + e.getMessage(), false);
        }
    }

    // ---- SMS

    void sendSms(String tenant, String to, String text) {
        String provider = cfg(tenant, "tenant", "sms.provider", "");
        String number = com.medflow.patient.Phones.international(to, "91");
        try {
            HttpResponse<String> r = switch (provider) {
                case "FAST2SMS" -> HTTP.send(HttpRequest.newBuilder(URI.create(base(tenant, "https://www.fast2sms.com") + "/dev/bulkV2"))
                        .timeout(Duration.ofSeconds(15)).header("authorization", cfg(tenant, "secret", "sms.apiKey", ""))
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString("{\"route\":\"q\",\"message\":" + json(text) + ",\"numbers\":\"" + number.substring(number.length() - 10) + "\"}"))
                        .build(), HttpResponse.BodyHandlers.ofString());
                case "TWILIO" -> {
                    String sid = cfg(tenant, "tenant", "sms.accountSid", "");
                    String auth = Base64.getEncoder().encodeToString((sid + ":" + cfg(tenant, "secret", "sms.authToken", "")).getBytes(StandardCharsets.UTF_8));
                    String form = "To=" + enc("+" + number) + "&From=" + enc(cfg(tenant, "tenant", "sms.sender", "")) + "&Body=" + enc(text);
                    yield HTTP.send(HttpRequest.newBuilder(URI.create(base(tenant, "https://api.twilio.com") + "/2010-04-01/Accounts/" + enc(sid) + "/Messages.json"))
                            .timeout(Duration.ofSeconds(15)).header("Authorization", "Basic " + auth).header("Content-Type", "application/x-www-form-urlencoded")
                            .POST(HttpRequest.BodyPublishers.ofString(form)).build(), HttpResponse.BodyHandlers.ofString());
                }
                case "CUSTOM" -> {
                    // Any gateway: URL with {to}, {message}, {sender}, {key} placeholders (GET), e.g. an MSG91 / Textlocal link.
                    String url = cfg(tenant, "tenant", "sms.urlTemplate", "").replace("{to}", enc(number)).replace("{message}", enc(text))
                            .replace("{sender}", enc(cfg(tenant, "tenant", "sms.sender", ""))).replace("{key}", enc(cfg(tenant, "secret", "sms.apiKey", "")));
                    if (url.isBlank()) throw new SendException("SMS gateway URL is empty", false);
                    yield HTTP.send(HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(15)).GET().build(), HttpResponse.BodyHandlers.ofString());
                }
                default -> throw new SendException("SMS is not set up (Settings → Email & SMS)", false);
            };
            if (r.statusCode() >= 500 || r.statusCode() == 429) throw new SendException("SMS gateway error " + r.statusCode(), true);
            if (r.statusCode() >= 300) throw new SendException("SMS gateway refused it (" + r.statusCode() + "): " + cut(r.body()), false);
            String b = r.body() == null ? "" : r.body().toLowerCase();
            if (b.contains("\"return\":false") || b.contains("\"status\":\"error\"")) throw new SendException("SMS gateway: " + cut(r.body()), false);
        } catch (java.io.IOException e) {
            throw new SendException("Can't reach the SMS gateway (no internet?)", true);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new SendException("Interrupted", true);
        }
    }

    private String base(String tenant, String def) {
        String b = cfg(tenant, "tenant", "sms.baseUrl", "");
        return (b.isBlank() ? def : b).replaceAll("/+$", "");
    }

    private static String enc(String s) {
        return URLEncoder.encode(s == null ? "" : s, StandardCharsets.UTF_8);
    }

    private static String json(String s) {
        return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n") + "\"";
    }

    private static String cut(String s) {
        return s == null ? null : s.length() > 400 ? s.substring(0, 400) : s;
    }
}
