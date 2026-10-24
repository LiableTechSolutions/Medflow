package com.medflow.webhooks;

import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import com.medflow.platform.Tenant;
import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Settings → Developers (administrators): API keys for the public API (read-only or read-write; the key is shown once and
 * only its hash is stored) and webhook endpoints with a test button and the delivery log.
 */
@RestController
@RequestMapping("/api/v1/developer")
public class DeveloperController {
    private static final SecureRandom RANDOM = new SecureRandom();
    private final JdbcClient db;
    private final WebhookService webhooks;
    private final com.medflow.license.LicenseService license;

    public DeveloperController(JdbcClient db, WebhookService webhooks, com.medflow.license.LicenseService license) {
        this.db = db;
        this.webhooks = webhooks;
        this.license = license;
    }

    public record NewKey(String name, String scope) {}

    public record Endpoint(String url, List<String> events, Boolean active) {}

    @GetMapping("/keys")
    public List<Map<String, Object>> keys(HttpServletRequest req) {
        admin(req);
        return db.sql("select id, name, prefix, scope, created_by, created_at, last_used, revoked_at from api_key where tenant_id=? order by id desc")
                .param(Tenant.id()).query().listOfRows();
    }

    @PostMapping("/keys")
    public Map<String, Object> createKey(@RequestBody NewKey k, HttpServletRequest req) {
        AuthController.User me = admin(req);
        if (k.name() == null || k.name().isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Name the key (who / what uses it)");
        String scope = "read_write".equals(k.scope()) ? "read_write" : "read";
        String prefix = hex(4), secret = hex(24);
        String full = "mf_" + prefix + "_" + secret;
        db.sql("insert into api_key (tenant_id, name, prefix, key_hash, scope, created_by) values (?,?,?,?,?,?)")
                .params(Tenant.id(), k.name().trim(), prefix, AuthController.sha256(full), scope, me.email()).update();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("key", full);
        out.put("keys", keys(req));
        return out;
    }

    @DeleteMapping("/keys/{id}")
    public List<Map<String, Object>> revoke(@PathVariable long id, HttpServletRequest req) {
        admin(req);
        db.sql("update api_key set revoked_at=CURRENT_TIMESTAMP where tenant_id=? and id=? and revoked_at is null").params(Tenant.id(), id).update();
        return keys(req);
    }

    @GetMapping("/webhooks")
    public Map<String, Object> hooks(HttpServletRequest req) {
        admin(req);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("events", WebhookService.EVENTS);
        out.put("endpoints", db.sql("select id, url, events, secret, active, created_at from webhook_endpoint where tenant_id=? order by id").param(Tenant.id()).query().listOfRows());
        out.put("deliveries", db.sql("""
                select d.id, d.endpoint_id, e.url, d.event, d.status, d.response_code, d.error, d.attempts, d.created_at, d.delivered_at
                from webhook_delivery d join webhook_endpoint e on e.id = d.endpoint_id where d.tenant_id=? order by d.id desc limit 200""")
                .param(Tenant.id()).query().listOfRows());
        return out;
    }

    @PostMapping("/webhooks")
    public Map<String, Object> addHook(@RequestBody Endpoint e, HttpServletRequest req) {
        admin(req);
        String url = check(e);
        db.sql("insert into webhook_endpoint (tenant_id, url, events, secret, active) values (?,?,?,?,true)")
                .params(Tenant.id(), url, events(e), "whsec_" + hex(20)).update();
        return hooks(req);
    }

    @PutMapping("/webhooks/{id}")
    public Map<String, Object> updateHook(@PathVariable long id, @RequestBody Endpoint e, HttpServletRequest req) {
        admin(req);
        db.sql("update webhook_endpoint set url=?, events=?, active=? where tenant_id=? and id=?")
                .params(check(e), events(e), e.active() == null || e.active(), Tenant.id(), id).update();
        return hooks(req);
    }

    @DeleteMapping("/webhooks/{id}")
    public Map<String, Object> deleteHook(@PathVariable long id, HttpServletRequest req) {
        admin(req);
        db.sql("delete from webhook_delivery where tenant_id=? and endpoint_id=?").params(Tenant.id(), id).update();
        db.sql("delete from webhook_endpoint where tenant_id=? and id=?").params(Tenant.id(), id).update();
        return hooks(req);
    }

    /** Sends a "ping" to one endpoint right now and reports what came back. */
    @PostMapping("/webhooks/{id}/test")
    public Map<String, Object> test(@PathVariable long id, HttpServletRequest req) {
        admin(req);
        var e = db.sql("select id, url, secret from webhook_endpoint where tenant_id=? and id=?").params(Tenant.id(), id).query().listOfRows().stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Webhook not found"));
        String payload = "{\"event\":\"ping\",\"at\":\"" + java.time.Instant.now() + "\",\"data\":{\"message\":\"Test from MedFlow\"}}";
        db.sql("insert into webhook_delivery (endpoint_id, tenant_id, event, payload, status) values (?,?,'ping',?,'PENDING')").params(id, Tenant.id(), payload).update();
        long did = db.sql("select max(id) from webhook_delivery where endpoint_id=?").param(id).query(Long.class).single();
        Map<String, Object> d = new LinkedHashMap<>(Map.of("id", did, "payload", payload, "event", "ping", "attempts", 7, "url", e.get("url"), "secret", e.get("secret")));
        String status = webhooks.deliver(d); // attempts=7 → a failed test is not retried
        Map<String, Object> out = hooks(req);
        out.put("testStatus", status);
        return out;
    }

    private String check(Endpoint e) {
        if (e.url() == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter the URL");
        URI u;
        try {
            u = URI.create(e.url().trim());
            if (!"https".equals(u.getScheme()) && !"http".equals(u.getScheme()) || u.getHost() == null) throw new IllegalArgumentException();
        } catch (Exception ex) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter a full URL starting with https://");
        }
        // On the shared cloud server, webhooks may not point at the server's own network (loopback, private, link-local).
        // The installed app allows them: posting to another PC on the hospital network is a normal integration there.
        if (!license.isClient()) {
            try {
                for (var a : java.net.InetAddress.getAllByName(u.getHost())) {
                    if (a.isLoopbackAddress() || a.isSiteLocalAddress() || a.isLinkLocalAddress() || a.isAnyLocalAddress() || a.isMulticastAddress()) {
                        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Webhooks must point to a public internet address");
                    }
                }
            } catch (java.net.UnknownHostException ex) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Can't find the host " + u.getHost());
            }
        }
        if (e.events() == null || e.events().isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose at least one event");
        return e.url().trim();
    }

    private static String events(Endpoint e) {
        if (e.events().contains("*")) return "*";
        for (String ev : e.events()) if (!WebhookService.EVENTS.contains(ev)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown event " + ev);
        return String.join(",", e.events());
    }

    private static String hex(int bytes) {
        byte[] b = new byte[bytes];
        RANDOM.nextBytes(b);
        return HexFormat.of().formatHex(b);
    }

    private static AuthController.User admin(HttpServletRequest req) {
        AuthController.User me = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        if (me == null || !me.isAdmin()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only an administrator can manage API keys and webhooks");
        if (me.email().startsWith("api:")) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "API keys can't manage API keys");
        return me;
    }
}
