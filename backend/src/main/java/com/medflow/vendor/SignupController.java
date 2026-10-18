package com.medflow.vendor;

import com.medflow.platform.*;

import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Public self-service signup: options, slug check, coupon check, and workspace creation with auto sign-in. */
@RestController
@RequestMapping("/api/v1/public")
public class SignupController {
    private static final SecureRandom RANDOM = new SecureRandom();
    private final JdbcClient db;
    private final PricingService pricing;
    private final TenantProvisioner provisioner;
    private final PlatformController platform;

    public SignupController(JdbcClient db, PricingService pricing, TenantProvisioner provisioner, PlatformController platform) {
        this.db = db;
        this.pricing = pricing;
        this.provisioner = provisioner;
        this.platform = platform;
    }

    public record Signup(String organisation, String slug, String edition, String plan, Integer seats, String billingCycle,
                         String couponCode, String city, String phone, String fullName, String email, String password,
                         Long themeId, Boolean acceptTerms) {}

    /** Vendor branding for the landing page, signup and Control Center (safe subset of platform settings). */
    @GetMapping("/platform")
    public Map<String, String> branding() {
        Map<String, String> out = new LinkedHashMap<>();
        platform.settings().forEach((k, v) -> {
            if (k.startsWith("platform.") || k.startsWith("landing.") || k.startsWith("signup.") || k.startsWith("billing.")) out.put(k, v);
        });
        return out;
    }

    @GetMapping("/signup/options")
    public Map<String, Object> options() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("plans", pricing.plans(true));
        out.put("themes", platform.themes().stream().filter(PlatformController.Theme::active).toList());
        out.put("settings", branding());
        return out;
    }

    @GetMapping("/signup/slug")
    public Map<String, Object> slug(@RequestParam String value) {
        String s = TenantProvisioner.slugify(value);
        return Map.of("slug", s, "available", provisioner.slugAvailable(s));
    }

    @PostMapping("/signup/quote")
    public PricingService.Quote quote(@RequestBody Map<String, Object> body) {
        String plan = (String) body.get("plan");
        var p = pricing.plan(plan).filter(PricingService.Plan::active)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown plan"));
        return pricing.quote(p.code(), body.get("seats") == null ? 1 : ((Number) body.get("seats")).intValue(),
                (String) body.get("billingCycle"), null, (String) body.get("couponCode"), null);
    }

    @PostMapping("/signup")
    public Map<String, Object> signup(@RequestBody Signup s) {
        if (!"true".equals(branding().getOrDefault("signup.enabled", "true"))) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Self-service signup is currently closed. Please contact sales.");
        }
        if (!Boolean.TRUE.equals(s.acceptTerms())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Please accept the terms to continue");
        if (s.password() == null || s.password().length() < 8) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Password must be at least 8 characters");
        var plan = pricing.plan(s.plan()).filter(p -> p.active() && p.selfServe())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "This plan is not available for online signup"));
        int trial = Integer.parseInt(branding().getOrDefault("signup.trialDays", String.valueOf(plan.trialDays())));
        TenantProvisioner.Result r = provisioner.provision(new TenantProvisioner.Request(s.organisation(), s.slug(), s.edition(),
                plan.code(), s.seats(), null, s.billingCycle(), s.couponCode(), s.city(), s.phone(), s.fullName(), s.email(),
                s.password(), trial, s.themeId(), null, "SELF_SIGNUP"));

        byte[] b = new byte[24];
        RANDOM.nextBytes(b);
        String token = HexFormat.of().formatHex(b);
        db.sql("insert into auth_session (token, user_id) values (?, ?)").params(token, r.adminUserId()).update();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("token", token);
        out.put("user", new AuthController.User(r.adminUserId(), r.adminEmail(), s.fullName(), "ADMIN", r.tenantId(), java.util.List.of("ADMIN"), null));
        out.put("slug", r.slug());
        out.put("quote", r.quote());
        out.put("trialDays", trial);
        return out;
    }

    /** Clinic-side: theme templates offered by the vendor (used by Settings → Branding). */
    @GetMapping("/themes")
    public List<PlatformController.Theme> themes() {
        return platform.themes().stream().filter(PlatformController.Theme::active).toList();
    }
}
