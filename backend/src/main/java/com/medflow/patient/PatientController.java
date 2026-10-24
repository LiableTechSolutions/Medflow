package com.medflow.patient;

import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import com.medflow.platform.FieldRules;
import com.medflow.platform.Tenant;
import jakarta.servlet.http.HttpServletRequest;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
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
 * Patient master. A mobile number is optional and may be shared by a family: patients sharing a number can be
 * grouped in a family (with a relation each), the number can be changed for one member or the whole family,
 * removed, or a member can be separated with their own number. Every contact change is logged.
 */
@RestController
@RequestMapping("/api/v1/patients")
public class PatientController {
    static final Set<String> RELATIONS = Set.of("SELF", "SPOUSE", "CHILD", "PARENT", "SIBLING", "OTHER");
    static final String SELECT = """
            select p.id, p.uhid, p.full_name, p.gender, p.dob, p.dob_approx, p.phone, p.email, p.blood_group, p.address, p.city,
                   p.pincode, p.allergies, p.abha_no, p.emergency_name, p.emergency_phone, p.id_proof, p.referred_by,
                   p.family_id, f.name as family_name, p.relation, p.created_at
            from patient p left join family_group f on f.id = p.family_id
            """;
    private final JdbcClient db;
    private final FieldRules fields;

    /** Webhook events for the public API. */
    @org.springframework.beans.factory.annotation.Autowired
    private com.medflow.webhooks.WebhookService webhooks;

    public PatientController(JdbcClient db, FieldRules fields) {
        this.db = db;
        this.fields = fields;
    }

    public record Patient(Long id, String uhid, String fullName, String gender, LocalDate dob, boolean dobApprox, String phone,
                          String email, String bloodGroup, String address, String city, String pincode, String allergies,
                          String abhaNo, String emergencyName, String emergencyPhone, String idProof, String referredBy,
                          Long familyId, String familyName, String relation, LocalDateTime createdAt) {}

    /**
     * familyOf: join the family of this existing patient (created if they have none) and use their mobile when none is given.
     * age: used when no date of birth is known (stored as an approximate date of birth).
     */
    public record SavePatient(String fullName, String gender, LocalDate dob, Integer age, String phone, String email,
                              String bloodGroup, String address, String city, String pincode, String allergies, String abhaNo,
                              String emergencyName, String emergencyPhone, String idProof, String referredBy,
                              Long familyOf, String relation) {}

    @GetMapping
    public List<Patient> list(@RequestParam(required = false) String q) {
        String term = q == null ? "" : q.trim().toLowerCase();
        String like = "%" + term + "%";
        String phone = Phones.normalize(term);
        return db.sql(SELECT + " where p.tenant_id=? and (lower(p.full_name) like ? or lower(p.uhid) like ? or coalesce(p.phone,'') like ?"
                        + " or lower(coalesce(f.name,'')) like ?) order by p.id desc limit 200")
                .params(Tenant.id(), like, like, "%" + (phone == null ? term : phone) + "%", like)
                .query(Patient.class).list();
    }

    @GetMapping("/{id}")
    public Patient get(@PathVariable long id) {
        return db.sql(SELECT + " where p.tenant_id=? and p.id=?")
                .params(Tenant.id(), id).query(Patient.class).optional()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Patient not found"));
    }

    /** Everyone registered on a mobile number (family and any other patients using it). */
    @GetMapping("/by-phone")
    public List<Patient> byPhone(@RequestParam String phone) {
        String p = Phones.normalize(phone);
        if (p == null) return List.of();
        return db.sql(SELECT + " where p.tenant_id=? and p.phone=? order by p.family_id, p.id").params(Tenant.id(), p).query(Patient.class).list();
    }

    /** Longitudinal record across every module, newest first. */
    @GetMapping("/{id}/timeline")
    public Map<String, Object> timeline(@PathVariable long id) {
        record Event(String type, LocalDateTime at, String title, String detail, String status, Long refId) {}
        List<Event> events = new java.util.ArrayList<>();
        db.sql("""
                select a.id, a.appt_date, a.start_time, a.status, a.reason, d.full_name from appointment a
                join doctor d on d.id = a.doctor_id where a.patient_id = ?""").param(id)
                .query((rs, i) -> events.add(new Event("APPOINTMENT",
                        rs.getDate(2).toLocalDate().atTime(java.time.LocalTime.parse(rs.getString(3))),
                        "Appointment with " + rs.getString(6), rs.getString(5), rs.getString(4), rs.getLong(1)))).list();
        db.sql("""
                select e.id, e.visit_at, e.diagnosis, e.status, d.full_name from encounter e
                join doctor d on d.id = e.doctor_id where e.patient_id = ?""").param(id)
                .query((rs, i) -> events.add(new Event("CONSULTATION", rs.getTimestamp(2).toLocalDateTime(),
                        "Consultation - " + rs.getString(5), rs.getString(3), rs.getString(4), rs.getLong(1)))).list();
        db.sql("select id, invoice_date, invoice_no, total, status from invoice where patient_id = ?").param(id)
                .query((rs, i) -> events.add(new Event("INVOICE", rs.getDate(2).toLocalDate().atStartOfDay(),
                        "Invoice " + rs.getString(3), "Total " + rs.getBigDecimal(4), rs.getString(5), rs.getLong(1)))).list();
        db.sql("select id, ordered_at, order_no, status from lab_order where patient_id = ?").param(id)
                .query((rs, i) -> events.add(new Event("LAB", rs.getTimestamp(2).toLocalDateTime(),
                        "Lab order " + rs.getString(3), null, rs.getString(4), rs.getLong(1)))).list();
        db.sql("""
                select c.id, c.scheduled_at, c.procedure_name, c.status, d.full_name from ot_case c
                join doctor d on d.id = c.surgeon_id where c.patient_id = ?""").param(id)
                .query((rs, i) -> events.add(new Event("SURGERY", rs.getTimestamp(2).toLocalDateTime(),
                        "Surgery - " + rs.getString(3), rs.getString(5), rs.getString(4), rs.getLong(1)))).list();
        events.sort((a, b) -> b.at().compareTo(a.at()));

        BigDecimal due = db.sql("select coalesce(sum(total - paid), 0) from invoice where patient_id = ?")
                .param(id).query(BigDecimal.class).single();
        long visits = db.sql("select count(*) from encounter where patient_id = ?").param(id).query(Long.class).single();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("patient", get(id));
        out.put("events", events);
        out.put("outstanding", due);
        out.put("visits", visits);
        return out;
    }

    @PostMapping
    @Transactional
    public Patient create(@RequestBody SavePatient p, HttpServletRequest req) {
        String name = required(p.fullName());
        Patient anchor = p.familyOf() == null ? null : get(p.familyOf());
        String phone = Phones.normalize(p.phone());
        if (phone == null && anchor != null) phone = anchor.phone();
        validate(p, phone);
        LocalDate dob = dob(p);
        long next = db.sql("select coalesce(max(id),0)+1 from patient").query(Long.class).single();
        String uhid = "UH" + String.format("%06d", next);
        while (db.sql("select count(*) from patient where tenant_id=? and uhid=?").params(Tenant.id(), uhid).query(Long.class).single() > 0) {
            uhid = "UH" + String.format("%06d", ++next);
        }
        db.sql("""
                insert into patient (tenant_id, uhid, full_name, gender, dob, dob_approx, phone, email, blood_group, address, city, pincode,
                  allergies, abha_no, emergency_name, emergency_phone, id_proof, referred_by)
                values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""")
                .params(Tenant.id(), uhid, name, blank(p.gender()), dob, p.dob() == null && p.age() != null, phone, blank(p.email()),
                        blank(p.bloodGroup()), blank(p.address()), blank(p.city()), blank(p.pincode()), blank(p.allergies()), blank(p.abhaNo()),
                        blank(p.emergencyName()), Phones.normalize(p.emergencyPhone()), blank(p.idProof()), blank(p.referredBy())).update();
        long id = db.sql("select id from patient where tenant_id=? and uhid=?").params(Tenant.id(), uhid).query(Long.class).single();
        if (anchor != null) joinFamily(id, anchor.id(), p.relation(), req);
        Patient created = get(id);
        webhooks.publish(Tenant.id(), "patient.created", com.medflow.webhooks.WebhookService.data("id", created.id(), "uhid", created.uhid(), "name", created.fullName(),
                "phone", created.phone() == null ? "" : created.phone()));
        return created;
    }

    /** Edits clinical and demographic details. The mobile number is changed through /phone so the change is logged. */
    @PutMapping("/{id}")
    @Transactional
    public Patient update(@PathVariable long id, @RequestBody SavePatient p, HttpServletRequest req) {
        Patient before = get(id);
        String name = required(p.fullName());
        String phone = p.phone() == null ? before.phone() : Phones.normalize(p.phone());
        validate(p, phone);
        LocalDate dob = p.dob() == null && p.age() == null ? before.dob() : dob(p);
        boolean approx = p.dob() == null && p.age() != null || (p.dob() == null && p.age() == null && before.dobApprox());
        db.sql("""
                update patient set full_name=?, gender=?, dob=?, dob_approx=?, email=?, blood_group=?, address=?, city=?, pincode=?,
                  allergies=?, abha_no=?, emergency_name=?, emergency_phone=?, id_proof=?, referred_by=?
                where tenant_id=? and id=?""")
                .params(name, blank(p.gender()), dob, approx, blank(p.email()), blank(p.bloodGroup()), blank(p.address()), blank(p.city()),
                        blank(p.pincode()), blank(p.allergies()), blank(p.abhaNo()), blank(p.emergencyName()), Phones.normalize(p.emergencyPhone()),
                        blank(p.idProof()), blank(p.referredBy()), Tenant.id(), id).update();
        if (p.relation() != null && before.familyId() != null && RELATIONS.contains(p.relation())) {
            db.sql("update patient set relation=? where id=?").params(p.relation(), id).update();
        }
        if (!java.util.Objects.equals(phone, before.phone())) changePhone(id, Map.of("phone", phone == null ? "" : phone, "scope", "ONE"), req);
        return get(id);
    }

    // ---- family ----

    @GetMapping("/{id}/family")
    public Map<String, Object> family(@PathVariable long id) {
        Patient p = get(id);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("patient", p);
        out.put("members", p.familyId() == null ? List.of(p)
                : db.sql(SELECT + " where p.tenant_id=? and p.family_id=? order by case p.relation when 'SELF' then 0 else 1 end, p.dob")
                .params(Tenant.id(), p.familyId()).query(Patient.class).list());
        // Others using the same number but not in this family (candidates to group).
        out.put("samePhone", p.phone() == null ? List.of() : byPhone(p.phone()).stream()
                .filter(x -> !x.id().equals(p.id()) && (p.familyId() == null || !p.familyId().equals(x.familyId()))).toList());
        out.put("log", db.sql("select field, old_value, new_value, note, changed_by, changed_at from patient_change_log where tenant_id=? and patient_id=? order by id desc")
                .params(Tenant.id(), id).query().listOfRows());
        return out;
    }

    /** Add this patient to another patient's family. */
    @PostMapping("/{id}/family")
    @Transactional
    public Map<String, Object> join(@PathVariable long id, @RequestBody Map<String, Object> body, HttpServletRequest req) {
        Object other = body.get("familyOf");
        if (other == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose the family to join");
        joinFamily(id, ((Number) other).longValue(), (String) body.get("relation"), req);
        return family(id);
    }

    /**
     * Change or remove a mobile number. scope=ONE changes only this patient; scope=FAMILY changes every family member
     * who uses the same number. An empty phone removes it.
     */
    @PostMapping("/{id}/phone")
    @Transactional
    public Map<String, Object> changePhone(@PathVariable long id, @RequestBody Map<String, String> body, HttpServletRequest req) {
        Patient p = get(id);
        String raw = body.get("phone");
        String phone = Phones.normalize(raw);
        if (raw != null && !raw.isBlank() && phone == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "That mobile number doesn't look right");
        if (phone == null && "REQUIRED".equals(fields.rules("patient").get("phone"))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "A mobile number is required for patients in this workspace");
        }
        boolean family = "FAMILY".equals(body.get("scope")) && p.familyId() != null && p.phone() != null;
        List<Patient> targets = family
                ? db.sql(SELECT + " where p.tenant_id=? and p.family_id=? and p.phone=?").params(Tenant.id(), p.familyId(), p.phone()).query(Patient.class).list()
                : List.of(p);
        for (Patient t : targets) {
            if (java.util.Objects.equals(t.phone(), phone)) continue;
            db.sql("update patient set phone=? where id=?").params(phone, t.id()).update();
            log(t.id(), "phone", t.phone(), phone, phone == null ? "Mobile number removed" : family ? "Changed for the whole family" : body.get("note"), req);
        }
        return family(id);
    }

    /** Take a member out of their family, optionally giving them their own number. */
    @PostMapping("/{id}/separate")
    @Transactional
    public Map<String, Object> separate(@PathVariable long id, @RequestBody Map<String, String> body, HttpServletRequest req) {
        Patient p = get(id);
        if (p.familyId() == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "This patient is not part of a family");
        db.sql("update patient set family_id=null, relation=null where id=?").param(id).update();
        log(id, "family", p.familyName(), null, "Separated from family" + (blank(body.get("note")) == null ? "" : ": " + body.get("note")), req);
        if (body.containsKey("phone")) {
            Map<String, String> ch = new HashMap<>();
            ch.put("phone", body.get("phone"));
            ch.put("scope", "ONE");
            ch.put("note", "Own number after leaving family");
            changePhone(id, ch, req);
        }
        // A family of one is no longer a family.
        List<Long> left = db.sql("select id from patient where family_id=?").param(p.familyId()).query(Long.class).list();
        if (left.size() <= 1) {
            db.sql("update patient set family_id=null, relation=null where family_id=?").param(p.familyId()).update();
            db.sql("delete from family_group where id=?").param(p.familyId()).update();
        }
        return family(id);
    }

    // ---- helpers ----

    private void joinFamily(long id, long anchorId, String relation, HttpServletRequest req) {
        if (id == anchorId) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Pick a different family member");
        Patient anchor = get(anchorId);
        Long familyId = anchor.familyId();
        if (familyId == null) {
            String surname = anchor.fullName().trim().replaceAll(".*\\s", "");
            db.sql("insert into family_group (tenant_id, name) values (?,?)").params(Tenant.id(), surname + " family").update();
            familyId = db.sql("select max(id) from family_group where tenant_id=?").param(Tenant.id()).query(Long.class).single();
            db.sql("update patient set family_id=?, relation='SELF' where id=?").params(familyId, anchorId).update();
        }
        String rel = relation != null && RELATIONS.contains(relation) && !"SELF".equals(relation) ? relation : "OTHER";
        Patient me = get(id);
        db.sql("update patient set family_id=?, relation=? where id=?").params(familyId, rel, id).update();
        if (me.phone() == null && anchor.phone() != null) db.sql("update patient set phone=? where id=?").params(anchor.phone(), id).update();
        log(id, "family", me.familyName(), anchor.familyName() == null ? anchor.fullName() + "'s family" : anchor.familyName(), "Added to family as " + rel.toLowerCase(), req);
    }

    private void validate(SavePatient p, String phone) {
        Map<String, Object> v = new HashMap<>();
        v.put("phone", phone);
        v.put("gender", p.gender());
        v.put("dob", p.dob() != null ? p.dob() : p.age());
        v.put("email", p.email());
        v.put("bloodGroup", p.bloodGroup());
        v.put("address", p.address());
        v.put("city", p.city());
        v.put("pincode", p.pincode());
        v.put("allergies", p.allergies());
        v.put("abhaNo", p.abhaNo());
        v.put("emergencyContact", blank(p.emergencyPhone()) != null ? p.emergencyPhone() : p.emergencyName());
        v.put("idProof", p.idProof());
        v.put("referredBy", p.referredBy());
        fields.require("patient", v);
        if (p.phone() != null && !p.phone().isBlank() && phone == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "That mobile number doesn't look right");
        }
    }

    private static LocalDate dob(SavePatient p) {
        if (p.dob() != null) return p.dob();
        if (p.age() == null) return null;
        if (p.age() < 0 || p.age() > 130) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Age looks wrong");
        return LocalDate.now().minusYears(p.age()).withDayOfYear(1);
    }

    private void log(long patientId, String field, String oldValue, String newValue, String note, HttpServletRequest req) {
        AuthController.User u = req == null ? null : (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        db.sql("insert into patient_change_log (tenant_id, patient_id, field, old_value, new_value, note, changed_by) values (?,?,?,?,?,?,?)")
                .params(Tenant.id(), patientId, field, oldValue, newValue, note, u == null ? "Online booking" : u.fullName()).update();
    }

    private static String required(String name) {
        if (name == null || name.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Patient name is required");
        return name.trim();
    }

    static String blank(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }
}
