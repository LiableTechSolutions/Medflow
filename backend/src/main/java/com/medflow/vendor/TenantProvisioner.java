package com.medflow.vendor;

import com.medflow.platform.*;

import java.math.BigDecimal;
import java.security.SecureRandom;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** Creates a fully working customer workspace. Shared by the Control Center and self-service signup. */
@Service
public class TenantProvisioner {
    public static final Map<String, List<String>> EDITION_MODULES = Map.of(
            "SOLO", List.of("PAT", "APT", "QUE", "OPD", "BIL", "CMS", "RPT", "WAP"),
            "CLINIC", List.of("PAT", "APT", "QUE", "OPD", "BIL", "PHM", "LAB", "CMS", "RPT", "CRM", "WAP"),
            "LAB", List.of("PAT", "QUE", "LAB", "BIL", "CMS", "RPT", "WAP"),
            "PHARMACY", List.of("PAT", "PHM", "BIL", "RPT", "WAP"),
            "HOSPITAL", List.of("PAT", "APT", "QUE", "OPD", "BIL", "PHM", "LAB", "IPD", "OTM", "INS", "CMS", "RPT", "CRM", "HRM", "AIX", "WAP"));
    private static final SecureRandom RANDOM = new SecureRandom();

    public record Request(String name, String slug, String edition, String plan, Integer seats, BigDecimal mrr,
                          String billingCycle, String couponCode, String city, String phone, String adminName,
                          String adminEmail, String adminPassword, Integer trialDays, Long themeId, Long leadId, String source) {}

    public record Result(String tenantId, String slug, long adminUserId, String adminEmail, String tempPassword,
                         PricingService.Quote quote) {}

    private final JdbcClient db;
    private final PricingService pricing;
    private final AccessService access;

    public TenantProvisioner(JdbcClient db, PricingService pricing, AccessService access) {
        this.db = db;
        this.pricing = pricing;
        this.access = access;
    }

    public static String slugify(String s) {
        String out = s == null ? "" : s.trim().toLowerCase().replaceAll("[^a-z0-9]+", "-").replaceAll("(^-|-$)", "");
        return out.length() > 40 ? out.substring(0, 40).replaceAll("-$", "") : out;
    }

    public boolean slugAvailable(String slug) {
        return slug.length() >= 3 && !List.of("app", "platform", "api", "admin", "www", "login", "signup", "site").contains(slug)
                && db.sql("select count(*) from tenant where slug=?").param(slug).query(Long.class).single() == 0;
    }

    @Transactional
    public Result provision(Request req) {
        if (req.name() == null || req.name().isBlank() || req.adminEmail() == null || !req.adminEmail().contains("@")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Organisation name and a valid admin email are required");
        }
        String slug = slugify(req.slug() == null || req.slug().isBlank() ? req.name() : req.slug());
        if (!slugAvailable(slug)) throw new ResponseStatusException(HttpStatus.CONFLICT, "Workspace URL '" + slug + "' is not available");
        String email = req.adminEmail().trim().toLowerCase();
        if (db.sql("select count(*) from app_user where lower(email)=?").param(email).query(Long.class).single() > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "An account with that email already exists");
        }
        if (req.adminPassword() != null && !req.adminPassword().isBlank() && req.adminPassword().length() < 8) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Password must be at least 8 characters");
        }
        String edition = EDITION_MODULES.containsKey(req.edition()) ? req.edition() : "CLINIC";
        String planCode = req.plan() == null ? "CLINIC" : req.plan();
        var plan = pricing.plan(planCode).orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown plan"));
        int seats = req.seats() == null || req.seats() < 1 ? 1 : req.seats();
        PricingService.Quote q = pricing.quote(planCode, seats, req.billingCycle(), req.mrr(), req.couponCode(), null);
        if (req.couponCode() != null && !req.couponCode().isBlank() && !q.couponValid()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, q.couponMessage());
        }
        int trialDays = req.trialDays() == null ? plan.trialDays() : Math.max(0, req.trialDays());
        String status = trialDays > 0 ? "TRIAL" : "ACTIVE";
        String id = "t-" + slug;

        db.sql("""
                insert into tenant (id, name, slug, edition, plan, status, seats, mrr, list_mrr, discount_mrr, billing_cycle,
                  coupon_code, contact_email, city, phone, trial_ends, source)
                values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""")
                .params(id, req.name().trim(), slug, edition, planCode, status, seats, q.mrr(), q.listMonthly(),
                        q.listMonthly().subtract(q.mrr()), q.cycle(), q.couponValid() ? q.couponCode() : null, email,
                        req.city(), req.phone(), trialDays > 0 ? LocalDate.now().plusDays(trialDays) : null,
                        req.source() == null ? "SALES" : req.source()).update();
        pricing.redeem(q, id);

        List<String> on = EDITION_MODULES.get(edition);
        db.sql("select code, name, description, sort_order from module_registry where tenant_id='default' order by sort_order")
                .query((rs, i) -> {
                    db.sql("insert into module_registry (tenant_id, code, name, description, licensed, enabled, sort_order) values (?,?,?,?,?,?,?)")
                            .params(id, rs.getString(1), rs.getString(2), rs.getString(3), on.contains(rs.getString(1)), on.contains(rs.getString(1)), rs.getInt(4)).update();
                    return null;
                }).list();

        applyTheme(id, req.themeId());
        for (String[] kv : new String[][]{{"brand.name", req.name().trim()}, {"brand.tagline", "Powered by MedFlow"},
                {"brand.currency", "INR"}, {"brand.phone", req.phone() == null ? "" : req.phone()}, {"i18n.default", "en"}}) {
            setConfig(id, kv[0], kv[1]);
        }

        db.sql("insert into branch (tenant_id, name, city) values (?, 'Main', ?)").params(id, req.city()).update();
        for (String[] qd : new String[][]{{"GEN", "General OPD"}, {"LAB", "Lab Collection"}, {"PHM", "Pharmacy"}}) {
            db.sql("insert into queue_def (tenant_id, code, name) values (?,?,?)").params(id, qd[0], qd[1]).update();
        }
        db.sql("insert into service (tenant_id, code, name, category, price, tax_pct) select ?, code, name, category, price, tax_pct from service where tenant_id='default'")
                .param(id).update();
        db.sql("""
                insert into lab_test (tenant_id, code, name, sample, price, unit, ref_low, ref_high, category, tat_hours, active)
                select ?, code, name, sample, price, unit, ref_low, ref_high, category, tat_hours, active from lab_test where tenant_id='default'""")
                .param(id).update();
        db.sql("insert into cms_page (tenant_id, slug, title, body, status, sections) select ?, slug, ?, body, 'PUBLISHED', sections from cms_page where tenant_id='default' and slug='home'")
                .params(id, req.name().trim()).update();

        boolean generated = req.adminPassword() == null || req.adminPassword().isBlank();
        String password = generated ? tempPassword() : req.adminPassword();
        // A password made up for them (sales-created workspace) must be changed at first sign-in.
        db.sql("insert into app_user (tenant_id, email, full_name, role, password_hash, must_change_password) values (?,?,?,?,?,?)")
                .params(id, email, req.adminName() == null || req.adminName().isBlank() ? "Administrator" : req.adminName().trim(),
                        "ADMIN", new BCryptPasswordEncoder().encode(password), generated).update();
        long userId = db.sql("select id from app_user where lower(email)=?").param(email).query(Long.class).single();

        access.ensureDefaults(id);
        if (req.leadId() != null) db.sql("update sales_lead set status='WON' where id=?").param(req.leadId()).update();
        return new Result(id, slug, userId, email, generated ? password : null, q);
    }

    /** Copies a theme template (or the default one) into the tenant's theme.* settings. */
    public Map<String, String> applyTheme(String tenantId, Long templateId) {
        String cols = "select primary_color, accent_color, sidebar, mode, font, radius from theme_template where active = true and ";
        var rows = templateId == null
                ? db.sql(cols + "is_default = true").query().listOfRows()
                : db.sql(cols + "id = ?").param(templateId).query().listOfRows();
        Map<String, String> theme = new LinkedHashMap<>();
        if (rows.isEmpty()) return theme;
        var t = rows.get(0);
        theme.put("theme.primary", (String) t.get("primary_color"));
        theme.put("theme.accent", (String) t.get("accent_color"));
        theme.put("theme.sidebar", (String) t.get("sidebar"));
        theme.put("theme.mode", (String) t.get("mode"));
        theme.put("theme.font", (String) t.get("font"));
        theme.put("theme.radius", String.valueOf(t.get("radius")));
        theme.forEach((k, v) -> setConfig(tenantId, k, v));
        return theme;
    }

    public void setConfig(String tenantId, String key, String value) {
        int n = db.sql("update config_entry set config_val=? where tenant_id=? and scope='tenant' and config_key=?")
                .params(value, tenantId, key).update();
        if (n == 0) {
            db.sql("insert into config_entry (tenant_id, scope, config_key, config_val) values (?, 'tenant', ?, ?)")
                    .params(tenantId, key, value).update();
        }
    }

    static String tempPassword() {
        String chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 12; i++) sb.append(chars.charAt(RANDOM.nextInt(chars.length())));
        return sb.toString();
    }
}
