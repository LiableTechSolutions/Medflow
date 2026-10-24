package com.medflow.platform;

import com.medflow.messaging.MessagingService;
import jakarta.servlet.http.HttpServletRequest;
import java.security.SecureRandom;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Two-step login with an authenticator app (set up / switch off by the user; an administrator's password reset also
 * switches it off for a lost phone), and "forgot password" with a one-time code sent by email or SMS.
 */
@RestController
@RequestMapping("/api/v1/auth")
public class MfaController {
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final String CODES = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private final JdbcClient db;
    private final MessagingService msg;

    public MfaController(JdbcClient db, MessagingService msg) {
        this.db = db;
        this.msg = msg;
    }

    public record Code(String code) {}

    @GetMapping("/mfa")
    public Map<String, Object> status(HttpServletRequest req) {
        AuthController.User me = me(req);
        boolean on = db.sql("select mfa_enabled from app_user where id=?").param(me.id()).query(Boolean.class).single();
        String backup = db.sql("select mfa_backup from app_user where id=?").param(me.id()).query(String.class).optional().orElse(null);
        return Map.of("enabled", on, "backupCodesLeft", backup == null || backup.isBlank() ? 0 : backup.split(",").length);
    }

    /** Step 1: a new secret (not active yet) and the link the QR code shows. */
    @PostMapping("/mfa/setup")
    public Map<String, Object> setup(HttpServletRequest req) {
        AuthController.User me = me(req);
        if (db.sql("select mfa_enabled from app_user where id=?").param(me.id()).query(Boolean.class).single()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Two-step login is already on");
        }
        String secret = Totp.newSecret();
        db.sql("update app_user set mfa_secret=? where id=?").params(secret, me.id()).update();
        String issuer = db.sql("select coalesce(max(config_val), 'MedFlow') from config_entry where tenant_id=? and scope='tenant' and config_key='brand.name'")
                .param(me.tenantId()).query(String.class).single();
        return Map.of("secret", secret, "uri", Totp.otpauthUri(issuer + " (MedFlow)", me.email(), secret));
    }

    /** Step 2: the first code from the app proves it is set up; returns 8 one-time backup codes (shown once). */
    @PostMapping("/mfa/enable")
    @Transactional
    public Map<String, Object> enable(@RequestBody Code c, HttpServletRequest req) {
        AuthController.User me = me(req);
        String secret = db.sql("select mfa_secret from app_user where id=?").param(me.id()).query(String.class).optional().orElse(null);
        if (secret == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Start the set-up first");
        if (!Totp.verify(secret, c.code(), System.currentTimeMillis())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "That code is not right — check the time on your phone and type the newest code");
        }
        List<String> plain = new ArrayList<>(), hashed = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            StringBuilder sb = new StringBuilder();
            for (int j = 0; j < 8; j++) sb.append(CODES.charAt(RANDOM.nextInt(CODES.length())));
            plain.add(sb.substring(0, 4) + "-" + sb.substring(4));
            hashed.add(AuthController.sha256(sb.toString()));
        }
        db.sql("update app_user set mfa_enabled=true, mfa_backup=? where id=?").params(String.join(",", hashed), me.id()).update();
        PasswordController.event(db, me.tenantId(), "MFA_ON", me.email(), "Two-step login switched on", me.email());
        return Map.of("enabled", true, "backupCodes", plain);
    }

    @PostMapping("/mfa/disable")
    @Transactional
    public Map<String, Object> disable(@RequestBody Code c, HttpServletRequest req) {
        AuthController.User me = me(req);
        String secret = db.sql("select mfa_secret from app_user where id=?").param(me.id()).query(String.class).optional().orElse(null);
        if (!Totp.verify(secret, c.code(), System.currentTimeMillis())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "That code is not right");
        db.sql("update app_user set mfa_enabled=false, mfa_secret=null, mfa_backup=null where id=?").param(me.id()).update();
        PasswordController.event(db, me.tenantId(), "MFA_OFF", me.email(), "Two-step login switched off", me.email());
        return Map.of("enabled", false);
    }

    // ---- forgot password

    public record Forgot(String email) {}

    public record Reset(String email, String code, String newPassword) {}

    private static final String GENERIC = "If this email belongs to an account and email or SMS is set up, a 6-digit code has been sent. "
            + "No code? Ask your administrator to reset your password.";

    @PostMapping("/forgot")
    @Transactional
    public Map<String, Object> forgot(@RequestBody Forgot f) {
        var u = db.sql("select id, tenant_id, email, phone from app_user where lower(email)=lower(?) and role <> 'SUPER_ADMIN'")
                .param(f.email() == null ? "" : f.email().trim()).query().listOfRows().stream().findFirst();
        if (u.isEmpty()) return Map.of("message", GENERIC);
        long userId = ((Number) u.get().get("id")).longValue();
        String tenant = (String) u.get().get("tenant_id");
        long recent = db.sql("select count(*) from one_time_code where purpose='RESET' and user_id=? and created_at > ?")
                .params(userId, LocalDateTime.now().minusHours(1)).query(Long.class).single();
        if (recent >= 3) return Map.of("message", GENERIC);
        String code = String.format("%06d", RANDOM.nextInt(1_000_000));
        String brand = db.sql("select coalesce(max(config_val), 'MedFlow') from config_entry where tenant_id=? and scope='tenant' and config_key='brand.name'")
                .param(tenant).query(String.class).single();
        String text = code + " is your " + brand + " password reset code. It works for 10 minutes. If you didn't ask for it, ignore this message.";
        String channel = null;
        if (msg.emailReady(tenant)) {
            msg.send(tenant, "EMAIL", (String) u.get().get("email"), brand + " password reset code", text, null, "otp", "system");
            channel = "EMAIL";
        }
        Object phone = u.get().get("phone");
        if (msg.smsReady(tenant) && phone != null && !phone.toString().isBlank()) {
            msg.send(tenant, "SMS", phone.toString(), null, text, null, "otp", "system");
            channel = channel == null ? "SMS" : "BOTH";
        }
        if (channel != null) {
            db.sql("insert into one_time_code (purpose, user_id, code_hash, channel, expires_at) values ('RESET', ?, ?, ?, ?)")
                    .params(userId, AuthController.sha256(userId + ":" + code), channel, LocalDateTime.now().plusMinutes(10)).update();
        }
        return Map.of("message", GENERIC);
    }

    @PostMapping("/forgot/reset")
    @Transactional
    public Map<String, Object> reset(@RequestBody Reset r) {
        var u = db.sql("select id, tenant_id, email from app_user where lower(email)=lower(?)").param(r.email() == null ? "" : r.email().trim())
                .query().listOfRows().stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "The code is not right or has expired"));
        long userId = ((Number) u.get("id")).longValue();
        var otp = db.sql("select id, code_hash, attempts from one_time_code where purpose='RESET' and user_id=? and used_at is null and expires_at > ? order by id desc")
                .params(userId, LocalDateTime.now()).query().listOfRows().stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "The code is not right or has expired"));
        long otpId = ((Number) otp.get("id")).longValue();
        if (((Number) otp.get("attempts")).intValue() >= 5) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Too many wrong tries — ask for a new code");
        db.sql("update one_time_code set attempts = attempts + 1 where id=?").param(otpId).update();
        String code = r.code() == null ? "" : r.code().replaceAll("\\D", "");
        if (!java.security.MessageDigest.isEqual(AuthController.sha256(userId + ":" + code).getBytes(), ((String) otp.get("code_hash")).getBytes())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "The code is not right or has expired");
        }
        PasswordController.checkStrength(r.newPassword());
        db.sql("update app_user set password_hash=?, must_change_password=false, password_changed_at=CURRENT_TIMESTAMP where id=?")
                .params(new BCryptPasswordEncoder().encode(r.newPassword()), userId).update();
        db.sql("update one_time_code set used_at=CURRENT_TIMESTAMP where id=?").param(otpId).update();
        db.sql("delete from auth_session where user_id=?").param(userId).update();
        PasswordController.event(db, (String) u.get("tenant_id"), "PASSWORD_RESET", (String) u.get("email"), "Reset with a one-time code", (String) u.get("email"));
        return Map.of("ok", true);
    }

    private static AuthController.User me(HttpServletRequest req) {
        return (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
    }
}
