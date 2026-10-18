package com.medflow.hr;

import com.medflow.platform.Tenant;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Staff directory, shifts, weekly roster, attendance, leave and doctor revenue-share payouts. */
@RestController
@RequestMapping("/api/v1/hr")
public class HrController {
    private static final Set<String> ATTENDANCE = Set.of("PRESENT", "ABSENT", "LEAVE", "HALF_DAY");
    private final JdbcClient db;

    public HrController(JdbcClient db) {
        this.db = db;
    }

    public record Staff(Long id, String empCode, String fullName, String designation, String department, String phone, String email,
                        LocalDate joinDate, BigDecimal salary, boolean active) {}

    public record Shift(Long id, String code, String name, String startTime, String endTime, String color) {}

    public record Leave(Long id, Long staffId, String staffName, LocalDate fromDate, LocalDate toDate, String leaveType, String reason, String status) {}

    @GetMapping("/staff")
    public List<Staff> staff() {
        return db.sql("select id, emp_code, full_name, designation, department, phone, email, join_date, salary, active from staff where tenant_id=? order by emp_code")
                .param(Tenant.id()).query(Staff.class).list();
    }

    @PostMapping("/staff")
    public List<Staff> saveStaff(@RequestBody Staff s) {
        if (s.fullName() == null || s.fullName().isBlank() || s.designation() == null || s.department() == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Name, designation and department are required");
        }
        if (s.id() == null) {
            long n = db.sql("select count(*)+1 from staff where tenant_id=?").param(Tenant.id()).query(Long.class).single();
            db.sql("insert into staff (tenant_id, emp_code, full_name, designation, department, phone, email, join_date, salary) values (?,?,?,?,?,?,?,?,?)")
                    .params(Tenant.id(), s.empCode() == null || s.empCode().isBlank() ? "EMP-" + String.format("%03d", n) : s.empCode(), s.fullName().trim(),
                            s.designation(), s.department(), s.phone(), s.email(), s.joinDate(), s.salary() == null ? BigDecimal.ZERO : s.salary()).update();
        } else {
            db.sql("update staff set full_name=?, designation=?, department=?, phone=?, email=?, join_date=?, salary=?, active=? where tenant_id=? and id=?")
                    .params(s.fullName().trim(), s.designation(), s.department(), s.phone(), s.email(), s.joinDate(), s.salary(), s.active(), Tenant.id(), s.id()).update();
        }
        return staff();
    }

    @GetMapping("/shifts")
    public List<Shift> shifts() {
        return db.sql("select id, code, name, start_time, end_time, color from shift_def where tenant_id=? order by start_time").param(Tenant.id()).query(Shift.class).list();
    }

    @PostMapping("/shifts")
    public List<Shift> saveShift(@RequestBody Shift s) {
        if (s.id() == null) {
            db.sql("insert into shift_def (tenant_id, code, name, start_time, end_time, color) values (?,?,?,?,?,?)")
                    .params(Tenant.id(), s.code(), s.name(), s.startTime(), s.endTime(), s.color() == null ? "#0f766e" : s.color()).update();
        } else {
            db.sql("update shift_def set code=?, name=?, start_time=?, end_time=?, color=? where tenant_id=? and id=?")
                    .params(s.code(), s.name(), s.startTime(), s.endTime(), s.color(), Tenant.id(), s.id()).update();
        }
        return shifts();
    }

    /** Roster for a 7-day week starting at {@code from}: rows of staff × days with the shift id (or null = off). */
    @GetMapping("/roster")
    public Map<String, Object> roster(@RequestParam(required = false) LocalDate from) {
        LocalDate start = from == null ? LocalDate.now() : from;
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("from", start);
        out.put("shifts", shifts());
        out.put("staff", staff().stream().filter(Staff::active).toList());
        out.put("entries", db.sql("select staff_id, duty_date, shift_id from roster where tenant_id=? and duty_date between ? and ?")
                .params(Tenant.id(), start, start.plusDays(6)).query().listOfRows());
        return out;
    }

    @PutMapping("/roster")
    @Transactional
    public Map<String, Object> setRoster(@RequestBody Map<String, Object> body) {
        long staffId = Long.parseLong(body.get("staffId").toString());
        LocalDate day = LocalDate.parse(body.get("date").toString());
        Object shift = body.get("shiftId");
        db.sql("delete from roster where tenant_id=? and staff_id=? and duty_date=?").params(Tenant.id(), staffId, day).update();
        if (shift != null && !shift.toString().isBlank()) {
            db.sql("insert into roster (tenant_id, staff_id, duty_date, shift_id) values (?,?,?,?)").params(Tenant.id(), staffId, day, Long.valueOf(shift.toString())).update();
        }
        return Map.of("ok", true);
    }

    @PostMapping("/roster/copy-week")
    @Transactional
    public Map<String, Object> copyWeek(@RequestBody Map<String, String> body) {
        LocalDate from = LocalDate.parse(body.get("from"));
        var rows = db.sql("select staff_id, duty_date, shift_id from roster where tenant_id=? and duty_date between ? and ?")
                .params(Tenant.id(), from, from.plusDays(6)).query().listOfRows();
        int n = 0;
        for (var r : rows) {
            LocalDate d = ((java.sql.Date) r.get("duty_date")).toLocalDate().plusDays(7);
            db.sql("delete from roster where tenant_id=? and staff_id=? and duty_date=?").params(Tenant.id(), r.get("staff_id"), d).update();
            db.sql("insert into roster (tenant_id, staff_id, duty_date, shift_id) values (?,?,?,?)").params(Tenant.id(), r.get("staff_id"), d, r.get("shift_id")).update();
            n++;
        }
        return Map.of("copied", n);
    }

    @GetMapping("/attendance")
    public List<Map<String, Object>> attendance(@RequestParam(required = false) LocalDate date) {
        LocalDate d = date == null ? LocalDate.now() : date;
        return db.sql("""
                select s.id as staff_id, s.emp_code, s.full_name, s.designation, s.department, a.status, a.check_in, a.check_out,
                       sh.name as shift_name, sh.start_time, sh.end_time
                from staff s left join attendance a on a.staff_id = s.id and a.att_date = ?
                left join roster r on r.staff_id = s.id and r.duty_date = ? left join shift_def sh on sh.id = r.shift_id
                where s.tenant_id=? and s.active = true order by s.emp_code""").params(d, d, Tenant.id()).query().listOfRows();
    }

    @PutMapping("/attendance")
    @Transactional
    public List<Map<String, Object>> mark(@RequestBody Map<String, String> body) {
        String status = body.get("status");
        if (!ATTENDANCE.contains(status)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown status");
        long staffId = Long.parseLong(body.get("staffId"));
        LocalDate d = body.get("date") == null ? LocalDate.now() : LocalDate.parse(body.get("date"));
        db.sql("delete from attendance where tenant_id=? and staff_id=? and att_date=?").params(Tenant.id(), staffId, d).update();
        db.sql("insert into attendance (tenant_id, staff_id, att_date, status, check_in, check_out) values (?,?,?,?,?,?)")
                .params(Tenant.id(), staffId, d, status, body.get("checkIn"), body.get("checkOut")).update();
        return attendance(d);
    }

    @GetMapping("/leaves")
    public List<Leave> leaves() {
        return db.sql("""
                select l.id, l.staff_id, s.full_name as staff_name, l.from_date, l.to_date, l.leave_type, l.reason, l.status
                from leave_request l join staff s on s.id = l.staff_id where l.tenant_id=? order by l.id desc""").param(Tenant.id()).query(Leave.class).list();
    }

    @PostMapping("/leaves")
    public List<Leave> applyLeave(@RequestBody Leave l) {
        if (l.staffId() == null || l.fromDate() == null || l.toDate() == null || l.toDate().isBefore(l.fromDate())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Staff and a valid date range are required");
        }
        db.sql("insert into leave_request (tenant_id, staff_id, from_date, to_date, leave_type, reason) values (?,?,?,?,?,?)")
                .params(Tenant.id(), l.staffId(), l.fromDate(), l.toDate(), l.leaveType() == null ? "CASUAL" : l.leaveType(), l.reason()).update();
        return leaves();
    }

    @PutMapping("/leaves/{id}")
    @Transactional
    public List<Leave> decide(@PathVariable long id, @RequestBody Map<String, String> body) {
        String s = body.get("status");
        if (!Set.of("APPROVED", "REJECTED").contains(s)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown status");
        db.sql("update leave_request set status=? where tenant_id=? and id=? and status='PENDING'").params(s, Tenant.id(), id).update();
        if ("APPROVED".equals(s)) {
            Leave l = leaves().stream().filter(x -> x.id() == id).findFirst().orElseThrow();
            for (LocalDate d = l.fromDate(); !d.isAfter(l.toDate()); d = d.plusDays(1)) {
                db.sql("delete from roster where tenant_id=? and staff_id=? and duty_date=?").params(Tenant.id(), l.staffId(), d).update();
            }
        }
        return leaves();
    }

    /** Doctor payouts: completed consultations × fee × revenue share for the period. */
    @GetMapping("/payouts")
    public List<Map<String, Object>> payouts(@RequestParam(required = false) LocalDate from, @RequestParam(required = false) LocalDate to) {
        LocalDate f = from == null ? LocalDate.now().withDayOfMonth(1) : from;
        LocalDate t = to == null ? LocalDate.now() : to;
        return db.sql("""
                select d.id, d.full_name, d.specialty, d.fee, d.revenue_share,
                  (select count(*) from appointment a where a.doctor_id = d.id and a.status = 'COMPLETED' and a.appt_date between ? and ?) as consultations,
                  (select count(*) from admission x where x.doctor_id = d.id and x.admitted_at >= ?) as admissions
                from doctor d where d.tenant_id=? order by d.full_name""").params(f, t, f.atStartOfDay(), Tenant.id()).query().listOfRows()
                .stream().map(r -> {
                    Map<String, Object> m = new LinkedHashMap<>(r);
                    BigDecimal gross = ((BigDecimal) r.get("fee")).multiply(BigDecimal.valueOf(((Number) r.get("consultations")).longValue()));
                    m.put("gross", gross);
                    m.put("payout", gross.multiply((BigDecimal) r.get("revenue_share")).divide(BigDecimal.valueOf(100), 2, RoundingMode.HALF_UP));
                    return m;
                }).toList();
    }

    @PutMapping("/payouts/{doctorId}/share")
    public Map<String, Object> share(@PathVariable long doctorId, @RequestBody Map<String, Object> body) {
        BigDecimal pct = new BigDecimal(body.get("share").toString());
        if (pct.signum() < 0 || pct.compareTo(BigDecimal.valueOf(100)) > 0) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Share must be 0-100");
        db.sql("update doctor set revenue_share=? where tenant_id=? and id=?").params(pct, Tenant.id(), doctorId).update();
        return Map.of("ok", true);
    }

    @GetMapping("/dashboard")
    public Map<String, Object> dashboard() {
        var today = attendance(LocalDate.now());
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("staff", today.size());
        out.put("present", today.stream().filter(r -> "PRESENT".equals(r.get("status")) || "HALF_DAY".equals(r.get("status"))).count());
        out.put("onLeave", today.stream().filter(r -> "LEAVE".equals(r.get("status"))).count());
        out.put("absent", today.stream().filter(r -> "ABSENT".equals(r.get("status"))).count());
        out.put("unmarked", today.stream().filter(r -> r.get("status") == null).count());
        out.put("pendingLeaves", leaves().stream().filter(l -> "PENDING".equals(l.status())).count());
        out.put("payroll", staff().stream().filter(Staff::active).map(Staff::salary).reduce(BigDecimal.ZERO, BigDecimal::add));
        return out;
    }
}
