package com.medflow.opd;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.medflow.platform.Tenant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/encounters")
public class EncounterController {
    private final JdbcClient db;
    private final ObjectMapper json;

    public EncounterController(JdbcClient db, ObjectMapper json) {
        this.db = db;
        this.json = json;
    }

    public record RxItem(Long id, String drug, String dose, String frequency, String duration, String instructions) {}

    public record Encounter(Long id, Long patientId, String patientName, String uhid, Long doctorId, String doctorName,
                            Long appointmentId, LocalDateTime visitAt, String complaints, Map<String, String> vitals,
                            String diagnosis, String notes, String advice, LocalDate followUp, String status,
                            List<RxItem> prescription) {}

    public record SaveEncounter(Long patientId, Long doctorId, Long appointmentId, String complaints,
                                Map<String, String> vitals, String diagnosis, String notes, String advice,
                                LocalDate followUp, List<RxItem> prescription) {}

    private static final String SELECT = """
            select e.id, e.patient_id, p.full_name, p.uhid, e.doctor_id, d.full_name, e.appointment_id, e.visit_at,
                   e.complaints, e.vitals, e.diagnosis, e.notes, e.advice, e.follow_up, e.status
            from encounter e join patient p on p.id = e.patient_id join doctor d on d.id = e.doctor_id
            """;

    @SuppressWarnings("unchecked")
    private List<Encounter> query(String where, Object... params) {
        return db.sql(SELECT + where).params(params).query((rs, i) -> {
            Map<String, String> vitals = Map.of();
            String v = rs.getString(10);
            if (v != null && !v.isBlank()) {
                try {
                    vitals = json.readValue(v, Map.class);
                } catch (JsonProcessingException ignored) {
                    // leave empty on malformed legacy data
                }
            }
            long id = rs.getLong(1);
            return new Encounter(id, rs.getLong(2), rs.getString(3), rs.getString(4), rs.getLong(5), rs.getString(6),
                    (Long) rs.getObject(7, Long.class), rs.getTimestamp(8).toLocalDateTime(), rs.getString(9), vitals,
                    rs.getString(11), rs.getString(12), rs.getString(13),
                    rs.getDate(14) == null ? null : rs.getDate(14).toLocalDate(), rs.getString(15), rx(id));
        }).list();
    }

    private List<RxItem> rx(long encounterId) {
        return db.sql("select id, drug, dose, frequency, duration, instructions from prescription_item "
                + "where encounter_id=? order by id").param(encounterId).query(RxItem.class).list();
    }

    @GetMapping
    public List<Encounter> list(@RequestParam(required = false) Long patientId) {
        if (patientId != null) {
            return query(" where e.tenant_id=? and e.patient_id=? order by e.visit_at desc", Tenant.id(), patientId);
        }
        return query(" where e.tenant_id=? order by e.visit_at desc limit 50", Tenant.id());
    }

    @GetMapping("/{id}")
    public Encounter get(@PathVariable long id) {
        return query(" where e.tenant_id=? and e.id=?", Tenant.id(), id).stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Encounter not found"));
    }

    /** Opens (or returns the existing) draft consultation for an appointment. */
    @PostMapping("/from-appointment/{appointmentId}")
    @Transactional
    public Encounter open(@PathVariable long appointmentId) {
        var existing = query(" where e.tenant_id=? and e.appointment_id=?", Tenant.id(), appointmentId);
        if (!existing.isEmpty()) return existing.get(0);
        Map<String, Object> a = db.sql("select patient_id, doctor_id, reason from appointment where tenant_id=? and id=?")
                .params(Tenant.id(), appointmentId).query().singleRow();
        if (a.get("patient_id") == null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Register this booking as a patient before starting the consultation");
        }
        db.sql("insert into encounter (tenant_id, patient_id, doctor_id, appointment_id, complaints) values (?,?,?,?,?)")
                .params(Tenant.id(), a.get("patient_id"), a.get("doctor_id"), appointmentId, a.get("reason")).update();
        db.sql("update appointment set status='IN_CONSULT' where id=? and status in ('BOOKED','CHECKED_IN')")
                .param(appointmentId).update();
        // Patient is now with the doctor, so their waiting token is served.
        db.sql("update queue_token set status='DONE', done_at=current_timestamp where tenant_id=? and patient_id=? "
                        + "and status in ('WAITING','CALLED') and cast(issued_at as date)=current_date")
                .params(Tenant.id(), a.get("patient_id")).update();
        long id = db.sql("select max(id) from encounter where tenant_id=?").param(Tenant.id()).query(Long.class).single();
        return get(id);
    }

    @PutMapping("/{id}")
    @Transactional
    public Encounter save(@PathVariable long id, @RequestBody SaveEncounter e) throws JsonProcessingException {
        Encounter cur = get(id);
        if ("SIGNED".equals(cur.status())) throw new ResponseStatusException(HttpStatus.CONFLICT, "Signed notes are locked");
        db.sql("update encounter set complaints=?, vitals=?, diagnosis=?, notes=?, advice=?, follow_up=? where id=?")
                .params(e.complaints(), json.writeValueAsString(e.vitals() == null ? Map.of() : e.vitals()),
                        e.diagnosis(), e.notes(), e.advice(), e.followUp(), id).update();
        db.sql("delete from prescription_item where encounter_id=?").param(id).update();
        if (e.prescription() != null) {
            for (RxItem r : e.prescription()) {
                if (r.drug() == null || r.drug().isBlank()) continue;
                db.sql("insert into prescription_item (encounter_id, drug, dose, frequency, duration, instructions) "
                                + "values (?,?,?,?,?,?)")
                        .params(id, r.drug(), r.dose(), r.frequency(), r.duration(), r.instructions()).update();
            }
        }
        return get(id);
    }

    @PostMapping("/{id}/sign")
    @Transactional
    public Encounter sign(@PathVariable long id) {
        Encounter e = get(id);
        db.sql("update encounter set status='SIGNED' where id=?").param(id).update();
        if (e.appointmentId() != null) {
            db.sql("update appointment set status='COMPLETED' where id=?").param(e.appointmentId()).update();
        }
        return get(id);
    }
}
