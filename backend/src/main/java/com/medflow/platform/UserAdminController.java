package com.medflow.platform;

import jakarta.servlet.http.HttpServletRequest;
import com.medflow.license.LicenseService;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Workspace admin: users (with several roles each), custom roles and the access matrix. */
@RestController
@RequestMapping("/api/v1")
public class UserAdminController {
    private static final SecureRandom RANDOM = new SecureRandom();
    private final JdbcClient db;
    private final AccessService access;
    private final LicenseService license;

    public UserAdminController(JdbcClient db, AccessService access, LicenseService license) {
        this.db = db;
        this.access = access;
        this.license = license;
    }

    /** role = primary role; extraRoles = any additional roles; doctorId = linked doctor profile (optional). */
    public record UserForm(String fullName, String email, String role, List<String> extraRoles, Long doctorId, String phone) {}

    public record UserRow(Long id, String email, String fullName, String role, List<String> roles, Long doctorId, String doctorName, String phone, boolean mfaEnabled) {}

    /** The signed-in user's own permissions, used by the UI to show or hide screens. */
    @GetMapping("/auth/permissions")
    public Map<String, AccessService.Perm> mine(HttpServletRequest req) {
        return access.forUser(me(req));
    }

    @GetMapping("/users")
    public List<UserRow> users() {
        record Base(Long id, String email, String fullName, String role, Long doctorId, String doctorName, String phone, boolean mfaEnabled) {}
        return db.sql("""
                        select u.id, u.email, u.full_name, u.role, u.doctor_id, d.full_name as doctor_name, u.phone, u.mfa_enabled
                        from app_user u left join doctor d on d.id = u.doctor_id
                        where u.tenant_id=? order by u.id""")
                .param(Tenant.id()).query(Base.class).list().stream()
                .map(b -> new UserRow(b.id(), b.email(), b.fullName(), b.role(), access.rolesOf(b.id(), b.role()), b.doctorId(), b.doctorName(), b.phone(), b.mfaEnabled()))
                .toList();
    }

    @PostMapping("/users")
    @Transactional
    public Map<String, Object> create(@RequestBody UserForm u) {
        if (u.fullName() == null || u.fullName().isBlank() || u.email() == null || !u.email().contains("@")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Name and a valid email are required");
        }
        String role = u.role() == null ? "RECEPTION" : u.role();
        List<String> extras = validRoles(role, u.extraRoles());
        Long doctorId = validDoctor(u.doctorId(), null);
        String email = u.email().trim().toLowerCase();
        if (db.sql("select count(*) from app_user where lower(email)=?").param(email).query(Long.class).single() > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "A user with that email already exists");
        }
        license.checkSeatAvailable();
        String password = tempPassword();
        db.sql("insert into app_user (tenant_id, email, full_name, role, password_hash, doctor_id, must_change_password, phone) values (?,?,?,?,?,?,true,?)")
                .params(Tenant.id(), email, u.fullName().trim(), role, new BCryptPasswordEncoder().encode(password), doctorId, com.medflow.patient.Phones.normalize(u.phone())).update();
        long id = db.sql("select id from app_user where lower(email)=?").param(email).query(Long.class).single();
        license.invalidate();
        saveExtras(id, extras);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("users", users());
        out.put("email", email);
        out.put("tempPassword", password);
        return out;
    }

    /** Change a user's roles and doctor link. Body may hold only {role} (older clients) or the full form. */
    @PutMapping("/users/{id}")
    @Transactional
    public List<UserRow> update(@PathVariable long id, @RequestBody UserForm body, HttpServletRequest req) {
        String current = db.sql("select role from app_user where id=? and tenant_id=?").params(id, Tenant.id())
                .query(String.class).optional()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        String role = body.role() == null ? current : body.role();
        List<String> extras = body.extraRoles() == null
                ? access.rolesOf(id, current).stream().filter(r -> !r.equals(current) && !r.equals(role)).toList()
                : validRoles(role, body.extraRoles());
        validRoles(role, extras);
        if (me(req).id() == id && !"ADMIN".equals(role) && !extras.contains("ADMIN")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "You cannot remove your own administrator role");
        }
        // Older clients send only {role}: keep the existing doctor link. The full form sends doctorId (null = unlink).
        Long doctorId = body.extraRoles() == null && body.doctorId() == null
                ? db.sql("select doctor_id from app_user where id=?").param(id).query(Long.class).optional().orElse(null)
                : validDoctor(body.doctorId(), id);
        db.sql("update app_user set role=?, doctor_id=? where id=? and tenant_id=?").params(role, doctorId, id, Tenant.id()).update();
        // Mobile number (for SMS sign-in / reset codes); an older client that doesn't send it keeps the existing one.
        if (body.phone() != null) db.sql("update app_user set phone=? where id=? and tenant_id=?").params(com.medflow.patient.Phones.normalize(body.phone()), id, Tenant.id()).update();
        saveExtras(id, extras);
        return users();
    }

    // ---- custom roles ----

    @GetMapping("/roles")
    public List<Map<String, Object>> roles() {
        List<Map<String, Object>> out = new ArrayList<>();
        Map<String, Long> counts = new LinkedHashMap<>();
        db.sql("""
                        select r, count(*) from (
                          select u.role as r from app_user u where u.tenant_id=?
                          union all select ur.role from user_role ur join app_user u on u.id = ur.user_id where u.tenant_id=?) x
                        group by r""").params(Tenant.id(), Tenant.id())
                .query((rs, i) -> counts.put(rs.getString(1), rs.getLong(2))).list();
        access.roleNames(Tenant.id()).forEach((code, name) -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("code", code);
            m.put("name", name);
            m.put("builtIn", AccessService.BUILT_IN_NAMES.containsKey(code));
            m.put("users", counts.getOrDefault(code, 0L));
            out.add(m);
        });
        return out;
    }

    @PostMapping("/roles")
    @Transactional
    public List<Map<String, Object>> createRole(@RequestBody Map<String, String> body) {
        String name = body.get("name") == null ? "" : body.get("name").trim();
        if (name.length() < 2) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Give the role a name");
        String code = "C_" + name.toUpperCase().replaceAll("[^A-Z0-9]+", "_").replaceAll("^_|_$", "");
        if (code.equals("C_")) code = "C_" + Long.toString(System.currentTimeMillis(), 36).toUpperCase(); // non-Latin names
        if (code.length() > 30) code = code.substring(0, 30);
        if (access.roleNames(Tenant.id()).containsKey(code)
                || access.roleNames(Tenant.id()).values().stream().anyMatch(n -> n.equalsIgnoreCase(body.get("name").trim()))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "A role with that name already exists");
        }
        db.sql("insert into role_def (tenant_id, code, name) values (?,?,?)").params(Tenant.id(), code, name).update();
        // Start a new role with view access copied from another role, or nothing.
        String copyFrom = body.get("copyFrom");
        for (String m : AccessService.MODULES) {
            AccessService.Perm p = copyFrom != null && access.roles(Tenant.id()).contains(copyFrom)
                    ? access.forRole(Tenant.id(), copyFrom).get(m) : new AccessService.Perm(false, false);
            access.set(Tenant.id(), code, m, p.view(), p.edit());
        }
        return roles();
    }

    @DeleteMapping("/roles/{code}")
    @Transactional
    public List<Map<String, Object>> deleteRole(@PathVariable String code) {
        if (AccessService.BUILT_IN_NAMES.containsKey(code)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Built-in roles cannot be deleted");
        }
        long inUse = db.sql("""
                        select count(*) from app_user u where u.tenant_id=? and (u.role=?
                          or exists (select 1 from user_role ur where ur.user_id=u.id and ur.role=?))""")
                .params(Tenant.id(), code, code).query(Long.class).single();
        if (inUse > 0) throw new ResponseStatusException(HttpStatus.CONFLICT, "Remove this role from its " + inUse + " user(s) first");
        db.sql("delete from role_permission where tenant_id=? and role=?").params(Tenant.id(), code).update();
        db.sql("delete from role_def where tenant_id=? and code=?").params(Tenant.id(), code).update();
        return roles();
    }

    // ---- access matrix ----

    @GetMapping("/access")
    public Map<String, Object> matrix() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("roles", access.roles(Tenant.id()));
        out.put("roleNames", access.roleNames(Tenant.id()));
        out.put("modules", AccessService.MODULES);
        out.put("licensed", access.licensedModules(Tenant.id()));
        out.put("matrix", access.matrix(Tenant.id()));
        return out;
    }

    @PutMapping("/access/{role}/{module}")
    public Map<String, Object> set(@PathVariable String role, @PathVariable String module, @RequestBody AccessService.Perm p) {
        if (!access.roles(Tenant.id()).contains(role) || !AccessService.MODULES.contains(module)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown role or module");
        }
        access.set(Tenant.id(), role, module, p.view(), p.edit());
        return matrix();
    }

    // ---- helpers ----

    private List<String> validRoles(String primary, List<String> extras) {
        List<String> allowed = new ArrayList<>(access.roles(Tenant.id()));
        allowed.add("ADMIN");
        if (!allowed.contains(primary)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown role: " + primary);
        LinkedHashSet<String> out = new LinkedHashSet<>();
        for (String r : extras == null ? List.<String>of() : extras) {
            if (!allowed.contains(r)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown role: " + r);
            if (!r.equals(primary)) out.add(r);
        }
        return List.copyOf(out);
    }

    private Long validDoctor(Long doctorId, Long userId) {
        if (doctorId == null) return null;
        if (db.sql("select count(*) from doctor where id=? and tenant_id=?").params(doctorId, Tenant.id()).query(Long.class).single() == 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Doctor profile not found");
        }
        String taken = db.sql("select full_name from app_user where doctor_id=? and tenant_id=? and id <> ?")
                .params(doctorId, Tenant.id(), userId == null ? -1L : userId).query(String.class).optional().orElse(null);
        if (taken != null) throw new ResponseStatusException(HttpStatus.CONFLICT, "That doctor profile is already linked to " + taken);
        return doctorId;
    }

    private void saveExtras(long userId, List<String> extras) {
        db.sql("delete from user_role where user_id=?").param(userId).update();
        for (String r : extras) db.sql("insert into user_role (user_id, role) values (?,?)").params(userId, r).update();
    }

    private static AuthController.User me(HttpServletRequest req) {
        return (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
    }

    private static String tempPassword() {
        String chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 12; i++) sb.append(chars.charAt(RANDOM.nextInt(chars.length())));
        return sb.toString();
    }
}
