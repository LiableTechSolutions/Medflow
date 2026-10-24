package com.medflow.appointment;

import com.medflow.patient.PatientController;
import com.medflow.patient.Phones;
import com.medflow.platform.FieldRules;
import com.medflow.platform.Tenant;
import com.medflow.queue.QueueController;
import jakarta.servlet.http.HttpServletRequest;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Appointments. A booking only needs a name: it keeps its own contact details (guest_*) and is linked to a patient
 * record when the person is registered, normally at check-in. Cancelled bookings and no-shows never create patients.
 */
@RestController
@RequestMapping("/api/v1/appointments")
public class AppointmentController {
    static final Set<String> STATUSES = Set.of("BOOKED", "CHECKED_IN", "IN_CONSULT", "COMPLETED", "CANCELLED", "NO_SHOW");
    /** Statuses that mean the person is physically here and needs a patient record. */
    static final Set<String> NEEDS_PATIENT = Set.of("CHECKED_IN", "IN_CONSULT", "COMPLETED");
    private final JdbcClient db;
    private final QueueController queues;
    private final PatientController patients;
    private final FieldRules fields;

    /** Webhook events for the public API. */
    @org.springframework.beans.factory.annotation.Autowired
    private com.medflow.webhooks.WebhookService webhooks;

    public AppointmentController(JdbcClient db, QueueController queues, PatientController patients, FieldRules fields) {
        this.db = db;
        this.queues = queues;
        this.patients = patients;
        this.fields = fields;
    }

    /** patientName/phone come from the patient record when registered, otherwise from the booking. */
    public record Appointment(Long id, Long patientId, String patientName, String uhid, String phone, Long doctorId,
                              String doctorName, String doctorColor, LocalDate apptDate, String startTime,
                              int durationMin, String status, String source, String reason, boolean registered,
                              String guestGender, Integer guestAge, String guestEmail, Long familyMatches) {}

    /** Either patientId (a registered patient) or guestName (+ optional details) is required. */
    public record NewAppointment(Long patientId, Long doctorId, LocalDate apptDate, String startTime,
                                 Integer durationMin, String reason, String source,
                                 String guestName, String guestPhone, String guestGender, Integer guestAge, String guestEmail) {
        public NewAppointment(Long patientId, Long doctorId, LocalDate apptDate, String startTime, Integer durationMin, String reason, String source) {
            this(patientId, doctorId, apptDate, startTime, durationMin, reason, source, null, null, null, null, null);
        }
    }

    static final String SELECT = """
            select a.id, a.patient_id, coalesce(p.full_name, a.guest_name) as patient_name, p.uhid,
                   coalesce(p.phone, a.guest_phone) as phone, a.doctor_id,
                   d.full_name as doctor_name, d.color as doctor_color, a.appt_date, a.start_time, a.duration_min,
                   a.status, a.source, a.reason, (a.patient_id is not null) as registered,
                   a.guest_gender, a.guest_age, a.guest_email,
                   case when a.patient_id is null and a.guest_phone is not null
                        then (select count(*) from patient x where x.tenant_id = a.tenant_id and x.phone = a.guest_phone) end as family_matches
            from appointment a left join patient p on p.id = a.patient_id join doctor d on d.id = a.doctor_id
            """;

    @GetMapping
    public List<Appointment> list(@RequestParam(required = false) LocalDate date,
                                  @RequestParam(required = false) Long doctorId,
                                  @RequestParam(required = false) Long patientId) {
        StringBuilder sql = new StringBuilder(SELECT).append(" where a.tenant_id = :t");
        if (patientId == null) sql.append(" and a.appt_date = :d");
        if (doctorId != null) sql.append(" and a.doctor_id = :doc");
        if (patientId != null) sql.append(" and a.patient_id = :p");
        sql.append(" order by a.appt_date desc, a.start_time");
        var q = db.sql(sql.toString()).param("t", Tenant.id());
        if (patientId == null) q = q.param("d", date == null ? LocalDate.now() : date);
        if (doctorId != null) q = q.param("doc", doctorId);
        if (patientId != null) q = q.param("p", patientId);
        return q.query(Appointment.class).list();
    }

    @GetMapping("/{id}")
    public Appointment get(@PathVariable long id) {
        return db.sql(SELECT + " where a.tenant_id = ? and a.id = ?").params(Tenant.id(), id)
                .query(Appointment.class).optional()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Appointment not found"));
    }

    @PostMapping
    public Appointment create(@RequestBody NewAppointment a) {
        return create(a, "desk");
    }

    /** form = "desk" or "booking" (public website): decides which field rules apply to a guest booking. */
    public Appointment create(NewAppointment a, String form) {
        if (a.doctorId() == null || a.startTime() == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Doctor and time are required");
        }
        String name, phone, gender, email;
        Integer age;
        if (a.patientId() != null) {
            PatientController.Patient p = patients.get(a.patientId());
            name = p.fullName(); phone = p.phone(); gender = p.gender(); email = p.email(); age = null;
        } else {
            if (a.guestName() == null || a.guestName().isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Name is required");
            name = a.guestName().trim();
            phone = Phones.normalize(a.guestPhone());
            if (a.guestPhone() != null && !a.guestPhone().isBlank() && phone == null) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "That mobile number doesn't look right");
            }
            gender = blank(a.guestGender()); email = blank(a.guestEmail()); age = a.guestAge();
            Map<String, Object> v = new HashMap<>();
            v.put("phone", phone);
            v.put("gender", gender);
            v.put("age", age);
            v.put("email", email);
            v.put("reason", a.reason());
            fields.require(form, v);
        }
        LocalDate date = a.apptDate() == null ? LocalDate.now() : a.apptDate();
        long clash = db.sql("select count(*) from appointment where doctor_id=? and appt_date=? and start_time=? "
                        + "and status not in ('CANCELLED','NO_SHOW')")
                .params(a.doctorId(), date, a.startTime()).query(Long.class).single();
        if (clash > 0) throw new ResponseStatusException(HttpStatus.CONFLICT, "That slot is already booked");
        db.sql("""
                insert into appointment (tenant_id, patient_id, doctor_id, appt_date, start_time, duration_min, source, reason,
                  guest_name, guest_phone, guest_gender, guest_age, guest_email) values (?,?,?,?,?,?,?,?,?,?,?,?,?)""")
                .params(Tenant.id(), a.patientId(), a.doctorId(), date, a.startTime(),
                        a.durationMin() == null ? 15 : a.durationMin(), a.source() == null ? "DESK" : a.source(),
                        blank(a.reason()), name, phone, gender, age, email).update();
        long id = db.sql("select max(id) from appointment where tenant_id=?").param(Tenant.id())
                .query(Long.class).single();
        Appointment booked = get(id);
        webhooks.publish(Tenant.id(), "appointment.booked", com.medflow.webhooks.WebhookService.data("id", booked.id(), "name", booked.patientName(), "date", String.valueOf(booked.apptDate()),
                "time", String.valueOf(booked.startTime()), "doctor", booked.doctorName(), "source", String.valueOf(booked.source())));
        return booked;
    }

    /** Patients that may be this booking's person: everyone on the same mobile, plus same-name patients. */
    @GetMapping("/{id}/matches")
    public Map<String, Object> matches(@PathVariable long id) {
        Appointment a = get(id);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("appointment", a);
        out.put("samePhone", a.phone() == null ? List.of() : patients.byPhone(a.phone()));
        out.put("sameName", a.patientName() == null ? List.of() : patients.list(a.patientName()).stream()
                .filter(p -> a.phone() == null || !a.phone().equals(p.phone())).limit(5).toList());
        return out;
    }

    /**
     * Link the booking to a patient: {patientId} for an existing patient, or {patient: {...}} to register a new one
     * (optionally with familyOf/relation to join a family on the same number).
     */
    @PostMapping("/{id}/register")
    @Transactional
    public Appointment register(@PathVariable long id, @RequestBody Map<String, Object> body, HttpServletRequest req) {
        Appointment a = get(id);
        if (a.registered()) throw new ResponseStatusException(HttpStatus.CONFLICT, "This booking is already linked to a patient");
        Long patientId;
        if (body.get("patientId") != null) {
            patientId = patients.get(((Number) body.get("patientId")).longValue()).id();
        } else {
            @SuppressWarnings("unchecked") Map<String, Object> p = (Map<String, Object>) body.get("patient");
            if (p == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Pick a patient or enter the new patient's details");
            var save = new PatientController.SavePatient(
                    str(p, "fullName", a.patientName()), str(p, "gender", a.guestGender()),
                    p.get("dob") == null || p.get("dob").toString().isBlank() ? null : LocalDate.parse(p.get("dob").toString()),
                    p.get("age") == null || p.get("age").toString().isBlank() ? a.guestAge() : Integer.valueOf(p.get("age").toString()),
                    str(p, "phone", a.phone()), str(p, "email", a.guestEmail()), str(p, "bloodGroup", null), str(p, "address", null),
                    str(p, "city", null), str(p, "pincode", null), str(p, "allergies", null), str(p, "abhaNo", null),
                    str(p, "emergencyName", null), str(p, "emergencyPhone", null), str(p, "idProof", null), str(p, "referredBy", null),
                    p.get("familyOf") == null ? null : ((Number) p.get("familyOf")).longValue(), str(p, "relation", null));
            patientId = patients.create(save, req).id();
        }
        db.sql("update appointment set patient_id=? where tenant_id=? and id=?").params(patientId, Tenant.id(), id).update();
        if (Boolean.TRUE.equals(body.get("checkIn")) && "BOOKED".equals(a.status())) {
            return status(id, Map.of("status", "CHECKED_IN"));
        }
        return get(id);
    }

    /** Status change; check-in issues a queue token automatically. Arrival needs a registered patient. */
    @PutMapping("/{id}/status")
    @Transactional
    public Appointment status(@PathVariable long id, @RequestBody Map<String, String> body) {
        String status = body.get("status");
        if (!STATUSES.contains(status)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown status");
        Appointment before = get(id);
        if (NEEDS_PATIENT.contains(status) && !before.registered()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Register " + before.patientName() + " as a patient first");
        }
        db.sql("update appointment set status=? where tenant_id=? and id=?").params(status, Tenant.id(), id).update();
        if ("CHECKED_IN".equals(status) && "BOOKED".equals(before.status())) {
            long queueId = db.sql("select id from queue_def where tenant_id=? and code='GEN'").param(Tenant.id())
                    .query(Long.class).single();
            queues.issue(queueId, Map.of("patientName", before.patientName(), "patientId", before.patientId()));
        }
        return get(id);
    }

    private static String str(Map<String, Object> m, String key, String fallback) {
        Object v = m.get(key);
        return v == null || v.toString().isBlank() ? fallback : v.toString();
    }

    private static String blank(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }
}
