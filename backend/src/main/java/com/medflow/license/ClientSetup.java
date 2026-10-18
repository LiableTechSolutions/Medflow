package com.medflow.license;

import com.medflow.platform.AccessService;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * First run of an installed copy. On the very first start the demo data that ships in the migrations is removed
 * (sample patients, demo users, sample customers, the vendor workspace), keeping only the catalogues a new hospital
 * starts from (services, lab tests, OT procedures, website page, settings). Then the setup wizard: license key →
 * hospital details → the hospital's own administrator. There is no vendor login in an installed copy.
 */
@RestController
@RequestMapping("/api/v1/public")
@Order(0)
public class ClientSetup implements ApplicationRunner {
    private static final Logger log = LoggerFactory.getLogger(ClientSetup.class);

    /** Kept for the hospital's own workspace ("default"); everything else that holds data is cleared. */
    private static final Set<String> KEEP = Set.of("tenant", "module_registry", "config_entry", "service", "lab_test", "lab_package",
            "lab_package_test", "cms_page", "queue_def", "branch", "role_permission", "role_def", "i18n_override", "ot_procedure",
            "shift_def", "theme_template", "plan", "license_store", "flyway_schema_history");

    private final JdbcClient db;
    private final LicenseService license;
    private final AccessService access;

    public ClientSetup(JdbcClient db, LicenseService license, AccessService access) {
        this.db = db;
        this.license = license;
        this.access = access;
    }

    public record SetupForm(String hospitalName, String city, String phone, String adminName, String adminEmail, String adminPassword) {}

    public record LicenseForm(String token) {}

    @Override
    public void run(ApplicationArguments args) {
        if (!license.isClient()) return;
        if (flag("client.cleaned") == null) {
            removeDemoData();
            setFlag("client.cleaned", "true");
            log.info("First start: demo data removed. Open MedFlow in the browser to finish setup.");
        }
        license.resync();
    }

    @GetMapping("/license/status")
    public Map<String, Object> status() {
        Map<String, Object> m = license.view();
        m.put("setupDone", !license.isClient() || flag("client.setup") != null);
        return m;
    }

    @PostMapping("/license/apply")
    public Map<String, Object> apply(@RequestBody LicenseForm f) {
        if (f == null || f.token() == null || f.token().isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Paste the license key");
        license.apply(f.token());
        return status();
    }

    @PostMapping("/setup")
    @Transactional
    public Map<String, Object> setup(@RequestBody SetupForm f) {
        if (!license.isClient()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Not available");
        if (flag("client.setup") != null) throw new ResponseStatusException(HttpStatus.CONFLICT, "This installation is already set up. Sign in instead.");
        if (!license.writeAllowed()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Enter a valid license key first");
        if (f.hospitalName() == null || f.hospitalName().isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter the hospital name");
        if (f.adminName() == null || f.adminName().isBlank() || f.adminEmail() == null || !f.adminEmail().contains("@")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter the administrator's name and a valid email");
        }
        if (f.adminPassword() == null || f.adminPassword().length() < 8) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "The password must be at least 8 characters");
        }
        String name = f.hospitalName().trim();
        String slug = name.toLowerCase().replaceAll("[^a-z0-9]+", "-").replaceAll("(^-|-$)", "");
        if (slug.length() > 40) slug = slug.substring(0, 40);
        if (slug.length() < 3) slug = "hospital";
        db.sql("update tenant set name=?, slug=?, status='ACTIVE', city=?, phone=?, contact_email=?, trial_ends=null where id='default'")
                .params(name, slug, blank(f.city()), blank(f.phone()), f.adminEmail().trim().toLowerCase()).update();
        setConfig("brand.name", name);
        setConfig("brand.phone", f.phone() == null ? "" : f.phone().trim());
        db.sql("update branch set city=? where tenant_id='default'").param(blank(f.city())).update();
        db.sql("update cms_page set title=? where tenant_id='default' and slug='home'").param(name).update();
        db.sql("insert into app_user (tenant_id, email, full_name, role, password_hash) values ('default',?,?,'ADMIN',?)")
                .params(f.adminEmail().trim().toLowerCase(), f.adminName().trim(), new BCryptPasswordEncoder().encode(f.adminPassword())).update();
        access.ensureDefaults("default");
        setFlag("client.setup", "true");
        license.invalidate();
        return status();
    }

    /** Deletes sample data. H2 only (installed copies always use the embedded database). */
    void removeDemoData() {
        List<Map<String, Object>> cols = db.sql("""
                select lower(table_name) as t, max(case when lower(column_name)='tenant_id' then 1 else 0 end) as has_tenant
                from information_schema.columns where table_schema = current_schema() group by table_name""").query().listOfRows();
        db.sql("SET REFERENTIAL_INTEGRITY FALSE").update();
        try {
            for (Map<String, Object> c : cols) {
                String t = (String) c.get("t");
                boolean hasTenant = ((Number) c.get("has_tenant")).intValue() == 1;
                if (!KEEP.contains(t)) {
                    db.sql("delete from " + t).update();
                } else if (hasTenant) {
                    db.sql("delete from " + t + " where tenant_id <> 'default'").update();
                }
            }
            db.sql("delete from tenant where id <> 'default'").update();
            db.sql("update tenant set name='New hospital', slug='hospital', contact_email=null, city=null, phone=null where id='default'").update();
            db.sql("delete from config_entry where tenant_id='default' and config_key in ('brand.name','brand.phone','brand.email','brand.address','brand.tagline')").update();
            db.sql("update branch set name='Main' where tenant_id='default'").update();
        } finally {
            db.sql("SET REFERENTIAL_INTEGRITY TRUE").update();
        }
    }

    private String flag(String k) {
        return db.sql("select v from license_store where k=?").param(k).query(String.class).optional().orElse(null);
    }

    private void setFlag(String k, String v) {
        if (db.sql("update license_store set v=? where k=?").params(v, k).update() == 0) {
            db.sql("insert into license_store (k, v) values (?,?)").params(k, v).update();
        }
    }

    private void setConfig(String key, String value) {
        if (db.sql("update config_entry set config_val=? where tenant_id='default' and scope='tenant' and config_key=?").params(value, key).update() == 0) {
            db.sql("insert into config_entry (tenant_id, scope, config_key, config_val) values ('default','tenant',?,?)").params(key, value).update();
        }
    }

    private static String blank(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }
}
