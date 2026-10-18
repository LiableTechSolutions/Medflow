package com.medflow.vendor;

import com.medflow.license.LicenseToken;
import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.PrivateKey;
import java.security.SecureRandom;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Vendor Control Center → Licenses: issues signed license keys for installed (offline) copies. The private signing key
 * is read from a file outside the code (medflow.license.private-key); it never ships with the installed app.
 */
@RestController
@RequestMapping("/api/v1/platform/licenses")
public class LicenseIssuer {
    private static final SecureRandom RANDOM = new SecureRandom();
    private final JdbcClient db;
    private final Path keyFile;

    public LicenseIssuer(JdbcClient db, @Value("${medflow.license.private-key:../vendor-keys/license-private.pem}") String keyFile) {
        this.db = db;
        this.keyFile = Path.of(keyFile);
    }

    public record IssueForm(String customer, String tenantId, String edition, List<String> modules, Integer seats,
                            String installationId, String type, LocalDate validUntil, Integer graceDays, String note) {}

    public record Issued(Long id, String lid, String customer, String tenantId, String edition, String modules, int seats,
                         String installationId, String licenseType, LocalDate issuedOn, LocalDate validUntil, int graceDays,
                         String token, String note, String issuedBy, LocalDateTime createdAt) {}

    @GetMapping
    public Map<String, Object> list() {
        List<Issued> rows = db.sql("select * from license_issued order by id desc").query(Issued.class).list();
        return Map.of("licenses", rows, "signingKeyReady", Files.exists(keyFile), "editions", TenantProvisioner.EDITION_MODULES);
    }

    @PostMapping
    public Issued issue(@RequestBody IssueForm f, HttpServletRequest req) {
        if (f.customer() == null || f.customer().isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter the customer name");
        String edition = f.edition() == null ? "CLINIC" : f.edition();
        if (!TenantProvisioner.EDITION_MODULES.containsKey(edition)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown edition");
        List<String> modules = f.modules() == null || f.modules().isEmpty() ? TenantProvisioner.EDITION_MODULES.get(edition) : f.modules();
        String type = f.type() == null ? "SUBSCRIPTION" : f.type();
        if (!List.of("TRIAL", "SUBSCRIPTION", "PERPETUAL").contains(type)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown license type");
        LocalDate today = LocalDate.now();
        LocalDate until = f.validUntil() != null ? f.validUntil() : "TRIAL".equals(type) ? today.plusDays(14) : today.plusYears(1);
        if (!until.isAfter(today)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Valid until must be in the future");
        String inst = f.installationId() == null || f.installationId().isBlank() ? "*" : f.installationId().trim().toUpperCase();
        if ("*".equals(inst) && until.isAfter(today.plusDays(31))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "A key without an installation ID can be valid for at most 31 days. Ask the customer for the installation ID shown in their app.");
        }
        if (!"*".equals(inst) && !inst.matches("[A-Z2-9]{4}(-[A-Z2-9]{4}){3}")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Installation ID looks wrong (expected e.g. K7QM-2XPA-9TRW-4HCN)");
        }
        int seats = f.seats() == null || f.seats() < 1 ? 5 : f.seats();
        int grace = f.graceDays() == null || f.graceDays() < 0 ? 7 : Math.min(f.graceDays(), 60);
        String lid = "L-" + today.getYear() + "-" + randomCode();

        LicenseToken t = new LicenseToken(lid, f.customer().trim(), edition, new ArrayList<>(modules), seats, inst, today, until, grace, type);
        String token = LicenseToken.sign(t, privateKey());
        AuthController.User by = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        db.sql("""
                insert into license_issued (lid, customer, tenant_id, edition, modules, seats, installation_id, license_type, issued_on,
                  valid_until, grace_days, token, note, issued_by) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""")
                .params(lid, t.customer(), f.tenantId(), edition, String.join(",", modules), seats, inst, type, today, until, grace,
                        token, f.note(), by == null ? null : by.email()).update();
        return db.sql("select * from license_issued where lid=?").param(lid).query(Issued.class).single();
    }

    public record RecoveryForm(String installationId, String requestCode, String note) {}

    /** Administrator recovery key for an installed copy (the hospital reads both codes off its login page). */
    @PostMapping("/recovery")
    public Map<String, Object> recovery(@RequestBody RecoveryForm f, HttpServletRequest req) {
        String inst = f.installationId() == null ? "" : f.installationId().trim().toUpperCase();
        String code = f.requestCode() == null ? "" : f.requestCode().trim().toUpperCase();
        if (!inst.matches("[A-Z2-9]{4}(-[A-Z2-9]{4}){3}")) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Installation ID looks wrong (expected e.g. K7QM-2XPA-9TRW-4HCN)");
        if (!code.matches("[A-Z2-9]{4}-[A-Z2-9]{4}")) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Request code looks wrong (expected e.g. R7K2-9QXM)");
        String customer = db.sql("select customer from license_issued where installation_id=? order by id desc limit 1").param(inst)
                .query(String.class).optional().orElse(null);
        java.time.Instant now = java.time.Instant.now();
        String rid = "R-" + randomCode();
        String key = com.medflow.license.RecoveryToken.sign(new com.medflow.license.RecoveryToken(com.medflow.license.RecoveryToken.PURPOSE,
                rid, inst, code, now, now.plus(java.time.Duration.ofHours(24))), privateKey());
        AuthController.User by = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        db.sql("insert into license_recovery (installation_id, request_code, customer, note, issued_by) values (?,?,?,?,?)")
                .params(inst, code, customer, f.note(), by == null ? null : by.email()).update();
        return Map.of("key", key, "rid", rid, "customer", customer == null ? "" : customer, "validHours", 24);
    }

    private PrivateKey privateKey() {
        try {
            return LicenseToken.privateKey(Files.readString(keyFile));
        } catch (java.io.IOException e) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "The license signing key is not set up on this server (" + keyFile.toAbsolutePath().normalize() + ")");
        }
    }

    private static String randomCode() {
        String chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 6; i++) sb.append(chars.charAt(RANDOM.nextInt(chars.length())));
        return sb.toString();
    }
}
