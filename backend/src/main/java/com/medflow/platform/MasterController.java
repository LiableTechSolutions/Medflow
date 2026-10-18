package com.medflow.platform;

import java.math.BigDecimal;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;

/** Shared master data: branches, doctors, billable services. */
@RestController
@RequestMapping("/api/v1/masters")
public class MasterController {
    private final JdbcClient db;

    public MasterController(JdbcClient db) {
        this.db = db;
    }

    public record Branch(Long id, String name, String city) {}

    public record Doctor(Long id, String fullName, String specialty, String qualification, BigDecimal fee,
                         String color, String bio, boolean active) {}

    public record Service(Long id, String code, String name, String category, BigDecimal price, BigDecimal taxPct) {}

    @GetMapping("/branches")
    public List<Branch> branches() {
        return db.sql("select id, name, city from branch where tenant_id=? order by id")
                .param(Tenant.id()).query(Branch.class).list();
    }

    @GetMapping("/doctors")
    public List<Doctor> doctors() {
        return db.sql("select id, full_name, specialty, qualification, fee, color, bio, active from doctor "
                        + "where tenant_id=? order by id")
                .param(Tenant.id()).query(Doctor.class).list();
    }

    @PostMapping("/doctors")
    public List<Doctor> saveDoctor(@RequestBody Doctor d) {
        if (d.id() == null) {
            db.sql("insert into doctor (tenant_id, full_name, specialty, qualification, fee, color, bio, active) "
                            + "values (?,?,?,?,?,?,?,?)")
                    .params(Tenant.id(), d.fullName(), d.specialty(), d.qualification(),
                            d.fee() == null ? BigDecimal.ZERO : d.fee(), d.color() == null ? "#0f766e" : d.color(),
                            d.bio(), true).update();
        } else {
            db.sql("update doctor set full_name=?, specialty=?, qualification=?, fee=?, color=?, bio=?, active=? "
                            + "where tenant_id=? and id=?")
                    .params(d.fullName(), d.specialty(), d.qualification(), d.fee(), d.color(), d.bio(), d.active(),
                            Tenant.id(), d.id()).update();
        }
        return doctors();
    }

    @GetMapping("/services")
    public List<Service> services() {
        return db.sql("select id, code, name, category, price, tax_pct from service where tenant_id=? order by category, name")
                .param(Tenant.id()).query(Service.class).list();
    }

    @PostMapping("/services")
    public List<Service> saveService(@RequestBody Service s) {
        if (s.id() == null) {
            db.sql("insert into service (tenant_id, code, name, category, price, tax_pct) values (?,?,?,?,?,?)")
                    .params(Tenant.id(), s.code(), s.name(), s.category(), s.price(),
                            s.taxPct() == null ? BigDecimal.ZERO : s.taxPct()).update();
        } else {
            db.sql("update service set code=?, name=?, category=?, price=?, tax_pct=? where tenant_id=? and id=?")
                    .params(s.code(), s.name(), s.category(), s.price(), s.taxPct(), Tenant.id(), s.id()).update();
        }
        return services();
    }
}
