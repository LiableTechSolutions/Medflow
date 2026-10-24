package com.medflow.platform;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Component;

/**
 * Creates demo users (and the vendor super admin) so a fresh install can sign in. Never runs in an installed copy.
 * On a public server (medflow.production=true) only the super admin is created, and only with a strong password
 * from MEDFLOW_DEMO_PASSWORD — the server refuses to start with the well-known development password.
 */
@Component
@ConditionalOnProperty(name = "medflow.mode", havingValue = "cloud", matchIfMissing = true)
public class DemoUserSeeder implements ApplicationRunner {
    static final String DEV_PASSWORD = "medflow123";
    private final JdbcClient db;
    private final String password;
    private final boolean production;

    public DemoUserSeeder(JdbcClient db, @Value("${medflow.demo-password}") String password,
                          @Value("${medflow.production:false}") boolean production) {
        this.db = db;
        this.password = password;
        this.production = production;
    }

    @Override
    public void run(ApplicationArguments args) {
        if (production && (DEV_PASSWORD.equals(password) || password.length() < 12)) {
            throw new IllegalStateException("Production: set MEDFLOW_DEMO_PASSWORD (in deploy/.env) to a strong password of 12+ characters "
                    + "for the first super admin login. The development password is not allowed on a public server.");
        }
        String[][] users = production ? new String[][]{{Tenant.PLATFORM, "superadmin@medflow.local", "Platform Owner", "SUPER_ADMIN"}} : new String[][]{
                {Tenant.DEFAULT, "admin@medflow.local", "Clinic Admin", "ADMIN"},
                {Tenant.DEFAULT, "doctor@medflow.local", "Dr. Meera Iyer", "DOCTOR"},
                {Tenant.DEFAULT, "desk@medflow.local", "Front Desk", "RECEPTION"},
                {Tenant.DEFAULT, "pharmacy@medflow.local", "Ravi (Pharmacist)", "PHARMACIST"},
                {Tenant.DEFAULT, "lab@medflow.local", "Neha (Lab Technician)", "LAB_TECH"},
                {Tenant.PLATFORM, "superadmin@medflow.local", "Platform Owner", "SUPER_ADMIN"},
        };
        String hash = null;
        for (String[] u : users) {
            long exists = db.sql("select count(*) from app_user where lower(email) = ?").param(u[1]).query(Long.class).single();
            if (exists > 0) continue;
            if (hash == null) hash = new BCryptPasswordEncoder().encode(password);
            db.sql("insert into app_user (tenant_id, email, full_name, role, password_hash) values (?,?,?,?,?)")
                    .params(u[0], u[1], u[2], u[3], hash).update();
        }
        // The demo doctor login works as Dr. Meera Iyer (own OPD list, signs her prescriptions).
        db.sql("""
                update app_user set doctor_id = (select min(d.id) from doctor d where d.tenant_id = app_user.tenant_id and d.full_name = app_user.full_name)
                where lower(email) = 'doctor@medflow.local' and doctor_id is null""").update();
    }
}
