package com.medflow.ipd;

import com.medflow.billing.BillingController;
import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import com.medflow.platform.Numbers;
import com.medflow.platform.Tenant;
import jakarta.servlet.http.HttpServletRequest;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** In-patient department: wards & beds, admission, transfers, notes, charges and discharge billing. */
@RestController
@RequestMapping("/api/v1/ipd")
public class IpdController {
    private static final Set<String> BED_STATUS = Set.of("AVAILABLE", "OCCUPIED", "CLEANING", "MAINTENANCE");
    private final JdbcClient db;
    private final BillingController billing;

    public IpdController(JdbcClient db, BillingController billing) {
        this.db = db;
        this.billing = billing;
    }

    public record Ward(Long id, String name, String wardType, String floor, BigDecimal dailyRate) {}

    public record Bed(Long id, Long wardId, String wardName, String wardType, String bedNo, String status, BigDecimal dailyRate,
                      Long admissionId, String patientName, String admNo, LocalDateTime admittedAt) {}

    public record Admission(Long id, String admNo, Long patientId, String patientName, String uhid, String gender, java.time.LocalDate dob,
                            Long doctorId, String doctorName, Long bedId, String bedNo, String wardName, BigDecimal dailyRate,
                            LocalDateTime admittedAt, String reason, String diagnosis, String status, BigDecimal deposit,
                            LocalDateTime dischargedAt, String dischargeType, String dischargeSummary, Long invoiceId,
                            long days, BigDecimal bedCharges, BigDecimal otherCharges) {}

    public record Note(Long id, LocalDateTime at, String noteType, String body, String vitals, String author) {}

    public record Charge(Long id, LocalDateTime at, String description, int qty, BigDecimal rate, BigDecimal amount, String category) {}

    public record Admit(Long patientId, Long doctorId, Long bedId, String reason, String diagnosis, BigDecimal deposit) {}

    // ------------------------------------------------------------ wards & beds

    @GetMapping("/wards")
    public List<Ward> wards() {
        return db.sql("select id, name, ward_type, floor, daily_rate from ward where tenant_id=? order by id").param(Tenant.id()).query(Ward.class).list();
    }

    @PostMapping("/wards")
    @Transactional
    public List<Ward> saveWard(@RequestBody Map<String, Object> body) {
        String name = (String) body.get("name");
        if (name == null || name.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Ward name is required");
        BigDecimal rate = new BigDecimal(String.valueOf(body.getOrDefault("dailyRate", "0")));
        Object id = body.get("id");
        if (id == null) {
            db.sql("insert into ward (tenant_id, name, ward_type, floor, daily_rate) values (?,?,?,?,?)")
                    .params(Tenant.id(), name.trim(), body.getOrDefault("wardType", "GENERAL"), body.get("floor"), rate).update();
            long wardId = db.sql("select max(id) from ward where tenant_id=?").param(Tenant.id()).query(Long.class).single();
            int beds = Integer.parseInt(String.valueOf(body.getOrDefault("beds", "0")));
            String prefix = String.valueOf(body.getOrDefault("bedPrefix", name.substring(0, 1).toUpperCase()));
            for (int i = 1; i <= beds; i++) {
                db.sql("insert into bed (tenant_id, ward_id, bed_no) values (?,?,?)").params(Tenant.id(), wardId, prefix + "-" + String.format("%02d", i)).update();
            }
        } else {
            db.sql("update ward set name=?, ward_type=?, floor=?, daily_rate=? where tenant_id=? and id=?")
                    .params(name.trim(), body.getOrDefault("wardType", "GENERAL"), body.get("floor"), rate, Tenant.id(), Long.valueOf(id.toString())).update();
        }
        return wards();
    }

    @GetMapping("/beds")
    public List<Bed> beds() {
        return db.sql("""
                select b.id, b.ward_id, w.name as ward_name, w.ward_type, b.bed_no, b.status, w.daily_rate,
                       a.id as admission_id, p.full_name as patient_name, a.adm_no, a.admitted_at
                from bed b join ward w on w.id = b.ward_id
                left join admission a on a.bed_id = b.id and a.status = 'ADMITTED'
                left join patient p on p.id = a.patient_id
                where b.tenant_id=? order by w.id, b.bed_no""").param(Tenant.id()).query(Bed.class).list();
    }

    @PostMapping("/beds")
    public List<Bed> addBed(@RequestBody Map<String, Object> body) {
        db.sql("insert into bed (tenant_id, ward_id, bed_no) values (?,?,?)")
                .params(Tenant.id(), Long.valueOf(body.get("wardId").toString()), String.valueOf(body.get("bedNo")).trim()).update();
        return beds();
    }

    @PutMapping("/beds/{id}/status")
    public List<Bed> bedStatus(@PathVariable long id, @RequestBody Map<String, String> body) {
        String s = body.get("status");
        if (!BED_STATUS.contains(s) || "OCCUPIED".equals(s)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Use admission to occupy a bed");
        long occupied = db.sql("select count(*) from admission where bed_id=? and status='ADMITTED'").param(id).query(Long.class).single();
        if (occupied > 0) throw new ResponseStatusException(HttpStatus.CONFLICT, "Bed has an admitted patient");
        db.sql("update bed set status=? where tenant_id=? and id=?").params(s, Tenant.id(), id).update();
        return beds();
    }

    // ------------------------------------------------------------ admissions

    private static final String ADM_SELECT = """
            select a.id, a.adm_no, a.patient_id, p.full_name, p.uhid, p.gender, p.dob, a.doctor_id, d.full_name, a.bed_id, b.bed_no, w.name,
                   w.daily_rate, a.admitted_at, a.reason, a.diagnosis, a.status, a.deposit, a.discharged_at, a.discharge_type,
                   a.discharge_summary, a.invoice_id
            from admission a join patient p on p.id = a.patient_id left join doctor d on d.id = a.doctor_id
            left join bed b on b.id = a.bed_id left join ward w on w.id = b.ward_id
            """;

    private List<Admission> query(String where, Object... params) {
        return db.sql(ADM_SELECT + where).params(params).query((rs, i) -> {
            long id = rs.getLong(1);
            LocalDateTime admitted = rs.getTimestamp(14).toLocalDateTime();
            LocalDateTime end = rs.getTimestamp(19) == null ? LocalDateTime.now() : rs.getTimestamp(19).toLocalDateTime();
            BigDecimal bedCharges = bedCharges(id, end);
            BigDecimal other = db.sql("select coalesce(sum(amount),0) from admission_charge where admission_id=?").param(id).query(BigDecimal.class).single();
            return new Admission(id, rs.getString(2), rs.getLong(3), rs.getString(4), rs.getString(5), rs.getString(6),
                    rs.getDate(7) == null ? null : rs.getDate(7).toLocalDate(), (Long) rs.getObject(8, Long.class), rs.getString(9),
                    (Long) rs.getObject(10, Long.class), rs.getString(11), rs.getString(12), rs.getBigDecimal(13), admitted,
                    rs.getString(15), rs.getString(16), rs.getString(17), rs.getBigDecimal(18),
                    rs.getTimestamp(19) == null ? null : rs.getTimestamp(19).toLocalDateTime(), rs.getString(20), rs.getString(21),
                    (Long) rs.getObject(22, Long.class), Math.max(1, (long) Math.ceil(Duration.between(admitted, end).toHours() / 24.0)),
                    bedCharges, other);
        }).list();
    }

    /** Room rent per bed stay: each started 24h counts as a day (minimum one day). */
    private BigDecimal bedCharges(long admissionId, LocalDateTime end) {
        BigDecimal total = BigDecimal.ZERO;
        for (Map<String, Object> s : db.sql("""
                select l.from_at, l.to_at, w.daily_rate from admission_bed_log l join bed b on b.id = l.bed_id join ward w on w.id = b.ward_id
                where l.admission_id=? order by l.id""").param(admissionId).query().listOfRows()) {
            LocalDateTime from = ((java.sql.Timestamp) s.get("from_at")).toLocalDateTime();
            LocalDateTime to = s.get("to_at") == null ? end : ((java.sql.Timestamp) s.get("to_at")).toLocalDateTime();
            long days = Math.max(1, (long) Math.ceil(Duration.between(from, to).toMinutes() / 1440.0));
            total = total.add(((BigDecimal) s.get("daily_rate")).multiply(BigDecimal.valueOf(days)));
        }
        return total;
    }

    @GetMapping("/admissions")
    public List<Admission> admissions(@RequestParam(required = false) String status) {
        if (status != null && !status.isBlank()) return query(" where a.tenant_id=? and a.status=? order by a.id desc", Tenant.id(), status);
        return query(" where a.tenant_id=? order by a.id desc limit 300", Tenant.id());
    }

    @GetMapping("/admissions/{id}")
    public Map<String, Object> admission(@PathVariable long id) {
        Admission a = query(" where a.tenant_id=? and a.id=?", Tenant.id(), id).stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Admission not found"));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("admission", a);
        out.put("notes", db.sql("select id, at, note_type, body, vitals, author from admission_note where admission_id=? order by at desc").param(id).query(Note.class).list());
        out.put("charges", db.sql("select id, at, description, qty, rate, amount, category from admission_charge where admission_id=? order by at").param(id).query(Charge.class).list());
        out.put("beds", db.sql("""
                select l.from_at, l.to_at, b.bed_no, w.name as ward, w.daily_rate from admission_bed_log l join bed b on b.id = l.bed_id
                join ward w on w.id = b.ward_id where l.admission_id=? order by l.id""").param(id).query().listOfRows());
        return out;
    }

    @PostMapping("/admissions")
    @Transactional
    public Map<String, Object> admit(@RequestBody Admit req) {
        if (req.patientId() == null || req.bedId() == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Patient and bed are required");
        long already = db.sql("select count(*) from admission where tenant_id=? and patient_id=? and status='ADMITTED'").params(Tenant.id(), req.patientId()).query(Long.class).single();
        if (already > 0) throw new ResponseStatusException(HttpStatus.CONFLICT, "Patient is already admitted");
        int taken = db.sql("update bed set status='OCCUPIED' where tenant_id=? and id=? and status='AVAILABLE'").params(Tenant.id(), req.bedId()).update();
        if (taken == 0) throw new ResponseStatusException(HttpStatus.CONFLICT, "Bed is not available");
        String no = Numbers.next(db, "admission", "ADM");
        db.sql("insert into admission (tenant_id, adm_no, patient_id, doctor_id, bed_id, reason, diagnosis, deposit) values (?,?,?,?,?,?,?,?)")
                .params(Tenant.id(), no, req.patientId(), req.doctorId(), req.bedId(), req.reason(), req.diagnosis(),
                        req.deposit() == null ? BigDecimal.ZERO : req.deposit()).update();
        long id = db.sql("select id from admission where tenant_id=? and adm_no=?").params(Tenant.id(), no).query(Long.class).single();
        db.sql("insert into admission_bed_log (admission_id, bed_id, from_at) values (?,?,current_timestamp)").params(id, req.bedId()).update();
        return admission(id);
    }

    @PostMapping("/admissions/{id}/transfer")
    @Transactional
    public Map<String, Object> transfer(@PathVariable long id, @RequestBody Map<String, Long> body) {
        Admission a = (Admission) admission(id).get("admission");
        if (!"ADMITTED".equals(a.status())) throw new ResponseStatusException(HttpStatus.CONFLICT, "Patient is not admitted");
        Long to = body.get("bedId");
        int taken = db.sql("update bed set status='OCCUPIED' where tenant_id=? and id=? and status='AVAILABLE'").params(Tenant.id(), to).update();
        if (taken == 0) throw new ResponseStatusException(HttpStatus.CONFLICT, "Target bed is not available");
        db.sql("update bed set status='CLEANING' where id=?").param(a.bedId()).update();
        db.sql("update admission_bed_log set to_at=current_timestamp where admission_id=? and to_at is null").param(id).update();
        db.sql("insert into admission_bed_log (admission_id, bed_id, from_at) values (?,?,current_timestamp)").params(id, to).update();
        db.sql("update admission set bed_id=? where id=?").params(to, id).update();
        return admission(id);
    }

    @PostMapping("/admissions/{id}/notes")
    public Map<String, Object> addNote(@PathVariable long id, @RequestBody Note n, HttpServletRequest http) {
        AuthController.User u = (AuthController.User) http.getAttribute(AuthInterceptor.USER_ATTR);
        admission(id);
        db.sql("insert into admission_note (admission_id, note_type, body, vitals, author) values (?,?,?,?,?)")
                .params(id, n.noteType() == null ? "NURSING" : n.noteType(), n.body(), n.vitals(), u.fullName()).update();
        return admission(id);
    }

    @PostMapping("/admissions/{id}/charges")
    public Map<String, Object> addCharge(@PathVariable long id, @RequestBody Charge c) {
        Admission a = (Admission) admission(id).get("admission");
        if (!"ADMITTED".equals(a.status())) throw new ResponseStatusException(HttpStatus.CONFLICT, "Admission is closed");
        int qty = Math.max(1, c.qty());
        db.sql("insert into admission_charge (admission_id, description, qty, rate, amount, category) values (?,?,?,?,?,?)")
                .params(id, c.description(), qty, c.rate(), c.rate().multiply(BigDecimal.valueOf(qty)), c.category() == null ? "SERVICE" : c.category()).update();
        return admission(id);
    }

    @DeleteMapping("/admissions/{id}/charges/{chargeId}")
    public Map<String, Object> removeCharge(@PathVariable long id, @PathVariable long chargeId) {
        db.sql("delete from admission_charge where id=? and admission_id=?").params(chargeId, id).update();
        return admission(id);
    }

    @PutMapping("/admissions/{id}/summary")
    public Map<String, Object> saveSummary(@PathVariable long id, @RequestBody Map<String, String> body) {
        db.sql("update admission set discharge_summary=?, diagnosis=coalesce(?, diagnosis) where tenant_id=? and id=?")
                .params(body.get("summary"), body.get("diagnosis"), Tenant.id(), id).update();
        return admission(id);
    }

    /** Discharge: closes the stay, frees the bed (to cleaning) and raises the final bill (room rent + charges − deposit as payment). */
    @PostMapping("/admissions/{id}/discharge")
    @Transactional
    public Map<String, Object> discharge(@PathVariable long id, @RequestBody Map<String, String> body) {
        Admission a = (Admission) admission(id).get("admission");
        if (!"ADMITTED".equals(a.status())) throw new ResponseStatusException(HttpStatus.CONFLICT, "Patient is already discharged");
        LocalDateTime now = LocalDateTime.now();
        db.sql("update admission_bed_log set to_at=? where admission_id=? and to_at is null").params(now, id).update();
        List<BillingController.Item> items = new ArrayList<>();
        for (Map<String, Object> s : db.sql("""
                select b.bed_no, w.name as ward, w.daily_rate, l.from_at, l.to_at from admission_bed_log l join bed b on b.id = l.bed_id
                join ward w on w.id = b.ward_id where l.admission_id=? order by l.id""").param(id).query().listOfRows()) {
            LocalDateTime from = ((java.sql.Timestamp) s.get("from_at")).toLocalDateTime();
            LocalDateTime to = ((java.sql.Timestamp) s.get("to_at")).toLocalDateTime();
            int days = (int) Math.max(1, Math.ceil(Duration.between(from, to).toMinutes() / 1440.0));
            BigDecimal rate = (BigDecimal) s.get("daily_rate");
            items.add(new BillingController.Item(null, "Room rent — " + s.get("ward") + " " + s.get("bed_no") + " (" + days + " day" + (days > 1 ? "s" : "") + ")",
                    days, rate, BigDecimal.ZERO, rate.multiply(BigDecimal.valueOf(days))));
        }
        for (Charge c : db.sql("select id, at, description, qty, rate, amount, category from admission_charge where admission_id=? order by at")
                .param(id).query(Charge.class).list()) {
            items.add(new BillingController.Item(null, c.description(), c.qty(), c.rate(), BigDecimal.ZERO, c.amount()));
        }
        var inv = billing.create(new BillingController.NewInvoice(a.patientId(), items, BigDecimal.ZERO,
                a.deposit().signum() > 0 ? a.deposit() : null, "CASH"));
        db.sql("""
                update admission set status='DISCHARGED', discharged_at=?, discharge_type=?, invoice_id=?,
                  discharge_summary=coalesce(?, discharge_summary) where id=?""")
                .params(now, body.getOrDefault("dischargeType", "NORMAL"), inv.invoice().id(), body.get("summary"), id).update();
        db.sql("update bed set status='CLEANING' where id=?").param(a.bedId()).update();
        return admission(id);
    }

    @GetMapping("/dashboard")
    public Map<String, Object> dashboard() {
        List<Bed> beds = beds();
        Map<String, Object> out = new LinkedHashMap<>();
        long occupied = beds.stream().filter(b -> b.admissionId() != null).count();
        out.put("beds", beds.size());
        out.put("occupied", occupied);
        out.put("available", beds.stream().filter(b -> "AVAILABLE".equals(b.status())).count());
        out.put("cleaning", beds.stream().filter(b -> "CLEANING".equals(b.status())).count());
        out.put("occupancyPct", beds.isEmpty() ? 0 : Math.round(occupied * 1000.0 / beds.size()) / 10.0);
        out.put("admittedToday", db.sql("select count(*) from admission where tenant_id=? and cast(admitted_at as date)=current_date").param(Tenant.id()).query(Long.class).single());
        out.put("dischargedToday", db.sql("select count(*) from admission where tenant_id=? and cast(discharged_at as date)=current_date").param(Tenant.id()).query(Long.class).single());
        var stays = db.sql("select admitted_at, discharged_at from admission where tenant_id=? and discharged_at is not null").param(Tenant.id())
                .query((rs, i) -> Duration.between(rs.getTimestamp(1).toLocalDateTime(), rs.getTimestamp(2).toLocalDateTime()).toMinutes() / 1440.0).list();
        out.put("alos", stays.isEmpty() ? null : Math.round(stays.stream().mapToDouble(Double::doubleValue).average().orElse(0) * 10) / 10.0);
        return out;
    }
}
