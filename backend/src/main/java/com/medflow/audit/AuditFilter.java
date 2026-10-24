package com.medflow.audit;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Map;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.util.ContentCachingRequestWrapper;
import org.springframework.web.util.ContentCachingResponseWrapper;

/**
 * Audit log: every change made through the app or the API (any POST / PUT / PATCH / DELETE under /api/v1), with who,
 * when, the path, the result and the data sent. For the main records (patients, users, medicines, bills, appointments,
 * doctors, services, suppliers) the record is also captured before and after the change. Passwords, tokens and keys
 * are never stored.
 */
@Component
public class AuditFilter extends OncePerRequestFilter {
    private static final Logger log = LoggerFactory.getLogger(AuditFilter.class);
    private static final ObjectMapper JSON = new ObjectMapper().findAndRegisterModules();
    private static final Pattern SECRET = Pattern.compile("(?i).*(password|token|secret|apikey|api_key|key|code|otp|mfa).*");
    /** URL segment → table whose row is snapshotted before and after. */
    static final Map<String, String> TABLES = Map.ofEntries(
            Map.entry("patients", "patient"), Map.entry("users", "app_user"), Map.entry("inventory", "inventory_item"),
            Map.entry("invoices", "invoice"), Map.entry("appointments", "appointment"), Map.entry("doctors", "doctor"),
            Map.entry("services", "service"), Map.entry("suppliers", "supplier"), Map.entry("sales", "pharmacy_sale"),
            Map.entry("staff", "staff"), Map.entry("purchase-bills", "purchase_invoice"));
    private static final java.util.Set<String> HIDDEN_COLS = java.util.Set.of("password_hash", "mfa_secret", "mfa_backup", "token", "key_hash");
    private final JdbcClient db;

    public AuditFilter(JdbcClient db) {
        this.db = db;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest req) {
        String m = req.getMethod();
        return !req.getRequestURI().startsWith("/api/v1/") || "GET".equals(m) || "HEAD".equals(m) || "OPTIONS".equals(m)
                || req.getRequestURI().startsWith("/api/v1/notifications");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain) throws ServletException, IOException {
        ContentCachingRequestWrapper wrapped = new ContentCachingRequestWrapper(req, 64 * 1024);
        String[] target = target(req.getRequestURI());
        String before = target[2] == null ? null : snapshot(target[2], target[1]);
        // A new main record (POST /patients …): keep the response so its id can be logged and the new row captured.
        ContentCachingResponseWrapper out = target[1] == null && "POST".equals(req.getMethod()) && TABLES.containsKey(String.valueOf(target[0]))
                ? new ContentCachingResponseWrapper(res) : null;
        try {
            chain.doFilter(wrapped, out == null ? res : out);
        } finally {
            try {
                if (out != null && out.getStatus() < 400) {
                    String id = createdId(out.getContentAsByteArray());
                    if (id != null) target = new String[]{target[0], id, TABLES.get(target[0])};
                }
                record(wrapped, res, target, before);
            } catch (Exception e) {
                log.warn("Audit log not written: {}", e.getMessage());
            }
            if (out != null) out.copyBodyToResponse();
        }
    }

    private void record(ContentCachingRequestWrapper req, HttpServletResponse res, String[] target, String before) {
        AuthController.User u = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        String body = new String(req.getContentAsByteArray(), StandardCharsets.UTF_8);
        String email = u == null ? null : u.email();
        String path = req.getRequestURI();
        String action = req.getMethod();
        if (path.equals("/api/v1/auth/login")) {
            action = "LOGIN";
            try { email = JSON.readTree(body).path("email").asText(null); } catch (Exception ignored) { /* not json */ }
        } else if (path.equals("/api/v1/auth/logout")) {
            action = "LOGOUT";
        }
        String tenant = u == null ? null : u.tenantId();
        if (tenant == null && email != null) {
            tenant = db.sql("select tenant_id from app_user where lower(email)=lower(?)").param(email).query(String.class).optional().orElse(null);
        }
        String after = target[2] != null && res.getStatus() < 400 && !"DELETE".equals(req.getMethod()) ? snapshot(target[2], target[1]) : null;
        db.sql("""
                insert into audit_log (tenant_id, user_email, action, entity, entity_id, path, status, before_json, after_json, request, ip)
                values (?,?,?,?,?,?,?,?,?,?,?)""")
                .params(tenant, email, action, target[0], target[1], cut(path, 300), res.getStatus(), cut(before, 8000), cut(after, 8000),
                        cut(mask(body), 8000), cut(req.getRemoteAddr(), 60)).update();
    }

    /** [entity, id, table] from /api/v1/<seg>[/<id>] or /api/v1/<area>/<seg>[/<id>]. */
    static String[] target(String uri) {
        String[] p = uri.replaceFirst("^/api/v1/", "").split("/");
        String entity = p.length > 0 ? p[0] : null;
        String id = p.length > 1 && p[1].matches("\\d+") ? p[1] : null;
        if (id == null && p.length > 1 && !p[1].matches("\\d+")) {
            entity = p[1];
            id = p.length > 2 && p[2].matches("\\d+") ? p[2] : null;
        }
        String table = id == null ? null : TABLES.get(entity);
        return new String[]{entity, id, table};
    }

    /** The id of a newly created record from the JSON response ({"id":…} or {"patient":{"id":…}}). */
    static String createdId(byte[] body) {
        if (body == null || body.length == 0 || body.length > 256 * 1024) return null;
        try {
            JsonNode n = JSON.readTree(body);
            if (n.path("id").canConvertToLong()) return n.path("id").asText();
            for (Iterator<JsonNode> it = n.elements(); n.isObject() && it.hasNext(); ) {
                JsonNode c = it.next();
                if (c.isObject() && c.path("id").canConvertToLong()) return c.path("id").asText();
            }
        } catch (Exception ignored) { /* not JSON */ }
        return null;
    }

    private String snapshot(String table, String id) {
        try {
            var rows = db.sql("select * from " + table + " where id=?").param(Long.parseLong(id)).query().listOfRows();
            if (rows.isEmpty()) return null;
            Map<String, Object> row = new java.util.LinkedHashMap<>(rows.get(0));
            HIDDEN_COLS.forEach(row::remove);
            return JSON.writeValueAsString(row);
        } catch (Exception e) {
            return null;
        }
    }

    /** Replaces the values of any password / token / key / code fields with "***". */
    static String mask(String body) {
        if (body == null || body.isBlank()) return null;
        try {
            JsonNode n = JSON.readTree(body);
            maskNode(n);
            return JSON.writeValueAsString(n);
        } catch (Exception e) {
            return body.length() > 200 ? "(not JSON, " + body.length() + " bytes)" : SECRET.matcher(body).matches() ? "***" : body;
        }
    }

    private static void maskNode(JsonNode n) {
        if (n instanceof ObjectNode o) {
            for (Iterator<String> it = o.fieldNames(); it.hasNext(); ) {
                String f = it.next();
                if (SECRET.matcher(f).matches() && !f.equalsIgnoreCase("sku") && o.get(f).isValueNode()) o.put(f, "***");
                else maskNode(o.get(f));
            }
        } else if (n != null && n.isArray()) {
            n.forEach(AuditFilter::maskNode);
        }
    }

    private static String cut(String s, int n) {
        return s == null ? null : s.length() > n ? s.substring(0, n) : s;
    }
}
