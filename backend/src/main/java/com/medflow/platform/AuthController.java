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
        Row u = db.sql(ROW + " where lower(u.email) = ?")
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
        // Two-step login: the password was right; now the authenticator code (or a backup code) is asked for.
        if (u.mfaEnabled()) {
            String mfaToken = randomHex(24);
            db.sql("insert into one_time_code (purpose, user_id, code_hash, channel, expires_at) values ('MFA_LOGIN', ?, ?, 'APP', ?)")
                    .params(u.id(), sha256(mfaToken), java.time.LocalDateTime.now().plusMinutes(5)).update();
            return Map.of("mfaRequired", true, "mfaToken", mfaToken);
        }
        return session(u);
    }

    public record MfaLogin(String mfaToken, String code) {}

    /** Second step: the 6-digit code from the authenticator app, or one of the one-time backup codes. */
    @PostMapping("/login/mfa")
    @org.springframework.transaction.annotation.Transactional
    public Map<String, Object> loginMfa(@RequestBody MfaLogin req) {
        var otp = db.sql("select id, user_id, attempts from one_time_code where purpose='MFA_LOGIN' and code_hash=? and used_at is null and expires_at > ?")
                .params(sha256(req.mfaToken() == null ? "" : req.mfaToken()), java.time.LocalDateTime.now()).query().listOfRows().stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "The sign-in took too long — enter your password again"));
        long otpId = ((Number) otp.get("id")).longValue(), userId = ((Number) otp.get("user_id")).longValue();
        if (((Number) otp.get("attempts")).intValue() >= 5) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Too many wrong codes — enter your password again");
        db.sql("update one_time_code set attempts = attempts + 1 where id=?").param(otpId).update();
        Row u = db.sql(ROW + " where u.id = ?").param(userId).query(Row.class).single();
        String code = req.code() == null ? "" : req.code().replaceAll("[\s-]", "");
        boolean ok = Totp.verify(u.mfaSecret(), code, System.currentTimeMillis());
        if (!ok && u.mfaBackup() != null && code.length() == 8) {
            // Backup codes are one-time: used ones are removed.
            List<String> left = new java.util.ArrayList<>(List.of(u.mfaBackup().split(",")));
            if (left.remove(sha256(code.toUpperCase()))) {
                ok = true;
                db.sql("update app_user set mfa_backup=? where id=?").params(String.join(",", left), userId).update();
            }
        }
        if (!ok) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "That code is not right — check the time on your phone and try the newest code");
        db.sql("update one_time_code set used_at = CURRENT_TIMESTAMP where id=?").param(otpId).update();
        return session(u);
    }

    record Row(Long id, String email, String fullName, String role, String tenantId, String passwordHash,
               String tenantStatus, Long doctorId, boolean mustChangePassword, boolean mfaEnabled, String mfaSecret, String mfaBackup) {}

    static final String ROW = """
            select u.id, u.email, u.full_name, u.role, u.tenant_id, u.password_hash, t.status as tenant_status, u.doctor_id, u.must_change_password,
              u.mfa_enabled, u.mfa_secret, u.mfa_backup
            from app_user u join tenant t on t.id = u.tenant_id""";

    private Map<String, Object> session(Row u) {
        String token = randomHex(24);
        db.sql("insert into auth_session (token, user_id) values (?, ?)").params(token, u.id()).update();
        return Map.of("token", token, "mustChangePassword", u.mustChangePassword(), "user", new User(u.id(), u.email(), u.fullName(),
                u.role(), u.tenantId(), access.rolesOf(u.id(), u.role()), u.doctorId()));
    }

    static String randomHex(int bytes) {
        byte[] b = new byte[bytes];
        RANDOM.nextBytes(b);
        return HexFormat.of().formatHex(b);
    }

    public static String sha256(String s) {
        try {
            return HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(s.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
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
