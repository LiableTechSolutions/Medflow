package com.medflow.license;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

/**
 * Installed copies without a valid license stay readable (lists, records, reports, exports) but refuse changes.
 * Registered for /api/v1/** except sign-in and the public license/setup endpoints.
 */
@Component
public class LicenseInterceptor implements HandlerInterceptor {
    private final LicenseService license;

    public LicenseInterceptor(LicenseService license) {
        this.license = license;
    }

    @Override
    public boolean preHandle(HttpServletRequest req, HttpServletResponse res, Object handler) throws Exception {
        if (!license.isClient()) return true;
        String m = req.getMethod();
        if ("GET".equals(m) || "HEAD".equals(m) || "OPTIONS".equals(m)) return true;
        if (license.writeAllowed()) return true;
        String msg = license.state().message();
        if (msg == null) msg = "Your MedFlow license is not active. Enter a license key to continue.";
        res.setStatus(402);
        res.setContentType("application/json");
        String safe = msg.replace("\"", "'");
        res.getWriter().write("{\"error\":\"LICENSE\",\"license\":true,\"message\":\"" + safe + "\"}");
        return false;
    }
}
