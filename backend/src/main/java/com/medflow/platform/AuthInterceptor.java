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
                access.rolesOf(userId, role), doctorId);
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
