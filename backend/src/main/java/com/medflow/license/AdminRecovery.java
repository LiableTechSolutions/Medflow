package com.medflow.license;

import com.medflow.platform.PasswordController;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * "Forgot password" for the administrator of an installed copy, without internet and without any vendor login inside
 * the app: the login page shows a one-time request code; the hospital sends it with the installation ID to MedFlow; the
 * vendor signs a recovery key for exactly that code; pasting it lets them set a new administrator password. The code
 * is used up on success, so a key works once.
 */
@RestController
@RequestMapping("/api/v1/public/recovery")
public class AdminRecovery {
    private static final String ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private static final long REQUEST_DAYS = 7;
    private static final SecureRandom RANDOM = new SecureRandom();
    private final JdbcClient db;
    private final LicenseService license;
    private final Installation installation;

    public AdminRecovery(JdbcClient db, LicenseService license, Installation installation) {
        this.db = db;
        this.license = license;
        this.installation = installation;
    }

    public record Admin(long id, String name, String email) {}

    public record ApplyForm(String key, Long userId, String newPassword) {}

    /** Shows (or creates) the open request code. Calling it again shows the same code until it is used or a week passes. */
    @PostMapping("/request")
    @Transactional
    public Map<String, Object> request() {
        requireClient();
        String code = openRequest();
        if (code == null) {
            code = randomCode(4) + "-" + randomCode(4);
            put(code + "|" + license.clock().millis());
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("installationId", installation.id());
        out.put("requestCode", code);
        out.put("admins", admins());
        return out;
    }

    @PostMapping("/apply")
    @Transactional
    public Map<String, Object> apply(@RequestBody ApplyForm f) {
        requireClient();
        RecoveryToken t;
        try {
            t = RecoveryToken.verify(f.key(), license.publicKey());
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
        }
        if (!installation.id().equalsIgnoreCase(t.installationId())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "This recovery key is for another installation (" + t.installationId() + ").");
        }
        String open = openRequest();
        if (open == null || !open.equalsIgnoreCase(t.requestCode())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "This recovery key was made for a different or already used request code. Ask MedFlow for a new key for code "
                    + (open == null ? "(open Forgot password again)" : open) + ".");
        }
        if (Instant.now(license.clock()).isAfter(t.validUntil())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "This recovery key has expired (keys work for 24 hours). Ask MedFlow for a new one.");
        }
        Admin admin = admins().stream().filter(a -> f.userId() != null && a.id() == f.userId()).findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose the administrator account to reset"));
        PasswordController.checkStrength(f.newPassword());
        String email = db.sql("select email from app_user where id=?").param(admin.id()).query(String.class).single();
        PasswordController.setPassword(db, admin.id(), f.newPassword(), false);
        db.sql("delete from auth_session where user_id=?").param(admin.id()).update();
        db.sql("delete from license_store where k='recovery.request'").update();
        PasswordController.event(db, "default", "ADMIN_RECOVERY", email, "Recovery key " + t.rid() + " for request " + t.requestCode(), "MedFlow recovery key");
        return Map.of("ok", true, "email", email);
    }

    /** Administrators, with the email partly hidden (this page is reachable without signing in). */
    private List<Admin> admins() {
        return db.sql("""
                        select u.id, u.full_name, u.email from app_user u where u.tenant_id='default'
                          and (u.role='ADMIN' or exists (select 1 from user_role r where r.user_id=u.id and r.role='ADMIN'))
                        order by u.id""")
                .query((rs, i) -> new Admin(rs.getLong(1), rs.getString(2), mask(rs.getString(3)))).list();
    }

    static String mask(String email) {
        int at = email.indexOf('@');
        if (at <= 0) return "***";
        String name = email.substring(0, at);
        return name.charAt(0) + "***" + (name.length() > 3 ? name.charAt(name.length() - 1) : "") + email.substring(at);
    }

    private String openRequest() {
        String v = db.sql("select v from license_store where k='recovery.request'").query(String.class).optional().orElse(null);
        if (v == null || !v.contains("|")) return null;
        String[] p = v.split("\\|");
        long created = Long.parseLong(p[1]);
        if (license.clock().millis() - created > ChronoUnit.DAYS.getDuration().toMillis() * REQUEST_DAYS) return null;
        return p[0];
    }

    private void put(String v) {
        if (db.sql("update license_store set v=?, updated_at=CURRENT_TIMESTAMP where k='recovery.request'").param(v).update() == 0) {
            db.sql("insert into license_store (k, v) values ('recovery.request', ?)").param(v).update();
        }
    }

    private void requireClient() {
        if (!license.isClient()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Ask another administrator, or MedFlow support, to reset your password.");
        }
    }

    private static String randomCode(int n) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < n; i++) sb.append(ALPHABET.charAt(RANDOM.nextInt(ALPHABET.length())));
        return sb.toString();
    }
}
