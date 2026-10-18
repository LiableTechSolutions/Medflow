package com.medflow.license;

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * License checks for installed copies (medflow.mode=client). In the cloud edition every check passes.
 *
 * The license key is signed by the vendor; this copy only holds the public key, so a key can't be forged or edited
 * (changing modules, seats or dates breaks the signature). Each key is bound to one installation ID. The clock guard
 * remembers the latest time this installation has seen (with a machine-bound HMAC), so turning the PC clock back
 * does not extend a license. Without a valid license the data stays readable and exportable; changes are blocked.
 */
@Service
public class LicenseService {
    public enum Status { CLOUD, VALID, EXPIRING, GRACE, EXPIRED, MISSING, INVALID, CLOCK_TAMPERED }

    public record State(String mode, Status status, boolean writeAllowed, String message, String installationId, String lid,
                        String customer, String edition, List<String> modules, int seats, int seatsUsed, String type,
                        LocalDate issuedOn, LocalDate validUntil, LocalDate graceUntil, Long daysLeft) {}

    /** Keys valid for any installation ("*") are only accepted for short trials. */
    static final int MAX_UNBOUND_DAYS = 31;
    static final int EXPIRING_DAYS = 15;
    private static final long CLOCK_TOLERANCE_MS = 60 * 60 * 1000L;

    private final JdbcClient db;
    private final Installation installation;
    private final boolean client;
    private final java.security.PublicKey publicKey;
    private volatile State cached;
    private volatile long cachedAt;
    /** The PC clock; tests replace it to simulate dates. */
    private java.time.Clock clock = java.time.Clock.systemDefaultZone();

    @org.springframework.beans.factory.annotation.Autowired
    public LicenseService(JdbcClient db, Installation installation, @Value("${medflow.mode:cloud}") String mode) throws Exception {
        this(db, installation, "client".equalsIgnoreCase(mode), bundledKey());
    }

    /** Tests pass their own key pair. */
    LicenseService(JdbcClient db, Installation installation, boolean client, java.security.PublicKey publicKey) {
        this.db = db;
        this.installation = installation;
        this.client = client;
        this.publicKey = publicKey;
    }

    private static java.security.PublicKey bundledKey() throws java.io.IOException {
        try (var in = new ClassPathResource("license/public-key.pem").getInputStream()) {
            return LicenseToken.publicKey(new String(in.readAllBytes(), StandardCharsets.US_ASCII));
        }
    }

    void setClock(java.time.Clock c) {
        this.clock = c;
        this.cached = null;
    }

    /** Forget the cached state (after users or the license change). */
    public void invalidate() {
        cached = null;
    }

    java.security.PublicKey publicKey() {
        return publicKey;
    }

    java.time.Clock clock() {
        return clock;
    }

    public boolean isClient() {
        return client;
    }

    public State state() {
        State s = cached;
        if (s != null && System.currentTimeMillis() - cachedAt < 30_000) return s;
        s = compute();
        cached = s;
        cachedAt = System.currentTimeMillis();
        return s;
    }

    public boolean writeAllowed() {
        return state().writeAllowed();
    }

    /** True when the license includes the module (SET is always included). */
    public boolean moduleAllowed(String code) {
        if (!client || "SET".equals(code)) return true;
        State s = state();
        return s.modules() != null && s.modules().contains(code);
    }

    /** Called before a login is added: the license limits the number of users. */
    public void checkSeatAvailable() {
        if (!client) return;
        State s = state();
        int used = db.sql("select count(*) from app_user where tenant_id='default'").query(Integer.class).single();
        cached = null;
        if (s.seats() > 0 && used >= s.seats()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Your license allows " + s.seats()
                    + " users and all are in use. Ask MedFlow for more users or remove a user first.");
        }
    }

    @Transactional
    public State apply(String token) {
        if (!client) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "License keys are only used by installed copies");
        LicenseToken t;
        try {
            t = LicenseToken.verify(token, publicKey);
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
        }
        String problem = bindingProblem(t);
        if (problem != null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, problem);
        LocalDate today = LocalDate.now(clock);
        if (today.isAfter(t.validUntil().plusDays(t.graceDays()))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "This license key expired on " + t.validUntil() + ". Ask MedFlow for a new key.");
        }
        if (t.issuedOn().isAfter(today.plusDays(1))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "This PC's date looks wrong (the key was issued on " + t.issuedOn() + "). Correct the date and try again.");
        }
        LicenseToken current = currentToken();
        if (current != null && !current.lid().equals(t.lid()) && t.issuedOn().isBefore(current.issuedOn())
                && compute().writeAllowed()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "A newer license key is already in use.");
        }
        put("token", token.replaceAll("\\s+", ""));
        put("clock", signClock(clock.millis()));
        syncModules(t);
        cached = null;
        return state();
    }

    /** Licensed modules follow the key; newly licensed modules are switched on, removed ones off. */
    void syncModules(LicenseToken t) {
        List<String> on = new ArrayList<>(t.modules());
        on.add("SET");
        db.sql("select code, licensed from module_registry where tenant_id='default'").query((rs, i) -> {
            String code = rs.getString(1);
            boolean was = rs.getBoolean(2), now = on.contains(code);
            if (was != now) {
                db.sql("update module_registry set licensed=?, enabled=? where tenant_id='default' and code=?").params(now, now, code).update();
            }
            return null;
        }).list();
        db.sql("update tenant set edition=? where id='default'").param(t.edition()).update();
    }

    /** At start-up, re-applies the key's module list (in case the database was edited by hand). */
    public void resync() {
        if (!client) return;
        LicenseToken t = currentToken();
        if (t != null && bindingProblem(t) == null) syncModules(t);
    }

    private State compute() {
        if (!client) {
            return new State("cloud", Status.CLOUD, true, null, null, null, null, null, null, 0, 0, null, null, null, null, null);
        }
        String id = installation.id();
        int used = db.sql("select count(*) from app_user where tenant_id='default'").query(Integer.class).single();
        String raw = get("token");
        if (raw == null) return empty(id, used, Status.MISSING, "Enter your MedFlow license key to start using this installation.");
        LicenseToken t;
        try {
            t = LicenseToken.verify(raw, publicKey);
        } catch (IllegalArgumentException e) {
            return empty(id, used, Status.INVALID, "The saved license key is not valid. Enter a new key from MedFlow.");
        }
        String problem = bindingProblem(t);
        if (problem != null) return of(t, id, used, Status.INVALID, problem, null);

        long now = clock.millis();
        Long lastSeen = readClock();
        LocalDate today = LocalDate.now(clock);
        if (lastSeen == null || now + CLOCK_TOLERANCE_MS < lastSeen || today.isBefore(t.issuedOn().minusDays(1))) {
            return of(t, id, used, Status.CLOCK_TAMPERED, "This PC's date and time were changed. Set the correct date and time, "
                    + "or enter a fresh license key from MedFlow.", null);
        }
        if (now > lastSeen) put("clock", signClock(now));

        long daysLeft = ChronoUnit.DAYS.between(today, t.validUntil());
        LocalDate graceUntil = t.validUntil().plusDays(t.graceDays());
        if (daysLeft >= 0) {
            boolean expiring = daysLeft <= EXPIRING_DAYS;
            return of(t, id, used, expiring ? Status.EXPIRING : Status.VALID,
                    expiring ? "Your license ends on " + t.validUntil() + " (" + daysLeft + " days left). Ask MedFlow for a renewal key." : null,
                    daysLeft);
        }
        if (!today.isAfter(graceUntil)) {
            return of(t, id, used, Status.GRACE, "Your license ended on " + t.validUntil() + ". You can keep working until "
                    + graceUntil + "; after that changes are blocked until a renewal key is entered.", daysLeft);
        }
        return of(t, id, used, Status.EXPIRED, "Your license ended on " + t.validUntil()
                + ". Your data is safe and can be viewed and exported. Enter a renewal key to continue working.", daysLeft);
    }

    private String bindingProblem(LicenseToken t) {
        if ("*".equals(t.installationId())) {
            if (ChronoUnit.DAYS.between(t.issuedOn(), t.validUntil()) > MAX_UNBOUND_DAYS) {
                return "This key is not tied to an installation and can't be used. Ask MedFlow for a key for installation " + installation.id() + ".";
            }
            return null;
        }
        if (!installation.id().equalsIgnoreCase(t.installationId())) {
            return "This license key was issued for another installation (" + t.installationId() + "). This installation is "
                    + installation.id() + ".";
        }
        return null;
    }

    private State of(LicenseToken t, String id, int used, Status st, String msg, Long daysLeft) {
        boolean write = st == Status.VALID || st == Status.EXPIRING || st == Status.GRACE;
        return new State("client", st, write, msg, id, t.lid(), t.customer(), t.edition(), t.modules(), t.seats(), used, t.type(),
                t.issuedOn(), t.validUntil(), t.validUntil().plusDays(t.graceDays()), daysLeft);
    }

    private State empty(String id, int used, Status st, String msg) {
        return new State("client", st, false, msg, id, null, null, null, List.of(), 0, used, null, null, null, null, null);
    }

    private LicenseToken currentToken() {
        String raw = get("token");
        if (raw == null) return null;
        try {
            return LicenseToken.verify(raw, publicKey);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private String signClock(long millis) {
        return millis + ":" + hmac(Long.toString(millis));
    }

    private Long readClock() {
        String v = get("clock");
        if (v == null || !v.contains(":")) return null;
        String[] p = v.split(":", 2);
        if (!java.security.MessageDigest.isEqual(hmac(p[0]).getBytes(StandardCharsets.US_ASCII), p[1].getBytes(StandardCharsets.US_ASCII))) return null;
        try {
            return Long.parseLong(p[0]);
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private String hmac(String s) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(installation.localKey(), "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal(s.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private String get(String k) {
        return db.sql("select v from license_store where k=?").param(k).query(String.class).optional().orElse(null);
    }

    private void put(String k, String v) {
        if (db.sql("update license_store set v=?, updated_at=CURRENT_TIMESTAMP where k=?").params(v, k).update() == 0) {
            db.sql("insert into license_store (k, v) values (?,?)").params(k, v).update();
        }
    }

    /** Public view of the state (what the license popup and Settings → License show). */
    public Map<String, Object> view() {
        State s = state();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("mode", s.mode());
        m.put("status", s.status());
        m.put("writeAllowed", s.writeAllowed());
        m.put("message", s.message());
        m.put("installationId", s.installationId());
        m.put("lid", s.lid());
        m.put("customer", s.customer());
        m.put("edition", s.edition());
        m.put("modules", s.modules());
        m.put("seats", s.seats());
        m.put("seatsUsed", s.seatsUsed());
        m.put("type", s.type());
        m.put("issuedOn", s.issuedOn());
        m.put("validUntil", s.validUntil());
        m.put("graceUntil", s.graceUntil());
        m.put("daysLeft", s.daysLeft());
        return m;
    }
}
