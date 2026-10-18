package com.medflow.insurance;

import com.medflow.platform.Numbers;
import com.medflow.platform.Tenant;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Insurance & TPA: payers, pre-authorisation, claim submission, queries and settlement tracking. */
@RestController
@RequestMapping("/api/v1/insurance")
public class InsuranceController {
    public static final List<String> FLOW = List.of("PREAUTH_PENDING", "PREAUTH_APPROVED", "SUBMITTED", "QUERY", "APPROVED", "SETTLED", "REJECTED");
    private final JdbcClient db;

    public InsuranceController(JdbcClient db) {
        this.db = db;
    }

    public record Insurer(Long id, String name, String kind, String contact, String phone, String email, boolean active) {}

    public record Claim(Long id, String claimNo, Long patientId, String patientName, String uhid, Long insurerId, String insurerName, String insurerKind,
                        String policyNo, String memberId, Long admissionId, String admNo, Long invoiceId, String invoiceNo, String claimType, String status,
                        BigDecimal preauthAmount, BigDecimal approvedAmount, BigDecimal claimedAmount, BigDecimal settledAmount, String notes,
                        LocalDateTime createdAt, LocalDateTime updatedAt) {}

    @GetMapping("/insurers")
    public List<Insurer> insurers() {
        return db.sql("select id, name, kind, contact, phone, email, active from insurer where tenant_id=? order by name").param(Tenant.id()).query(Insurer.class).list();
    }

    @PostMapping("/insurers")
    public List<Insurer> saveInsurer(@RequestBody Insurer i) {
        if (i.name() == null || i.name().isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Name is required");
        if (i.id() == null) {
            db.sql("insert into insurer (tenant_id, name, kind, contact, phone, email) values (?,?,?,?,?,?)")
                    .params(Tenant.id(), i.name().trim(), i.kind() == null ? "INSURER" : i.kind(), i.contact(), i.phone(), i.email()).update();
        } else {
            db.sql("update insurer set name=?, kind=?, contact=?, phone=?, email=?, active=? where tenant_id=? and id=?")
                    .params(i.name().trim(), i.kind(), i.contact(), i.phone(), i.email(), i.active(), Tenant.id(), i.id()).update();
        }
        return insurers();
    }

    @GetMapping("/claims")
    public List<Claim> claims() {
        return db.sql("""
                select c.id, c.claim_no, c.patient_id, p.full_name, p.uhid, c.insurer_id, i.name, i.kind, c.policy_no, c.member_id,
                       c.admission_id, a.adm_no, c.invoice_id, v.invoice_no, c.claim_type, c.status, c.preauth_amount, c.approved_amount,
                       c.claimed_amount, c.settled_amount, c.notes, c.created_at, c.updated_at
                from insurance_claim c join patient p on p.id = c.patient_id join insurer i on i.id = c.insurer_id
                left join admission a on a.id = c.admission_id left join invoice v on v.id = c.invoice_id
                where c.tenant_id=? order by c.id desc""").param(Tenant.id())
                .query((rs, n) -> new Claim(rs.getLong(1), rs.getString(2), rs.getLong(3), rs.getString(4), rs.getString(5), rs.getLong(6), rs.getString(7),
                        rs.getString(8), rs.getString(9), rs.getString(10), (Long) rs.getObject(11, Long.class), rs.getString(12),
                        (Long) rs.getObject(13, Long.class), rs.getString(14), rs.getString(15), rs.getString(16), rs.getBigDecimal(17),
                        rs.getBigDecimal(18), rs.getBigDecimal(19), rs.getBigDecimal(20), rs.getString(21),
                        rs.getTimestamp(22).toLocalDateTime(), rs.getTimestamp(23).toLocalDateTime())).list();
    }

    @PostMapping("/claims")
    public List<Claim> create(@RequestBody Map<String, Object> b) {
        if (b.get("patientId") == null || b.get("insurerId") == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Patient and payer are required");
        String no = Numbers.next(db, "insurance_claim", "CLM");
        String type = "REIMBURSEMENT".equals(b.get("claimType")) ? "REIMBURSEMENT" : "CASHLESS";
        db.sql("""
                insert into insurance_claim (tenant_id, claim_no, patient_id, insurer_id, policy_no, member_id, admission_id, invoice_id, claim_type, status,
                  preauth_amount, claimed_amount, notes) values (?,?,?,?,?,?,?,?,?,?,?,?,?)""")
                .params(Tenant.id(), no, l(b.get("patientId")), l(b.get("insurerId")), b.get("policyNo"), b.get("memberId"), l(b.get("admissionId")),
                        l(b.get("invoiceId")), type, "CASHLESS".equals(type) ? "PREAUTH_PENDING" : "SUBMITTED", d(b.get("preauthAmount")),
                        d(b.get("claimedAmount")), b.get("notes")).update();
        return claims();
    }

    /** Move a claim along the workflow and record amounts (approved, claimed, settled) and notes. */
    @PutMapping("/claims/{id}")
    public List<Claim> update(@PathVariable long id, @RequestBody Map<String, Object> b) {
        String status = (String) b.get("status");
        if (status != null && !FLOW.contains(status)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown status");
        db.sql("""
                update insurance_claim set status=coalesce(?, status), approved_amount=coalesce(?, approved_amount), claimed_amount=coalesce(?, claimed_amount),
                  settled_amount=coalesce(?, settled_amount), invoice_id=coalesce(?, invoice_id), notes=coalesce(?, notes), updated_at=current_timestamp
                where tenant_id=? and id=?""")
                .params(status, dn(b.get("approvedAmount")), dn(b.get("claimedAmount")), dn(b.get("settledAmount")), l(b.get("invoiceId")),
                        b.get("notes"), Tenant.id(), id).update();
        return claims();
    }

    @GetMapping("/dashboard")
    public Map<String, Object> dashboard() {
        List<Claim> all = claims();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("open", all.stream().filter(c -> !Set.of("SETTLED", "REJECTED").contains(c.status())).count());
        out.put("preauthPending", all.stream().filter(c -> "PREAUTH_PENDING".equals(c.status())).count());
        out.put("queries", all.stream().filter(c -> "QUERY".equals(c.status())).count());
        out.put("receivable", all.stream().filter(c -> Set.of("SUBMITTED", "QUERY", "APPROVED").contains(c.status()))
                .map(c -> c.approvedAmount().signum() > 0 ? c.approvedAmount() : c.claimedAmount()).reduce(BigDecimal.ZERO, BigDecimal::add));
        out.put("settled", all.stream().map(Claim::settledAmount).reduce(BigDecimal.ZERO, BigDecimal::add));
        BigDecimal claimed = all.stream().filter(c -> "SETTLED".equals(c.status())).map(Claim::claimedAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal settled = all.stream().filter(c -> "SETTLED".equals(c.status())).map(Claim::settledAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
        out.put("deductions", claimed.subtract(settled));
        out.put("byStatus", FLOW.stream().map(s -> Map.of("status", s, "count", all.stream().filter(c -> c.status().equals(s)).count())).toList());
        return out;
    }

    private static Long l(Object o) {
        return o == null || o.toString().isBlank() ? null : Long.valueOf(o.toString());
    }

    private static BigDecimal d(Object o) {
        return o == null || o.toString().isBlank() ? BigDecimal.ZERO : new BigDecimal(o.toString());
    }

    private static BigDecimal dn(Object o) {
        return o == null || o.toString().isBlank() ? null : new BigDecimal(o.toString());
    }
}
