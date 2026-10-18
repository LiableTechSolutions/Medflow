package com.medflow.vendor;

import com.medflow.platform.*;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Vendor control center: customers (tenants), plans, coupons, theme templates, platform branding and sales leads.
 * Only SUPER_ADMIN users reach these endpoints (enforced in {@link AuthInterceptor}).
 */
@RestController
@RequestMapping("/api/v1/platform")
public class PlatformController {
    /** A module as the product team sees it: licensed to the workspace, and whether the workspace has it switched on. */
    public record LicensedModule(String code, String name, String description, boolean licensed, boolean enabled) {}

    private static final Set<String> STATUSES = Set.of("TRIAL", "ACTIVE", "SUSPENDED", "CHURNED");
    private static final Set<String> LEAD_STATUSES = Set.of("NEW", "CONTACTED", "DEMO", "WON", "LOST");
    private final JdbcClient db;
    private final PricingService pricing;
    private final TenantProvisioner provisioner;

    public PlatformController(JdbcClient db, PricingService pricing, TenantProvisioner provisioner) {
        this.db = db;
        this.pricing = pricing;
        this.provisioner = provisioner;
    }

    public record TenantRow(String id, String name, String slug, String edition, String plan, String status, int seats,
                            BigDecimal mrr, BigDecimal listMrr, BigDecimal discountMrr, String billingCycle, String couponCode,
                            String source, String contactEmail, String phone, String city, LocalDate trialEnds, String notes,
                            LocalDateTime createdAt, long users, long patients, long appointments30d, long modulesOn) {}

    public record UpdateTenant(String name, String edition, String plan, String status, Integer seats, BigDecimal mrr,
                               String billingCycle, String contactEmail, String phone, String city, LocalDate trialEnds, String notes) {}

    public record Theme(Long id, String name, String description, String primaryColor, String accentColor, String sidebar,
                        String mode, String font, int radius, boolean isDefault, boolean active, int sortOrder) {}

    private static final String TENANT_SELECT = """
            select t.id, t.name, t.slug, t.edition, t.plan, t.status, t.seats, t.mrr, t.list_mrr, t.discount_mrr, t.billing_cycle,
                   t.coupon_code, t.source, t.contact_email, t.phone, t.city, t.trial_ends, t.notes, t.created_at,
              (select count(*) from app_user u where u.tenant_id = t.id) as users,
              (select count(*) from patient p where p.tenant_id = t.id) as patients,
              (select count(*) from appointment a where a.tenant_id = t.id and a.appt_date >= ?) as appointments30d,
              (select count(*) from module_registry m where m.tenant_id = t.id and m.licensed = true) as modules_on
            from tenant t where t.id <> 'platform'
            """;

    // ---------------------------------------------------------------- customers

    @GetMapping("/tenants")
    public List<TenantRow> tenants() {
        return db.sql(TENANT_SELECT + " order by t.created_at desc").param(LocalDate.now().minusDays(30))
                .query(TenantRow.class).list();
    }

    @GetMapping("/tenants/{id}")
    public Map<String, Object> tenant(@PathVariable String id) {
        TenantRow t = db.sql(TENANT_SELECT + " and t.id = ?").params(LocalDate.now().minusDays(30), id)
                .query(TenantRow.class).optional()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Customer not found"));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("tenant", t);
        out.put("modules", db.sql("select code, name, description, licensed, enabled from module_registry where tenant_id=? order by sort_order")
                .param(id).query(LicensedModule.class).list());
        record Member(Long id, String email, String fullName, String role, String tenantId) {}
        out.put("admins", db.sql("select id, email, full_name, role, tenant_id from app_user where tenant_id=? order by id")
                .param(id).query(Member.class).list());
        out.put("revenue30d", db.sql("""
                select coalesce(sum(p.amount),0) from payment p join invoice i on i.id = p.invoice_id
                where i.tenant_id = ? and p.paid_at >= ?""").params(id, LocalDate.now().minusDays(30).atStartOfDay())
                .query(BigDecimal.class).single());
        out.put("doctors", db.sql("select count(*) from doctor where tenant_id=?").param(id).query(Long.class).single());
        Map<String, String> theme = new LinkedHashMap<>();
        db.sql("select config_key, config_val from config_entry where tenant_id=? and (config_key like 'theme.%' or config_key like 'brand.%')")
                .param(id).query((rs, i) -> theme.put(rs.getString(1), rs.getString(2))).list();
        out.put("config", theme);
        out.put("redemptions", db.sql("""
                select c.code, c.description, r.discount_amount, r.months, r.redeemed_at from coupon_redemption r
                join coupon c on c.id = r.coupon_id where r.tenant_id = ? order by r.id desc""").param(id).query().listOfRows());
        return out;
    }

    @PostMapping("/tenants")
    public Map<String, Object> provision(@RequestBody TenantProvisioner.Request req) {
        TenantProvisioner.Result r = provisioner.provision(new TenantProvisioner.Request(req.name(), req.slug(), req.edition(),
                req.plan(), req.seats(), req.mrr(), req.billingCycle(), req.couponCode(), req.city(), req.phone(), req.adminName(),
                req.adminEmail(), req.adminPassword(), req.trialDays(), req.themeId(), req.leadId(), "SALES"));
        Map<String, Object> out = new LinkedHashMap<>(tenant(r.tenantId()));
        out.put("adminEmail", r.adminEmail());
        out.put("tempPassword", r.tempPassword());
        out.put("quote", r.quote());
        return out;
    }

    @PutMapping("/tenants/{id}")
    public Map<String, Object> update(@PathVariable String id, @RequestBody UpdateTenant u) {
        if (Tenant.PLATFORM.equals(id)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Cannot edit the platform workspace");
        if (u.status() != null && !STATUSES.contains(u.status())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown status");
        TenantRow cur = (TenantRow) tenant(id).get("tenant");
        String plan = u.plan() == null ? cur.plan() : u.plan();
        int seats = u.seats() == null ? cur.seats() : Math.max(1, u.seats());
        String status = u.status() == null ? cur.status() : u.status();
        String cycle = u.billingCycle() == null ? cur.billingCycle() : u.billingCycle();
        PricingService.Quote q = pricing.quote(plan, seats, cycle, u.mrr() == null ? cur.listMrr() : u.mrr(), null, id);
        BigDecimal recurringCoupon = recurringCoupon(cur.couponCode(), q.listMonthly().subtract(q.cycleDiscount()));
        BigDecimal mrr = q.mrr().subtract(recurringCoupon).max(BigDecimal.ZERO);
        db.sql("""
                update tenant set name=?, edition=?, plan=?, status=?, seats=?, mrr=?, list_mrr=?, discount_mrr=?, billing_cycle=?,
                  contact_email=?, phone=?, city=?, trial_ends=?, notes=? where id=?""")
                .params(u.name() == null ? cur.name() : u.name(), u.edition() == null ? cur.edition() : u.edition(), plan, status,
                        seats, mrr, q.listMonthly(), q.listMonthly().subtract(mrr), q.cycle(),
                        u.contactEmail() == null ? cur.contactEmail() : u.contactEmail(), u.phone() == null ? cur.phone() : u.phone(),
                        u.city() == null ? cur.city() : u.city(), u.trialEnds() == null ? cur.trialEnds() : u.trialEnds(),
                        u.notes() == null ? cur.notes() : u.notes(), id).update();
        if (!"ACTIVE".equals(status) && !"TRIAL".equals(status)) {
            db.sql("delete from auth_session where user_id in (select id from app_user where tenant_id=?)").param(id).update();
        }
        return tenant(id);
    }

    /** Recurring monthly discount of a REPEATING/FOREVER coupon already attached to a customer. */
    private BigDecimal recurringCoupon(String code, BigDecimal base) {
        return pricing.coupon(code).filter(c -> !"ONCE".equals(c.duration()))
                .map(c -> "PERCENT".equals(c.discountType())
                        ? base.multiply(c.discountValue()).divide(BigDecimal.valueOf(100), 2, RoundingMode.HALF_UP)
                        : c.discountValue().min(base))
                .orElse(BigDecimal.ZERO);
    }

    @PostMapping("/tenants/{id}/coupon")
    @Transactional
    public Map<String, Object> applyCoupon(@PathVariable String id, @RequestBody Map<String, String> body) {
        TenantRow cur = (TenantRow) tenant(id).get("tenant");
        PricingService.Quote q = pricing.quote(cur.plan(), cur.seats(), cur.billingCycle(), cur.listMrr(), body.get("code"), id);
        if (!q.couponValid()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, q.couponMessage());
        pricing.redeem(q, id);
        db.sql("update tenant set coupon_code=?, mrr=?, discount_mrr=? where id=?")
                .params(q.couponCode(), q.mrr(), q.listMonthly().subtract(q.mrr()), id).update();
        return tenant(id);
    }

    @DeleteMapping("/tenants/{id}/coupon")
    public Map<String, Object> removeCoupon(@PathVariable String id) {
        db.sql("update tenant set coupon_code=null where id=?").param(id).update();
        return update(id, new UpdateTenant(null, null, null, null, null, null, null, null, null, null, null, null));
    }

    @PutMapping("/tenants/{id}/modules/{code}")
    public Map<String, Object> toggleModule(@PathVariable String id, @PathVariable String code, @RequestBody Map<String, Boolean> body) {
        // Granting a licence switches the module on; revoking it also switches it off for the workspace.
        boolean on = Boolean.TRUE.equals(body.get("licensed") != null ? body.get("licensed") : body.get("enabled"));
        db.sql("update module_registry set licensed=?, enabled=? where tenant_id=? and code=?").params(on, on, id, code).update();
        return tenant(id);
    }

    /** Cloud workspaces: the vendor resets a customer's user (e.g. their only administrator forgot the password). */
    @PostMapping("/tenants/{id}/users/{userId}/reset-password")
    @Transactional
    public Map<String, Object> resetUserPassword(@PathVariable String id, @PathVariable long userId, jakarta.servlet.http.HttpServletRequest req) {
        String email = db.sql("select email from app_user where id=? and tenant_id=?").params(userId, id).query(String.class).optional()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        String temp = PasswordController.tempPassword();
        PasswordController.setPassword(db, userId, temp, true);
        db.sql("delete from auth_session where user_id=?").param(userId).update();
        AuthController.User by = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        PasswordController.event(db, id, "PASSWORD_RESET", email, "Reset by MedFlow support", by == null ? null : by.email());
        return Map.of("email", email, "tempPassword", temp);
    }

    @PostMapping("/tenants/{id}/apply-edition")
    @Transactional
    public Map<String, Object> applyEdition(@PathVariable String id, @RequestBody Map<String, String> body) {
        String edition = body.get("edition");
        List<String> on = TenantProvisioner.EDITION_MODULES.get(edition);
        if (on == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown edition");
        db.sql("update module_registry set licensed = false, enabled = false where tenant_id=?").param(id).update();
        for (String code : on) db.sql("update module_registry set licensed = true, enabled = true where tenant_id=? and code=?").params(id, code).update();
        db.sql("update tenant set edition=? where id=?").params(edition, id).update();
        return tenant(id);
    }

    /** Apply a theme template, or explicit theme/brand values, to a customer's workspace. */
    @PutMapping("/tenants/{id}/theme")
    @Transactional
    public Map<String, Object> tenantTheme(@PathVariable String id, @RequestBody Map<String, String> body) {
        if (body.get("templateId") != null && !body.get("templateId").isBlank()) {
            provisioner.applyTheme(id, Long.valueOf(body.get("templateId")));
        }
        body.forEach((k, v) -> {
            if ((k.startsWith("theme.") || k.startsWith("brand.")) && v != null) provisioner.setConfig(id, k, v);
        });
        return tenant(id);
    }

    @GetMapping("/slug-available")
    public Map<String, Object> slug(@RequestParam String value) {
        String s = TenantProvisioner.slugify(value);
        return Map.of("slug", s, "available", provisioner.slugAvailable(s));
    }

    // ---------------------------------------------------------------- pricing

    @GetMapping("/plans")
    public List<PricingService.Plan> plans() {
        return pricing.plans(false);
    }

    @PostMapping("/plans")
    public List<PricingService.Plan> savePlan(@RequestBody PricingService.Plan p) {
        if (p.code() == null || p.code().isBlank() || p.name() == null || p.name().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Code and name are required");
        }
        String code = p.code().trim().toUpperCase().replaceAll("[^A-Z0-9_]", "");
        int n = db.sql("""
                update plan set name=?, price=?, unit=?, description=?, features=?, trial_days=?, self_serve=?, active=?, sort_order=?
                where code=?""")
                .params(p.name(), p.price(), p.unit(), p.description(), p.features(), p.trialDays(), p.selfServe(), p.active(),
                        p.sortOrder(), code).update();
        if (n == 0) {
            db.sql("""
                    insert into plan (code, name, price, unit, description, features, trial_days, self_serve, active, sort_order)
                    values (?,?,?,?,?,?,?,?,?,?)""")
                    .params(code, p.name(), p.price(), p.unit() == null ? "doctor" : p.unit(), p.description(), p.features(),
                            p.trialDays(), p.selfServe(), true, p.sortOrder()).update();
        }
        return plans();
    }

    @PostMapping("/quote")
    public PricingService.Quote quote(@RequestBody Map<String, Object> body) {
        return pricing.quote((String) body.get("plan"), body.get("seats") == null ? 1 : ((Number) body.get("seats")).intValue(),
                (String) body.get("billingCycle"), body.get("mrr") == null ? null : new BigDecimal(body.get("mrr").toString()),
                (String) body.get("couponCode"), (String) body.get("tenantId"));
    }

    @GetMapping("/coupons")
    public List<PricingService.Coupon> coupons() {
        return pricing.coupons();
    }

    @PostMapping("/coupons")
    public List<PricingService.Coupon> saveCoupon(@RequestBody PricingService.Coupon c) {
        if (c.code() == null || !c.code().trim().matches("[A-Za-z0-9_-]{3,40}")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Code must be 3–40 letters, numbers, - or _");
        }
        if (c.discountValue() == null || c.discountValue().signum() <= 0) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Discount must be greater than zero");
        if ("PERCENT".equals(c.discountType()) && c.discountValue().compareTo(BigDecimal.valueOf(100)) > 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Percentage cannot exceed 100");
        }
        if ("REPEATING".equals(c.duration()) && (c.durationMonths() == null || c.durationMonths() < 1)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Repeating coupons need a number of months");
        }
        String code = c.code().trim().toUpperCase();
        String type = "FLAT".equals(c.discountType()) ? "FLAT" : "PERCENT";
        String duration = Set.of("ONCE", "REPEATING", "FOREVER").contains(c.duration()) ? c.duration() : "ONCE";
        String applies = c.appliesTo() == null || c.appliesTo().isBlank() ? null : c.appliesTo().toUpperCase().replace(" ", "");
        if (c.id() == null) {
            if (pricing.coupon(code).isPresent()) throw new ResponseStatusException(HttpStatus.CONFLICT, "Coupon code already exists");
            db.sql("""
                    insert into coupon (code, description, discount_type, discount_value, duration, duration_months, applies_to,
                      min_seats, max_redemptions, valid_from, valid_to, new_customers_only, active) values (?,?,?,?,?,?,?,?,?,?,?,?,?)""")
                    .params(code, c.description(), type, c.discountValue(), duration, "REPEATING".equals(duration) ? c.durationMonths() : null,
                            applies, Math.max(1, c.minSeats()), c.maxRedemptions(), c.validFrom(), c.validTo(), c.newCustomersOnly(), c.active())
                    .update();
        } else {
            db.sql("""
                    update coupon set code=?, description=?, discount_type=?, discount_value=?, duration=?, duration_months=?, applies_to=?,
                      min_seats=?, max_redemptions=?, valid_from=?, valid_to=?, new_customers_only=?, active=? where id=?""")
                    .params(code, c.description(), type, c.discountValue(), duration, "REPEATING".equals(duration) ? c.durationMonths() : null,
                            applies, Math.max(1, c.minSeats()), c.maxRedemptions(), c.validFrom(), c.validTo(), c.newCustomersOnly(), c.active(), c.id())
                    .update();
        }
        return coupons();
    }

    @GetMapping("/coupons/{id}/redemptions")
    public List<Map<String, Object>> redemptions(@PathVariable long id) {
        return db.sql("""
                select r.id, r.tenant_id, t.name as tenant_name, t.plan, r.discount_amount, r.months, r.redeemed_at
                from coupon_redemption r left join tenant t on t.id = r.tenant_id where r.coupon_id = ? order by r.id desc""")
                .param(id).query().listOfRows();
    }

    // ---------------------------------------------------------------- themes & platform branding

    @GetMapping("/themes")
    public List<Theme> themes() {
        return db.sql("""
                select id, name, description, primary_color, accent_color, sidebar, mode, font, radius, is_default, active, sort_order
                from theme_template order by sort_order, id""").query(Theme.class).list();
    }

    @PostMapping("/themes")
    @Transactional
    public List<Theme> saveTheme(@RequestBody Theme t) {
        if (t.name() == null || t.name().isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Name is required");
        if (t.isDefault()) db.sql("update theme_template set is_default = false").update();
        if (t.id() == null) {
            db.sql("""
                    insert into theme_template (name, description, primary_color, accent_color, sidebar, mode, font, radius, is_default, active, sort_order)
                    values (?,?,?,?,?,?,?,?,?,?,?)""")
                    .params(t.name(), t.description(), t.primaryColor(), t.accentColor(), t.sidebar(), t.mode(), t.font(), t.radius(),
                            t.isDefault(), true, t.sortOrder()).update();
        } else {
            db.sql("""
                    update theme_template set name=?, description=?, primary_color=?, accent_color=?, sidebar=?, mode=?, font=?, radius=?,
                      is_default=?, active=?, sort_order=? where id=?""")
                    .params(t.name(), t.description(), t.primaryColor(), t.accentColor(), t.sidebar(), t.mode(), t.font(), t.radius(),
                            t.isDefault(), t.active(), t.sortOrder(), t.id()).update();
        }
        return themes();
    }

    @GetMapping("/settings")
    public Map<String, String> settings() {
        Map<String, String> out = new LinkedHashMap<>();
        db.sql("select config_key, config_val from config_entry where tenant_id='platform' order by config_key")
                .query((rs, i) -> out.put(rs.getString(1), rs.getString(2))).list();
        return out;
    }

    @PutMapping("/settings")
    @Transactional
    public Map<String, String> saveSettings(@RequestBody Map<String, String> values) {
        values.forEach((k, v) -> {
            if (k.matches("(platform|landing|signup|billing)\\.[A-Za-z0-9.]+") && v != null) provisioner.setConfig(Tenant.PLATFORM, k, v);
        });
        return settings();
    }

    // ---------------------------------------------------------------- overview & leads

    @GetMapping("/overview")
    public Map<String, Object> overview() {
        List<TenantRow> all = tenants();
        Map<String, Object> out = new LinkedHashMap<>();
        List<TenantRow> active = all.stream().filter(t -> "ACTIVE".equals(t.status())).toList();
        BigDecimal mrr = active.stream().map(TenantRow::mrr).reduce(BigDecimal.ZERO, BigDecimal::add);
        out.put("customers", all.size());
        out.put("active", active.size());
        out.put("trial", all.stream().filter(t -> "TRIAL".equals(t.status())).count());
        out.put("suspended", all.stream().filter(t -> "SUSPENDED".equals(t.status()) || "CHURNED".equals(t.status())).count());
        out.put("mrr", mrr);
        out.put("arr", mrr.multiply(BigDecimal.valueOf(12)));
        out.put("discounts", active.stream().map(TenantRow::discountMrr).reduce(BigDecimal.ZERO, BigDecimal::add));
        out.put("trialPipeline", all.stream().filter(t -> "TRIAL".equals(t.status())).map(TenantRow::mrr).reduce(BigDecimal.ZERO, BigDecimal::add));
        out.put("selfSignups", all.stream().filter(t -> "SELF_SIGNUP".equals(t.source())).count());
        out.put("seats", all.stream().mapToInt(TenantRow::seats).sum());
        out.put("patients", all.stream().mapToLong(TenantRow::patients).sum());
        out.put("appointments30d", all.stream().mapToLong(TenantRow::appointments30d).sum());
        out.put("gmv30d", db.sql("select coalesce(sum(p.amount),0) from payment p join invoice i on i.id = p.invoice_id where p.paid_at >= ?")
                .param(LocalDate.now().minusDays(30).atStartOfDay()).query(BigDecimal.class).single());
        out.put("newLeads", db.sql("select count(*) from sales_lead where status='NEW'").query(Long.class).single());
        out.put("activeCoupons", db.sql("select count(*) from coupon where active = true").query(Long.class).single());

        Map<String, BigDecimal> byEdition = new LinkedHashMap<>();
        active.forEach(t -> byEdition.merge(t.edition(), t.mrr(), BigDecimal::add));
        out.put("mrrByEdition", byEdition.entrySet().stream().map(e -> Map.of("label", e.getKey(), "value", e.getValue())).toList());
        List<Map<String, Object>> signups = new ArrayList<>();
        YearMonth now = YearMonth.now();
        for (int i = 5; i >= 0; i--) {
            YearMonth m = now.minusMonths(i);
            signups.add(Map.of("month", m.getMonth().toString().substring(0, 3),
                    "sales", all.stream().filter(t -> YearMonth.from(t.createdAt()).equals(m) && !"SELF_SIGNUP".equals(t.source())).count(),
                    "self", all.stream().filter(t -> YearMonth.from(t.createdAt()).equals(m) && "SELF_SIGNUP".equals(t.source())).count()));
        }
        out.put("signups", signups);
        out.put("trialsEnding", all.stream().filter(t -> "TRIAL".equals(t.status()) && t.trialEnds() != null)
                .sorted((a, b) -> a.trialEnds().compareTo(b.trialEnds())).limit(5).toList());
        out.put("recent", all.stream().limit(5).toList());
        return out;
    }

    @GetMapping("/leads")
    public List<LeadController.Lead> leads() {
        return db.sql("select id, full_name, email, phone, organisation, segment, size, message, status, created_at "
                + "from sales_lead order by id desc").query(LeadController.Lead.class).list();
    }

    @PutMapping("/leads/{id}")
    public List<LeadController.Lead> leadStatus(@PathVariable long id, @RequestBody Map<String, String> body) {
        String s = body.get("status");
        if (!LEAD_STATUSES.contains(s)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown status");
        db.sql("update sales_lead set status=? where id=?").params(s, id).update();
        return leads();
    }
}
