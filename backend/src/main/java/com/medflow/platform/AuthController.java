package com.medflow.platform;

import jakarta.servlet.http.HttpServletRequest;
import com.medflow.license.LicenseService;
import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {
    private static final SecureRandom RANDOM = new SecureRandom();
    private final JdbcClient db;
    private final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();

    private final AccessService access;
    private final LicenseService license;

    public AuthController(JdbcClient db, AccessService access, LicenseService license) {
        this.db = db;
        this.access = access;
        this.license = license;
    }

    /** role = primary role (default dashboard); roles = primary plus extra roles; doctorId links a doctor profile. */
    public record User(Long id, String email, String fullName, String role, String tenantId, List<String> roles, Long doctorId) {
        public boolean has(String r) { return roles.contains(r); }
        public boolean isAdmin() { return roles.contains("ADMIN"); }
    }

    public record Login(String email, String password) {}

    @PostMapping("/login")
    public Map<String, Object> login(@RequestBody Login req) {
        record Row(Long id, String email, String fullName, String role, String tenantId, String passwordHash,
                   String tenantStatus, Long doctorId, boolean mustChangePassword) {}
        Row u = db.sql("""
                        select u.id, u.email, u.full_name, u.role, u.tenant_id, u.password_hash, t.status as tenant_status, u.doctor_id, u.must_change_password
                        from app_user u join tenant t on t.id = u.tenant_id where lower(u.email) = ?""")
                .param(req.email() == null ? "" : req.email().trim().toLowerCase())
                .query(Row.class).optional()
                .filter(r -> req.password() != null && encoder.matches(req.password(), r.passwordHash()))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid email or password"));
        if ("SUSPENDED".equals(u.tenantStatus()) && !"SUPER_ADMIN".equals(u.role())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "This workspace is suspended. Contact your MedFlow account manager.");
        }
        if (license.isClient() && ("SUPER_ADMIN".equals(u.role()) || !Tenant.DEFAULT.equals(u.tenantId()))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid email or password");
        }
        byte[] b = new byte[24];
        RANDOM.nextBytes(b);
        String token = HexFormat.of().formatHex(b);
        db.sql("insert into auth_session (token, user_id) values (?, ?)").params(token, u.id()).update();
        return Map.of("token", token, "mustChangePassword", u.mustChangePassword(), "user", new User(u.id(), u.email(), u.fullName(),
                u.role(), u.tenantId(), access.rolesOf(u.id(), u.role()), u.doctorId()));
    }

    @GetMapping("/me")
    public User me(HttpServletRequest req) {
        return (User) req.getAttribute(AuthInterceptor.USER_ATTR);
    }

    @PostMapping("/logout")
    public Map<String, String> logout(@RequestHeader(value = "Authorization", required = false) String auth) {
        if (auth != null && auth.startsWith("Bearer ")) {
            db.sql("delete from auth_session where token = ?").param(auth.substring(7)).update();
        }
        return Map.of("status", "ok");
    }
}
