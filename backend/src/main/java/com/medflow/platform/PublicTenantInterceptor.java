package com.medflow.platform;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

/** Resolves the tenant for public pages (website, booking, TV board) from X-Tenant or ?tenant=, by slug. */
@Component
public class PublicTenantInterceptor implements HandlerInterceptor {
    private final JdbcClient db;

    public PublicTenantInterceptor(JdbcClient db) {
        this.db = db;
    }

    @Override
    public boolean preHandle(HttpServletRequest req, HttpServletResponse res, Object handler) throws Exception {
        String slug = req.getHeader("X-Tenant");
        if (slug == null || slug.isBlank()) slug = req.getParameter("tenant");
        if (slug == null || slug.isBlank()) {
            Tenant.set(Tenant.DEFAULT);
            return true;
        }
        var id = db.sql("select id from tenant where slug = ? and status <> 'SUSPENDED' and id <> ?")
                .params(slug.trim().toLowerCase(), Tenant.PLATFORM).query(String.class).optional();
        if (id.isEmpty()) {
            res.setStatus(404);
            res.setContentType("application/json");
            res.getWriter().write("{\"error\":\"Unknown site\",\"message\":\"Unknown site\"}");
            return false;
        }
        Tenant.set(id.get());
        return true;
    }

    @Override
    public void afterCompletion(HttpServletRequest req, HttpServletResponse res, Object handler, Exception ex) {
        Tenant.clear();
    }
}
