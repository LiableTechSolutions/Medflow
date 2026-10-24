package com.medflow.platform;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

/**
 * Role-based access per tenant. ADMIN implicitly has everything; other roles read
 * {@code role_permission}. Defaults are seeded for every tenant on startup and on provisioning.
 */
@Service
@Order(10)
public class AccessService implements ApplicationRunner {
    public static final List<String> ROLES = List.of("DOCTOR", "NURSE", "RECEPTION", "PHARMACIST", "LAB_TECH", "ACCOUNTANT");
    /** Module codes that permissions apply to; SET = settings, users and access control. */
    public static final List<String> MODULES = List.of("PAT", "APT", "QUE", "OPD", "IPD", "OTM", "BIL", "INS", "PHM", "LAB", "CRM", "HRM", "AIX", "CMS", "RPT", "WAP", "SET");

    public record Perm(boolean view, boolean edit) {}

    // role -> "view codes" | "edit codes"
    private static final Map<String, String[]> DEFAULTS = Map.of(
            "DOCTOR", new String[]{"PAT APT QUE OPD IPD OTM LAB PHM RPT AIX WAP", "PAT APT OPD IPD OTM LAB AIX WAP"},
            "NURSE", new String[]{"PAT APT QUE OPD IPD OTM LAB WAP", "PAT QUE IPD OTM WAP"},
            "RECEPTION", new String[]{"PAT APT QUE BIL IPD OTM INS CRM WAP", "PAT APT QUE BIL CRM INS WAP"},
            "PHARMACIST", new String[]{"PAT PHM RPT WAP", "PHM WAP"},
            "LAB_TECH", new String[]{"PAT LAB QUE RPT WAP", "LAB QUE WAP"},
            "ACCOUNTANT", new String[]{"PAT BIL INS PHM RPT HRM OTM WAP", "BIL INS"});

    private final JdbcClient db;

    public AccessService(JdbcClient db) {
        this.db = db;
    }

    @Override
    public void run(ApplicationArguments args) {
        db.sql("select id from tenant where id <> ?").param(Tenant.PLATFORM).query(String.class).list().forEach(this::ensureDefaults);
    }

    /** Adds default rows for any role/module pair the tenant doesn't have yet (admin edits are never overwritten). */
    public void ensureDefaults(String tenantId) {
        var existing = db.sql("select role || '|' || module_code from role_permission where tenant_id=?").param(tenantId)
                .query(String.class).list();
        DEFAULTS.forEach((role, sets) -> {
            List<String> view = List.of(sets[0].split(" "));
            List<String> edit = List.of(sets[1].split(" "));
            for (String m : MODULES) {
                if (existing.contains(role + "|" + m)) continue;
                db.sql("insert into role_permission (tenant_id, role, module_code, can_view, can_edit) values (?,?,?,?,?)")
                        .params(tenantId, role, m, view.contains(m) || edit.contains(m), edit.contains(m)).update();
            }
        });
    }

    public static final Map<String, String> BUILT_IN_NAMES = Map.of(
            "ADMIN", "Administrator", "DOCTOR", "Doctor", "NURSE", "Nurse", "RECEPTION", "Front desk",
            "PHARMACIST", "Pharmacist", "LAB_TECH", "Lab technician", "ACCOUNTANT", "Accountant");

    public Map<String, Perm> forRole(String tenantId, String role) {
        return forRoles(tenantId, List.of(role));
    }

    /** Union of the permissions of every role the user holds; any admin role grants everything. */
    public Map<String, Perm> forRoles(String tenantId, Collection<String> roles) {
        Map<String, Perm> out = new LinkedHashMap<>();
        boolean admin = roles.contains("ADMIN") || roles.contains("SUPER_ADMIN");
        for (String m : MODULES) out.put(m, new Perm(admin, admin));
        if (admin || roles.isEmpty()) return out;
        db.sql("select module_code, can_view, can_edit from role_permission where tenant_id=? and role in ("
                        + String.join(",", Collections.nCopies(roles.size(), "?")) + ")")
                .params(concat(tenantId, roles))
                .query((rs, i) -> {
                    Perm cur = out.get(rs.getString(1));
                    boolean v = rs.getBoolean(2), e = rs.getBoolean(3);
                    return out.put(rs.getString(1), cur == null ? new Perm(v, e) : new Perm(cur.view() || v, cur.edit() || e));
                }).list();
        return out;
    }

    /**
     * What a signed-in user can actually use: their roles' permissions, with every module that is not licensed to the
     * workspace or is switched off removed (settings stay reachable for admins).
     */
    public Map<String, Perm> forUser(AuthController.User u) {
        Map<String, Perm> out = forRoles(u.tenantId(), u.roles());
        if (u.roles().contains("SUPER_ADMIN")) return out;
        List<String> active = activeModules(u.tenantId());
        out.replaceAll((m, p) -> "SET".equals(m) || active.contains(m) ? p : new Perm(false, false));
        return out;
    }

    /** Modules the workspace is licensed for and has switched on. */
    public List<String> activeModules(String tenantId) {
        return db.sql("select code from module_registry where tenant_id=? and licensed = true and enabled = true")
                .param(tenantId).query(String.class).list();
    }

    /** Modules the product has licensed to this workspace (on or off). */
    public List<String> licensedModules(String tenantId) {
        return db.sql("select code from module_registry where tenant_id=? and licensed = true").param(tenantId).query(String.class).list();
    }

    /** Primary role first, then any extra roles. */
    public List<String> rolesOf(long userId, String primary) {
        List<String> out = new ArrayList<>(List.of(primary));
        db.sql("select role from user_role where user_id=? order by role").param(userId).query(String.class).list()
                .forEach(r -> { if (!out.contains(r)) out.add(r); });
        return out;
    }

    /** Built-in roles plus the workspace's own (ADMIN is not listed; it always has full access). */
    public List<String> roles(String tenantId) {
        List<String> out = new ArrayList<>(ROLES);
        out.addAll(db.sql("select code from role_def where tenant_id=? order by created_at").param(tenantId).query(String.class).list());
        return out;
    }

    public Map<String, String> roleNames(String tenantId) {
        Map<String, String> out = new LinkedHashMap<>();
        out.put("ADMIN", BUILT_IN_NAMES.get("ADMIN"));
        ROLES.forEach(r -> out.put(r, BUILT_IN_NAMES.get(r)));
        db.sql("select code, name from role_def where tenant_id=? order by created_at").param(tenantId)
                .query((rs, i) -> out.put(rs.getString(1), rs.getString(2))).list();
        return out;
    }

    public Map<String, Map<String, Perm>> matrix(String tenantId) {
        Map<String, Map<String, Perm>> out = new LinkedHashMap<>();
        for (String r : roles(tenantId)) out.put(r, forRole(tenantId, r));
        return out;
    }

    private static Object[] concat(String first, Collection<String> rest) {
        List<Object> all = new ArrayList<>();
        all.add(first);
        all.addAll(rest);
        return all.toArray();
    }

    public void set(String tenantId, String role, String module, boolean view, boolean edit) {
        int n = db.sql("update role_permission set can_view=?, can_edit=? where tenant_id=? and role=? and module_code=?")
                .params(view || edit, edit, tenantId, role, module).update();
        if (n == 0) {
            db.sql("insert into role_permission (tenant_id, role, module_code, can_view, can_edit) values (?,?,?,?,?)")
                    .params(tenantId, role, module, view || edit, edit).update();
        }
    }

    /** Which module guards an API path; null = any signed-in user. */
    static String moduleFor(String path, String method) {
        String p = path.replaceFirst("^/api/v1", "");
        if (p.startsWith("/patients")) return "PAT";
        if (p.startsWith("/appointments")) return "APT";
        if (p.startsWith("/queues")) return "QUE";
        if (p.startsWith("/ai-services")) return "AIX";
        if (p.startsWith("/encounters") || p.startsWith("/ai")) return "OPD";
        if (p.startsWith("/ipd")) return "IPD";
        if (p.startsWith("/ot/") || p.equals("/ot")) return "OTM";
        if (p.startsWith("/crm")) return "CRM";
        if (p.startsWith("/hr")) return "HRM";
        if (p.startsWith("/insurance")) return "INS";
        if (p.startsWith("/invoices")) return "BIL";
        if (p.startsWith("/inventory") || p.startsWith("/pharmacy")) return "PHM";
        if (p.startsWith("/lab")) return "LAB";
        if (p.startsWith("/cms")) return "CMS";
        if (p.startsWith("/reports")) return "RPT";
        if (p.startsWith("/users") || p.startsWith("/access") || p.startsWith("/roles")) return "SET";
        // WhatsApp module: view = message log, edit = send; settings and connection are for administrators (checked in the controller).
        if (p.startsWith("/whatsapp")) return "WAP";
        if (p.startsWith("/pdf/pharmacy")) return "PHM";
        if (p.startsWith("/pdf/invoice")) return "BIL";
        if (p.startsWith("/payments/settings") && !"GET".equals(method)) return "SET";
        boolean write = !"GET".equals(method);
        if (write && (p.startsWith("/config") || p.startsWith("/fields") || p.startsWith("/modules") || p.startsWith("/masters") || p.startsWith("/i18n"))) return "SET";
        return null;
    }
}
