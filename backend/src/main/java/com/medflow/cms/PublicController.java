package com.medflow.cms;

import com.medflow.appointment.AppointmentController;
import com.medflow.patient.Phones;
import com.medflow.platform.ConfigController;
import com.medflow.platform.FieldRules;
import com.medflow.platform.MasterController;
import com.medflow.platform.Tenant;
import com.medflow.queue.QueueController;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Unauthenticated endpoints for the public website, online booking and queue display boards. */
@RestController
@RequestMapping("/api/v1/public")
public class PublicController {
    private final JdbcClient db;
    private final CmsController cms;
    private final ConfigController config;
    private final MasterController masters;
    private final AppointmentController appointments;
    private final QueueController queues;
    private final FieldRules fields;

    public PublicController(JdbcClient db, CmsController cms, ConfigController config, MasterController masters,
                            AppointmentController appointments, QueueController queues, FieldRules fields) {
        this.db = db;
        this.cms = cms;
        this.config = config;
        this.masters = masters;
        this.appointments = appointments;
        this.queues = queues;
        this.fields = fields;
    }

    public record Booking(String fullName, String phone, Long doctorId, LocalDate date, String time, String reason,
                          String gender, Integer age, String email) {}

    @GetMapping("/site/{slug}")
    public Map<String, Object> site(@PathVariable String slug) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("config", config.config());
        out.put("page", cms.find(slug, true)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Page not published")));
        out.put("doctors", masters.doctors().stream().filter(MasterController.Doctor::active).toList());
        return out;
    }

    /** Which booking fields to show and require on the public website (set by the clinic admin). */
    @GetMapping("/fields/booking")
    public Map<String, String> bookingFields() {
        return fields.rules("booking");
    }

    /**
     * Website booking. Only creates the appointment; the patient record is made when they arrive. With the
     * booking.autoMatch setting on, a booking is linked straight away when exactly one patient has the same
     * mobile number and name.
     */
    @PostMapping("/book")
    @Transactional
    public Map<String, Object> book(@RequestBody Booking b) {
        if (b.fullName() == null || b.fullName().isBlank() || b.doctorId() == null || b.time() == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Name, doctor and time are required");
        }
        String phone = Phones.normalize(b.phone());
        Long patientId = null;
        if (phone != null && "true".equals(config.config().get("booking.autoMatch"))) {
            List<Long> ids = db.sql("select id from patient where tenant_id=? and phone=? and lower(full_name)=?")
                    .params(Tenant.id(), phone, b.fullName().trim().toLowerCase()).query(Long.class).list();
            if (ids.size() == 1) patientId = ids.get(0);
        }
        var a = appointments.create(new AppointmentController.NewAppointment(patientId, b.doctorId(),
                b.date() == null ? LocalDate.now() : b.date(), b.time(), 15, b.reason(), "ONLINE",
                b.fullName(), b.phone(), b.gender(), b.age(), b.email()), "booking");
        return Map.of("appointmentId", a.id(), "doctor", a.doctorName(), "date", a.apptDate(), "time", a.startTime());
    }

    @GetMapping("/slots")
    public List<String> slots(@RequestParam long doctorId, @RequestParam(required = false) LocalDate date) {
        LocalDate d = date == null ? LocalDate.now() : date;
        List<String> taken = db.sql("select start_time from appointment where doctor_id=? and appt_date=? "
                        + "and status not in ('CANCELLED','NO_SHOW')")
                .params(doctorId, d).query(String.class).list();
        List<String> out = new java.util.ArrayList<>();
        for (int m = 9 * 60; m < 18 * 60; m += 15) {
            if (m >= 13 * 60 && m < 14 * 60) continue; // lunch
            String s = String.format("%02d:%02d", m / 60, m % 60);
            if (!taken.contains(s)) out.add(s);
        }
        return out;
    }

    @GetMapping("/queues")
    public List<Map<String, Object>> board() {
        return queues.queues().stream().map(q -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("queue", q);
            m.put("tokens", queues.tokens(q.id()).stream().limit(6).toList());
            return m;
        }).toList();
    }

    @GetMapping("/config")
    public Map<String, String> brand() {
        return config.config();
    }
}
