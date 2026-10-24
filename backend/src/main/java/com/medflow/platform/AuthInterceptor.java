package com.medflow.platform;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import com.medflow.license.LicenseService;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

@Component
public class AuthInterceptor implements HandlerInterceptor {
    public static final String USER_ATTR = "medflow.user";
    private final JdbcClient db;
    private final AccessService access;
    private final LicenseService license;

    public AuthInterceptor(JdbcClient db, AccessService access, LicenseService license) {
        this.db = db;
        this.access = access;
        this.license = license;
    }

    @Override
    public boolean preHandle(HttpServletRequest req, HttpServletResponse res, Object handler) throws Exception {
        if ("OPTIONS".equals(req.getMethod())) return true;
        String auth = req.getHeader("Authorization");
        Optional<Map<String, Object>> row = Optional.empty();
        if (auth != null && auth.startsWith("Bearer ")) {
            row = db.sql("""
                    select u.id, u.email, u.full_name, u.role, u.tenant_id, u.doctor_id, u.must_change_password, t.status as tenant_status
                    from auth_session s join app_user u on u.id = s.user_id join tenant t on t.id = u.tenant_id
                    where s.token = ?""")
                    .param(auth.substring(7)).query().listOfRows().stream().findFirst();
        }
        // Public API: an API key (header X-Api-Key, or "Authorization: Bearer mf_…") acts as an administrator of its workspace,
        // read-only unless the key is read-write; it can't manage users, keys, passwords or the vendor console.
        String apiKey = req.getHeader("X-Api-Key");
        if (apiKey == null && auth != null && auth.startsWith("Bearer mf_")) apiKey = auth.substring(7);
        String apiScope = null;
        if (apiKey != null) {
            final String keyText = apiKey.trim();
            String[] parts = keyText.split("_");
            if (parts.length != 3 || !"mf".equals(parts[0])) return deny(res, 401, "Invalid API key");
            var key = db.sql("""
                    select k.id, k.name, k.scope, k.key_hash, k.tenant_id, k.last_used, t.status as tenant_status from api_key k join tenant t on t.id = k.tenant_id
                    where k.prefix=? and k.revoked_at is null""").param(parts[1]).query().listOfRows().stream()
                    .filter(k -> java.security.MessageDigest.isEqual(AuthController.sha256(keyText).getBytes(), ((String) k.get("key_hash")).getBytes()))
                    .findFirst();
            if (key.isEmpty()) return deny(res, 401, "Invalid or revoked API key");
            String p = req.getRequestURI().replaceFirst("^/api/v1", "");
            if (p.startsWith("/developer") || p.startsWith("/users") || p.startsWith("/roles") || p.startsWith("/access") || p.startsWith("/auth/")
                    || p.startsWith("/platform") || p.startsWith("/security-events") || p.startsWith("/audit") || p.startsWith("/messaging/settings")
                    || p.startsWith("/payments/settings") || p.startsWith("/whatsapp/settings") || p.startsWith("/whatsapp/connection")) {
                return deny(res, 403, "Not available with an API key");
            }
            apiScope = (String) key.get().get("scope");
            if ("read".equals(apiScope) && !"GET".equals(req.getMethod())) return deny(res, 403, "This API key is read-only");
            Object last = key.get().get("last_used");
            if (last == null || ((java.sql.Timestamp) last).toLocalDateTime().isBefore(java.time.LocalDateTime.now().minusMinutes(1))) {
                db.sql("update api_key set last_used=CURRENT_TIMESTAMP where id=?").param(key.get().get("id")).update();
            }
            Map<String, Object> k = new java.util.HashMap<>();
            k.put("id", -((Number) key.get().get("id")).longValue());
            k.put("email", "api:" + key.get().get("name"));
            k.put("full_name", "API key: " + key.get().get("name"));
            k.put("role", "ADMIN");
            k.put("tenant_id", key.get().get("tenant_id"));
            k.put("doctor_id", null);
            k.put("must_change_password", false);
            k.put("tenant_status", key.get().get("tenant_status"));
            row = Optional.of(k);
        }
        if (row.isEmpty()) return deny(res, 401, "unauthorized");
        Map<String, Object> r = row.get();
        String role = (String) r.get("role");
        String tenantId = (String) r.get("tenant_id");
        if ("SUSPENDED".equals(r.get("tenant_status")) && !"SUPER_ADMIN".equals(role)) {
            return deny(res, 403, "This workspace is suspended. Contact your MedFlow account manager.");
        }
        // After a reset the user must pick a new password before doing anything else.
        if (Boolean.TRUE.equals(r.get("must_change_password")) && !req.getRequestURI().startsWith("/api/v1/auth/")) {
            return deny(res, 428, "PASSWORD_CHANGE_REQUIRED");
        }
        // Installed copies have no vendor console and no vendor login.
        if (license.isClient() && ("SUPER_ADMIN".equals(role) || !"default".equals(tenantId))) return deny(res, 403, "forbidden");
        boolean platformPath = req.getRequestURI().startsWith("/api/v1/platform/");
        if (platformPath && !"SUPER_ADMIN".equals(role)) return deny(res, 403, "forbidden");
        long userId = ((Number) r.get("id")).longValue();
        Long doctorId = r.get("doctor_id") == null ? null : ((Number) r.get("doctor_id")).longValue();
        AuthController.User user = new AuthController.User(userId, (String) r.get("email"), (String) r.get("full_name"), role, tenantId,
                apiScope != null ? java.util.List.of("ADMIN") : access.rolesOf(userId, role), doctorId);
        req.setAttribute(USER_ATTR, user);
        Tenant.set(tenantId);

        String module = AccessService.moduleFor(req.getRequestURI(), req.getMethod());
        if (module != null && !"SUPER_ADMIN".equals(role)) {
            if (!"SET".equals(module)) {
                Boolean on = db.sql("select enabled and licensed from module_registry where tenant_id=? and code=?")
                        .params(tenantId, module).query(Boolean.class).optional().orElse(false);
                if (!on || !license.moduleAllowed(module)) return deny(res, 403, "This module is not enabled for your workspace");
            }
            AccessService.Perm p = access.forUser(user).get(module);
            boolean write = !"GET".equals(req.getMethod());
            if (p == null || (write ? !p.edit() : !p.view())) {
                return deny(res, 403, "Your role does not have " + (write ? "edit" : "view") + " access to this module");
            }
        }
        return true;
    }

    @Override
    public void afterCompletion(HttpServletRequest req, HttpServletResponse res, Object handler, Exception ex) {
        Tenant.clear();
    }

    private static boolean deny(HttpServletResponse res, int status, String msg) throws java.io.IOException {
        res.setStatus(status);
        res.setContentType("application/json");
        res.getWriter().write("{\"error\":\"" + msg.replace("\"", "'") + "\",\"message\":\"" + msg.replace("\"", "'") + "\"}");
        return false;
    }
}
