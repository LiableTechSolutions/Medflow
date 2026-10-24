package com.medflow.platform;

import jakarta.servlet.http.HttpServletRequest;
import java.security.SecureRandom;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Passwords: every user can change their own; an administrator can reset anyone's in the workspace (the user gets a
 * temporary password and must choose a new one at next sign-in). The administrator's own forgotten password is handled
 * by a second administrator, by the vendor (cloud), or by a recovery key (installed copy, see AdminRecovery).
 */
@RestController
@RequestMapping("/api/v1")
public class PasswordController {
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final BCryptPasswordEncoder ENCODER = new BCryptPasswordEncoder();
    private final JdbcClient db;

    public PasswordController(JdbcClient db) {
        this.db = db;
    }

    public record ChangeForm(String currentPassword, String newPassword) {}

    @PostMapping("/auth/password")
    @Transactional
    public Map<String, Object> change(@RequestBody ChangeForm f, HttpServletRequest req) {
        AuthController.User me = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        String hash = db.sql("select password_hash from app_user where id=?").param(me.id()).query(String.class).single();
        if (f.currentPassword() == null || !ENCODER.matches(f.currentPassword(), hash)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "The current password is not correct");
        }
        checkStrength(f.newPassword());
        if (ENCODER.matches(f.newPassword(), hash)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a password different from the current one");
        }
        setPassword(db, me.id(), f.newPassword(), false);
        // Sign out other devices; keep this session.
        String token = req.getHeader("Authorization").substring(7);
        db.sql("delete from auth_session where user_id=? and token<>?").params(me.id(), token).update();
        event(db, me.tenantId(), "PASSWORD_CHANGED", me.email(), null, me.email());
        return Map.of("ok", true);
    }

    @PostMapping("/users/{id}/reset-password")
    @Transactional
    public Map<String, Object> reset(@PathVariable long id, HttpServletRequest req) {
        AuthController.User me = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        if (!me.isAdmin()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only an administrator can reset passwords");
        String email = db.sql("select email from app_user where id=? and tenant_id=?").params(id, Tenant.id())
                .query(String.class).optional().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        String temp = tempPassword();
        setPassword(db, id, temp, true);
        // A lost phone is a common reason: the reset also switches off two-step login, which they can set up again.
        db.sql("update app_user set mfa_enabled=false, mfa_secret=null, mfa_backup=null where id=?").param(id).update();
        db.sql("delete from auth_session where user_id=?").param(id).update();
        event(db, Tenant.id(), "PASSWORD_RESET", email, "Reset by an administrator (two-step login switched off)", me.email());
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("email", email);
        out.put("tempPassword", temp);
        return out;
    }

    @GetMapping("/security-events")
    public Object events(HttpServletRequest req) {
        AuthController.User me = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        if (!me.isAdmin()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "forbidden");
        return db.sql("select event, user_email, detail, by_user, created_at from security_event where tenant_id=? order by id desc limit 100")
                .param(Tenant.id()).query().listOfRows();
    }

    public static void checkStrength(String pw) {
        if (pw == null || pw.length() < 8) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "The password must be at least 8 characters");
        if (!pw.matches(".*[A-Za-z].*") || !pw.matches(".*[0-9].*")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Use letters and numbers in the password");
        }
    }

    public static void setPassword(JdbcClient db, long userId, String password, boolean mustChange) {
        db.sql("update app_user set password_hash=?, must_change_password=?, password_changed_at=CURRENT_TIMESTAMP where id=?")
                .params(ENCODER.encode(password), mustChange, userId).update();
    }

    public static void event(JdbcClient db, String tenantId, String event, String userEmail, String detail, String by) {
        db.sql("insert into security_event (tenant_id, event, user_email, detail, by_user) values (?,?,?,?,?)")
                .params(tenantId, event, userEmail, detail, by).update();
    }

    public static String tempPassword() {
        String letters = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz", digits = "23456789", all = letters + digits;
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 10; i++) sb.append(all.charAt(RANDOM.nextInt(all.length())));
        sb.setCharAt(RANDOM.nextInt(5), letters.charAt(RANDOM.nextInt(letters.length())));
        sb.setCharAt(5 + RANDOM.nextInt(5), digits.charAt(RANDOM.nextInt(digits.length())));
        return sb.toString();
    }
}
