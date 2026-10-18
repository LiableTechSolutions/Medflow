package com.medflow.license;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import org.h2.jdbcx.JdbcDataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.server.ResponseStatusException;

/** License states over time, with a simulated PC clock (no Spring context, in-memory database). */
class LicenseServiceTest {
    private static final ZoneId Z = ZoneId.of("Asia/Kolkata");
    private JdbcClient db;
    private Installation inst;
    private KeyPair keys;
    private LicenseService svc;

    @BeforeEach
    void setUp() throws Exception {
        JdbcDataSource ds = new JdbcDataSource();
        ds.setURL("jdbc:h2:mem:lic" + System.nanoTime() + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1");
        db = JdbcClient.create(ds);
        db.sql("create table license_store (k varchar(40) primary key, v varchar(4000) not null, updated_at timestamp default current_timestamp)").update();
        db.sql("create table app_user (id int, tenant_id varchar(64))").update();
        db.sql("create table tenant (id varchar(64), edition varchar(20))").update();
        db.sql("create table module_registry (tenant_id varchar(64), code varchar(8), licensed boolean, enabled boolean)").update();
        db.sql("insert into tenant values ('default', 'HOSPITAL')").update();
        for (String m : List.of("PAT", "OPD", "IPD", "SET")) db.sql("insert into module_registry values ('default', ?, true, true)").param(m).update();
        Path dir = Files.createTempDirectory("medflow-lic");
        inst = new Installation(dir.toString());
        keys = KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
        svc = new LicenseService(db, inst, true, keys.getPublic());
    }

    private void at(String date) {
        svc.setClock(Clock.fixed(LocalDate.parse(date).atTime(10, 0).atZone(Z).toInstant(), Z));
    }

    private String key(String installationId, String issued, String until, int grace) {
        return LicenseToken.sign(new LicenseToken("L-T-" + issued, "Test", "CLINIC", List.of("PAT", "OPD"), 2, installationId,
                LocalDate.parse(issued), LocalDate.parse(until), grace, "SUBSCRIPTION"), keys.getPrivate());
    }

    @Test
    void statusesOverTime() {
        at("2026-01-01");
        assertEquals(LicenseService.Status.MISSING, svc.state().status());
        svc.apply(key(inst.id(), "2026-01-01", "2026-06-30", 7));
        assertEquals(LicenseService.Status.VALID, svc.state().status());
        at("2026-06-20");
        assertEquals(LicenseService.Status.EXPIRING, svc.state().status());
        assertTrue(svc.writeAllowed());
        at("2026-07-03");
        assertEquals(LicenseService.Status.GRACE, svc.state().status());
        assertTrue(svc.writeAllowed());
        at("2026-07-08");
        assertEquals(LicenseService.Status.EXPIRED, svc.state().status());
        assertFalse(svc.writeAllowed());
        // Renewal key extends it.
        svc.apply(key(inst.id(), "2026-07-08", "2027-07-07", 7));
        assertEquals(LicenseService.Status.VALID, svc.state().status());
    }

    @Test
    void turningTheClockBackDoesNotHelp() {
        at("2026-01-01");
        svc.apply(key(inst.id(), "2026-01-01", "2026-03-31", 0));
        at("2026-05-01");
        assertEquals(LicenseService.Status.EXPIRED, svc.state().status());
        at("2026-02-01"); // someone sets the PC date back into the license period
        assertEquals(LicenseService.Status.CLOCK_TAMPERED, svc.state().status());
        assertFalse(svc.writeAllowed());
    }

    @Test
    void editedClockRecordIsDetected() {
        at("2026-01-01");
        svc.apply(key(inst.id(), "2026-01-01", "2026-12-31", 7));
        db.sql("update license_store set v='1:abc' where k='clock'").update();
        at("2026-01-02");
        assertEquals(LicenseService.Status.CLOCK_TAMPERED, svc.state().status());
    }

    @Test
    void keysAreBoundAndUnforgeable() {
        at("2026-01-01");
        assertThrows(ResponseStatusException.class, () -> svc.apply(key("AAAA-BBBB-CCCC-DDDD", "2026-01-01", "2026-12-31", 7)));
        assertThrows(ResponseStatusException.class, () -> svc.apply(key("*", "2026-01-01", "2026-12-31", 7)), "unbound keys are trial-only");
        svc.apply(key("*", "2026-01-01", "2026-01-20", 0));
        assertEquals(LicenseService.Status.VALID, svc.state().status());

        KeyPair other = assertDoesNotThrow(() -> KeyPairGenerator.getInstance("Ed25519").generateKeyPair());
        String foreign = LicenseToken.sign(new LicenseToken("L-X", "X", "HOSPITAL", List.of("IPD"), 99, inst.id(),
                LocalDate.parse("2026-01-01"), LocalDate.parse("2030-01-01"), 7, "PERPETUAL"), other.getPrivate());
        assertThrows(ResponseStatusException.class, () -> svc.apply(foreign), "key not signed by the vendor");
    }

    @Test
    void modulesFollowTheKey() {
        at("2026-01-01");
        svc.apply(key(inst.id(), "2026-01-01", "2026-12-31", 7));
        assertTrue(svc.moduleAllowed("OPD"));
        assertFalse(svc.moduleAllowed("IPD"));
        assertTrue(svc.moduleAllowed("SET"));
        assertFalse(db.sql("select licensed from module_registry where code='IPD'").query(Boolean.class).single());
        assertEquals("CLINIC", db.sql("select edition from tenant").query(String.class).single());
    }

    @Test
    void seatsAreEnforced() {
        at("2026-01-01");
        svc.apply(key(inst.id(), "2026-01-01", "2026-12-31", 7));
        db.sql("insert into app_user values (1, 'default'), (2, 'default')").update();
        assertThrows(ResponseStatusException.class, svc::checkSeatAvailable);
    }

    @Test
    void cloudEditionNeverAsks() {
        LicenseService cloud = new LicenseService(db, inst, false, keys.getPublic());
        assertTrue(cloud.writeAllowed());
        assertTrue(cloud.moduleAllowed("IPD"));
        assertEquals(LicenseService.Status.CLOUD, cloud.state().status());
    }
}
