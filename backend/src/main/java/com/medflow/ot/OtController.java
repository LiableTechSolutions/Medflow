package com.medflow.ot;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.medflow.billing.BillingController;
import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import com.medflow.platform.Tenant;
import jakarta.servlet.http.HttpServletRequest;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.LocalDate;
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

/**
 * Operation Theatre: theatres, procedure catalogue and surgery cases. A case moves
 * SCHEDULED → PRE_OP → IN_OT → STARTED → ENDED → RECOVERY → DONE (or CANCELLED / POSTPONED). The WHO Surgical
 * Safety Checklist gates the flow: sign-in before the patient enters, time-out before incision, sign-out before
 * the patient leaves the theatre. Consumables are deducted from stock; billing goes to the IPD stay or a day-care invoice.
 */
@RestController
@RequestMapping("/api/v1/ot")
public class OtController {
    static final List<String> FLOW = List.of("SCHEDULED", "PRE_OP", "IN_OT", "STARTED", "ENDED", "RECOVERY", "DONE");
    static final Set<String> INACTIVE = Set.of("CANCELLED", "POSTPONED");
    static final Set<String> THEATRE_STATUS = Set.of("FREE", "IN_USE", "CLEANING", "BLOCKED");
    private static final ObjectMapper JSON = new ObjectMapper();

    private final JdbcClient db;
    private final BillingController billing;
    private final OtSettings settings;

    public OtController(JdbcClient db, BillingController billing, OtSettings settings) {
        this.db = db;
        this.billing = billing;
        this.settings = settings;
    }

    public record Theatre(Long id, String code, String name, String theatreType, String status, boolean active,
                          String dayStart, String dayEnd, String currentCase, String currentPatient) {}

    /** extras = JSON list of extra charge lines [{"name": "...", "amount": 0}]. */
    public record Procedure(Long id, String code, String name, String specialty, int durationMin, String anaesthesia,
                            BigDecimal otCharge, BigDecimal surgeonFee, BigDecimal anaesthetistFee, BigDecimal assistantFee,
                            BigDecimal taxPct, String extras, boolean active) {}

    public record OtCase(Long id, String caseNo, Long patientId, String patientName, String uhid, String gender, LocalDate dob,
                         String allergies, String bloodGroup, Long admissionId, String admNo, Long theatreId, String theatreName,
                         Long procedureId, String procedureName, Long surgeonId, String surgeonName, Long assistantId, String assistantName,
                         Long anaesthetistId, String anaesthetistName, String team, String anaesthesia, String priority,
                         LocalDateTime scheduledAt, int durationMin, String status, String preOpDiagnosis, String postOpDiagnosis,
                         String checklist, LocalDateTime wheelInAt, LocalDateTime startAt, LocalDateTime endAt, LocalDateTime wheelOutAt,
                         LocalDateTime doneAt, String findings, String procedureNotes, String implants, Integer bloodLossMl,
                         String complications, String postOpOrders, String cancelReason, boolean billed, Long invoiceId,
                         LocalDateTime createdAt, String customFields) {}

    public record Consumable(Long id, Long itemId, String name, int qty, BigDecimal rate, BigDecimal amount, LocalDateTime at) {}

    public record SaveCase(Long patientId, Long admissionId, Long theatreId, Long procedureId, String procedureName, Long surgeonId,
                           Long assistantId, Long anaesthetistId, String team, String anaesthesia, String priority,
                           LocalDateTime scheduledAt, Integer durationMin, String preOpDiagnosis) {}

    /** custom = values of the hospital's own note fields, keyed by field key. */
    public record Notes(String postOpDiagnosis, String findings, String procedureNotes, String implants, Integer bloodLossMl,
                        String complications, String postOpOrders, String team, String anaesthesia, Map<String, Object> custom) {}

    static final String PROC_COLS = "id, code, name, specialty, duration_min, anaesthesia, ot_charge, surgeon_fee, anaesthetist_fee, assistant_fee, tax_pct, extras, active";

    private static final String CASE_SELECT = """
            select c.id, c.case_no, c.patient_id, p.full_name as patient_name, p.uhid, p.gender, p.dob, p.allergies, p.blood_group,
                   c.admission_id, a.adm_no, c.theatre_id, t.name as theatre_name, c.procedure_id, c.procedure_name,
                   c.surgeon_id, s.full_name as surgeon_name, c.assistant_id, asst.full_name as assistant_name,
                   c.anaesthetist_id, an.full_name as anaesthetist_name, c.team, c.anaesthesia, c.priority, c.scheduled_at,
                   c.duration_min, c.status, c.pre_op_diagnosis, c.post_op_diagnosis, c.checklist, c.wheel_in_at, c.start_at,
                   c.end_at, c.wheel_out_at, c.done_at, c.findings, c.procedure_notes, c.implants, c.blood_loss_ml,
                   c.complications, c.post_op_orders, c.cancel_reason, c.billed, c.invoice_id, c.created_at, c.custom_fields
            from ot_case c join patient p on p.id = c.patient_id join ot_theatre t on t.id = c.theatre_id
            join doctor s on s.id = c.surgeon_id left join doctor asst on asst.id = c.assistant_id
            left join doctor an on an.id = c.anaesthetist_id left join admission a on a.id = c.admission_id
            """;

    // ---------------------------------------------------------------- theatres & procedures

    @GetMapping("/theatres")
    public List<Theatre> theatres() {
        return db.sql("""
                select t.id, t.code, t.name, t.theatre_type, t.status, t.active, t.day_start, t.day_end,
                  (select max(c.case_no) from ot_case c where c.theatre_id = t.id and c.status in ('IN_OT','STARTED','ENDED')) as current_case,
                  (select max(p.full_name) from ot_case c join patient p on p.id = c.patient_id
                     where c.theatre_id = t.id and c.status in ('IN_OT','STARTED','ENDED')) as current_patient
                from ot_theatre t where t.tenant_id=? order by t.code""").param(Tenant.id()).query(Theatre.class).list();
    }

    @PostMapping("/theatres")
    public List<Theatre> saveTheatre(@RequestBody Map<String, Object> b) {
        String code = str(b.get("code")), name = str(b.get("name"));
        if (code == null || name == null) throw bad("Code and name are required");
        String type = str(b.get("theatreType")) == null ? settings.get().theatreTypes().get(0) : str(b.get("theatreType"));
        boolean active = !Boolean.FALSE.equals(b.get("active"));
        String start = str(b.get("dayStart")) == null ? "08:00" : str(b.get("dayStart"));
        String end = str(b.get("dayEnd")) == null ? "18:00" : str(b.get("dayEnd"));
        if (!start.matches("\\d{2}:\\d{2}") || !end.matches("\\d{2}:\\d{2}") || start.compareTo(end) >= 0) throw bad("Working hours must be like 08:00 to 18:00");
        if (b.get("id") == null) {
            if (db.sql("select count(*) from ot_theatre where tenant_id=? and code=?").params(Tenant.id(), code).query(Long.class).single() > 0) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "A theatre with code " + code + " already exists");
            }
            db.sql("insert into ot_theatre (tenant_id, code, name, theatre_type, active, day_start, day_end) values (?,?,?,?,?,?,?)")
                    .params(Tenant.id(), code, name, type, active, start, end).update();
        } else {
            db.sql("update ot_theatre set code=?, name=?, theatre_type=?, active=?, day_start=?, day_end=? where tenant_id=? and id=?")
                    .params(code, name, type, active, start, end, Tenant.id(), ((Number) b.get("id")).longValue()).update();
        }
        return theatres();
    }

    @PutMapping("/theatres/{id}/status")
    public List<Theatre> theatreStatus(@PathVariable long id, @RequestBody Map<String, String> b) {
        String s = b.get("status");
        if (!THEATRE_STATUS.contains(s)) throw bad("Unknown theatre status");
        db.sql("update ot_theatre set status=? where tenant_id=? and id=?").params(s, Tenant.id(), id).update();
        return theatres();
    }

    @GetMapping("/procedures")
    public List<Procedure> procedures() {
        return db.sql("select " + PROC_COLS + " from ot_procedure where tenant_id=? order by specialty, name").param(Tenant.id()).query(Procedure.class).list();
    }

    @PostMapping("/procedures")
    public List<Procedure> saveProcedure(@RequestBody Procedure p) {
        if (blank(p.code()) || blank(p.name()) || blank(p.specialty())) throw bad("Code, name and specialty are required");
        if (p.id() == null) {
            if (db.sql("select count(*) from ot_procedure where tenant_id=? and code=?").params(Tenant.id(), p.code()).query(Long.class).single() > 0) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "A procedure with code " + p.code() + " already exists");
            }
            db.sql("""
                    insert into ot_procedure (tenant_id, code, name, specialty, duration_min, anaesthesia, ot_charge, surgeon_fee, anaesthetist_fee,
                      assistant_fee, tax_pct, extras, active) values (?,?,?,?,?,?,?,?,?,?,?,?,?)""")
                    .params(Tenant.id(), p.code().trim(), p.name().trim(), p.specialty().trim(), Math.max(5, p.durationMin()), p.anaesthesia(),
                            nz(p.otCharge()), nz(p.surgeonFee()), nz(p.anaesthetistFee()), nz(p.assistantFee()), nz(p.taxPct()), extrasJson(p.extras()), p.active()).update();
        } else {
            db.sql("""
                    update ot_procedure set code=?, name=?, specialty=?, duration_min=?, anaesthesia=?, ot_charge=?, surgeon_fee=?,
                      anaesthetist_fee=?, assistant_fee=?, tax_pct=?, extras=?, active=? where tenant_id=? and id=?""")
                    .params(p.code().trim(), p.name().trim(), p.specialty().trim(), Math.max(5, p.durationMin()), p.anaesthesia(),
                            nz(p.otCharge()), nz(p.surgeonFee()), nz(p.anaesthetistFee()), nz(p.assistantFee()), nz(p.taxPct()), extrasJson(p.extras()),
                            p.active(), Tenant.id(), p.id()).update();
        }
        return procedures();
    }

    // ---------------------------------------------------------------- cases

    /** Cases for a day (default today), or a date range; optional theatre / status / patient filters. */
    @GetMapping("/cases")
    public List<OtCase> cases(@RequestParam(required = false) LocalDate date, @RequestParam(required = false) LocalDate from,
                              @RequestParam(required = false) LocalDate to, @RequestParam(required = false) Long theatreId,
                              @RequestParam(required = false) Long patientId) {
        List<Object> params = new ArrayList<>(List.of(Tenant.id()));
        StringBuilder where = new StringBuilder(" where c.tenant_id=?");
        if (patientId != null) {
            where.append(" and c.patient_id=?");
            params.add(patientId);
        } else {
            LocalDate f = from != null ? from : date != null ? date : LocalDate.now();
            LocalDate t = to != null ? to : date != null ? date : from != null ? from : LocalDate.now();
            where.append(" and c.scheduled_at >= ? and c.scheduled_at < ?");
            params.add(f.atStartOfDay());
            params.add(t.plusDays(1).atStartOfDay());
        }
        if (theatreId != null) {
            where.append(" and c.theatre_id=?");
            params.add(theatreId);
        }
        return db.sql(CASE_SELECT + where + " order by c.scheduled_at").params(params.toArray()).query(OtCase.class).list();
    }

    public OtCase get(long id) {
        return db.sql(CASE_SELECT + " where c.tenant_id=? and c.id=?").params(Tenant.id(), id).query(OtCase.class).optional()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Surgery case not found"));
    }

    @GetMapping("/cases/{id}")
    public Map<String, Object> detail(@PathVariable long id) {
        Map<String, Object> out = new LinkedHashMap<>();
        OtCase c = get(id);
        out.put("case", c);
        out.put("checklist", checklist(c.checklist()));
        out.put("consumables", consumables(id));
        out.put("charges", charges(c));
        return out;
    }

    @PostMapping("/cases")
    @Transactional
    public Map<String, Object> create(@RequestBody SaveCase s, HttpServletRequest req) {
        if (s.patientId() == null || s.theatreId() == null || s.surgeonId() == null || s.scheduledAt() == null) {
            throw bad("Patient, theatre, surgeon and date/time are required");
        }
        Procedure proc = s.procedureId() == null ? null : procedure(s.procedureId());
        String name = !blank(s.procedureName()) ? s.procedureName().trim() : proc != null ? proc.name() : null;
        if (name == null) throw bad("Choose a procedure or type its name");
        int duration = s.durationMin() != null ? s.durationMin() : proc != null ? proc.durationMin() : 60;
        clash(null, s.theatreId(), s.surgeonId(), s.scheduledAt(), duration);
        Long admissionId = s.admissionId() != null ? s.admissionId()
                : db.sql("select max(id) from admission where tenant_id=? and patient_id=? and status='ADMITTED'")
                .params(Tenant.id(), s.patientId()).query(Long.class).optional().orElse(null);
        String caseNo = settings.nextCaseNo();
        db.sql("""
                insert into ot_case (tenant_id, case_no, patient_id, admission_id, theatre_id, procedure_id, procedure_name, surgeon_id, assistant_id,
                  anaesthetist_id, team, anaesthesia, priority, scheduled_at, duration_min, pre_op_diagnosis, checklist, created_by)
                values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""")
                .params(Tenant.id(), caseNo, s.patientId(), admissionId, s.theatreId(), s.procedureId(), name, s.surgeonId(), s.assistantId(),
                        s.anaesthetistId(), trim(s.team()), anaesthesia(s.anaesthesia(), proc), "EMERGENCY".equals(s.priority()) ? "EMERGENCY" : "ELECTIVE",
                        s.scheduledAt(), duration, trim(s.preOpDiagnosis()), "{}", user(req)).update();
        long id = db.sql("select id from ot_case where tenant_id=? and case_no=?").params(Tenant.id(), caseNo).query(Long.class).single();
        return detail(id);
    }

    /** Reschedule or change the team. A postponed case goes back to SCHEDULED. */
    @PutMapping("/cases/{id}")
    @Transactional
    public Map<String, Object> update(@PathVariable long id, @RequestBody SaveCase s) {
        OtCase c = get(id);
        if (FLOW.indexOf(c.status()) > FLOW.indexOf("PRE_OP") || "CANCELLED".equals(c.status())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "A case can only be rescheduled before it enters the theatre");
        }
        Long theatre = s.theatreId() != null ? s.theatreId() : c.theatreId();
        Long surgeon = s.surgeonId() != null ? s.surgeonId() : c.surgeonId();
        LocalDateTime at = s.scheduledAt() != null ? s.scheduledAt() : c.scheduledAt();
        int duration = s.durationMin() != null ? s.durationMin() : c.durationMin();
        clash(id, theatre, surgeon, at, duration);
        Procedure proc = s.procedureId() == null ? null : procedure(s.procedureId());
        db.sql("""
                update ot_case set theatre_id=?, surgeon_id=?, assistant_id=?, anaesthetist_id=?, team=?, anaesthesia=?, priority=?, scheduled_at=?,
                  duration_min=?, pre_op_diagnosis=?, procedure_id=coalesce(?, procedure_id), procedure_name=coalesce(?, procedure_name),
                  status=case when status='POSTPONED' then 'SCHEDULED' else status end
                where tenant_id=? and id=?""")
                .params(theatre, surgeon, s.assistantId(), s.anaesthetistId(), trim(s.team()), anaesthesia(s.anaesthesia(), proc),
                        "EMERGENCY".equals(s.priority()) ? "EMERGENCY" : "ELECTIVE", at, duration, trim(s.preOpDiagnosis()),
                        s.procedureId(), !blank(s.procedureName()) ? s.procedureName().trim() : proc != null ? proc.name() : null, Tenant.id(), id).update();
        return detail(id);
    }

    /** Merge checklist ticks (consent, fitness, nbm, siteMarked, bloodArranged, signIn, timeOut, signOut). */
    @PutMapping("/cases/{id}/checklist")
    public Map<String, Object> saveChecklist(@PathVariable long id, @RequestBody Map<String, Boolean> ticks) {
        OtCase c = get(id);
        Map<String, Boolean> cl = checklist(c.checklist());
        cl.putAll(ticks);
        try {
            db.sql("update ot_case set checklist=? where tenant_id=? and id=?").params(JSON.writeValueAsString(cl), Tenant.id(), id).update();
        } catch (Exception e) {
            throw bad("Could not save the checklist");
        }
        return detail(id);
    }

    @PutMapping("/cases/{id}/notes")
    public Map<String, Object> saveNotes(@PathVariable long id, @RequestBody Notes n) {
        get(id);
        db.sql("""
                update ot_case set post_op_diagnosis=?, findings=?, procedure_notes=?, implants=?, blood_loss_ml=?, complications=?,
                  post_op_orders=?, team=coalesce(?, team), anaesthesia=coalesce(?, anaesthesia), custom_fields=? where tenant_id=? and id=?""")
                .params(trim(n.postOpDiagnosis()), trim(n.findings()), trim(n.procedureNotes()), trim(n.implants()), n.bloodLossMl(),
                        trim(n.complications()), trim(n.postOpOrders()), trim(n.team()), trim(n.anaesthesia()), customJson(n.custom()), Tenant.id(), id).update();
        return detail(id);
    }

    /**
     * Move a case along the flow. Each step stamps its time; the WHO checklist gates entering the theatre (sign-in),
     * incision (time-out) and leaving the theatre (sign-out). CANCELLED / POSTPONED need a reason.
     */
    @PostMapping("/cases/{id}/status")
    @Transactional
    public Map<String, Object> status(@PathVariable long id, @RequestBody Map<String, String> b) {
        OtCase c = get(id);
        String to = b.get("status");
        LocalDateTime now = LocalDateTime.now();
        if (INACTIVE.contains(to)) {
            if (FLOW.indexOf(c.status()) > FLOW.indexOf("PRE_OP")) throw conflict("The patient is already in the theatre — finish the case instead");
            if (blank(b.get("reason"))) throw bad("Give a reason for " + to.toLowerCase());
            db.sql("update ot_case set status=?, cancel_reason=? where id=?").params(to, b.get("reason").trim(), id).update();
            return detail(id);
        }
        int from = FLOW.indexOf(c.status()), target = FLOW.indexOf(to);
        if (target < 0) throw bad("Unknown status");
        if (INACTIVE.contains(c.status())) throw conflict("Reschedule this case first");
        if (target != from + 1 && !(from == 0 && target == 2)) throw conflict("Next step is " + label(FLOW.get(Math.min(from + 1, FLOW.size() - 1))));
        Map<String, Boolean> cl = checklist(c.checklist());
        switch (to) {
            case "IN_OT" -> {
                gate(settings.missing("preop", cl), "before the patient enters the theatre");
                gate(settings.missing("signIn", cl), "before the patient enters the theatre");
                long busy = db.sql("select count(*) from ot_case where theatre_id=? and id<>? and status in ('IN_OT','STARTED','ENDED')")
                        .params(c.theatreId(), id).query(Long.class).single();
                if (busy > 0) throw conflict(c.theatreName() + " is still in use");
                db.sql("update ot_case set wheel_in_at=? where id=?").params(now, id).update();
                db.sql("update ot_theatre set status='IN_USE' where id=?").param(c.theatreId()).update();
            }
            case "STARTED" -> {
                gate(settings.missing("timeOut", cl), "before incision");
                db.sql("update ot_case set start_at=? where id=?").params(now, id).update();
            }
            case "ENDED" -> db.sql("update ot_case set end_at=? where id=?").params(now, id).update();
            case "RECOVERY" -> {
                gate(settings.missing("signOut", cl), "before the patient leaves the theatre");
                db.sql("update ot_case set wheel_out_at=? where id=?").params(now, id).update();
                db.sql("update ot_theatre set status='CLEANING' where id=?").param(c.theatreId()).update();
            }
            case "DONE" -> db.sql("update ot_case set done_at=? where id=?").params(now, id).update();
            default -> { }
        }
        db.sql("update ot_case set status=? where id=?").params(to, id).update();
        return detail(id);
    }

    // ---------------------------------------------------------------- consumables

    /** In-stock items for the consumables picker (OT consumables, implants and injections first). */
    @GetMapping("/items")
    public List<Map<String, Object>> items() {
        return db.sql("""
                select id, sku, name, category, batch, qty, mrp from inventory_item where tenant_id=? and qty > 0
                order by case when category in ('OT consumable','Implant') then 0 when category in ('Injection','Consumable') then 1 else 2 end, name""")
                .param(Tenant.id()).query().listOfRows();
    }

    /** Add a consumable or implant. With itemId the rate comes from stock and the quantity is deducted. */
    @PostMapping("/cases/{id}/consumables")
    @Transactional
    public Map<String, Object> addConsumable(@PathVariable long id, @RequestBody Map<String, Object> b, HttpServletRequest req) {
        OtCase c = get(id);
        if (c.billed()) throw conflict("This case is already billed");
        int qty = b.get("qty") == null ? 1 : ((Number) b.get("qty")).intValue();
        if (qty <= 0) throw bad("Quantity must be at least 1");
        Long itemId = b.get("itemId") == null ? null : ((Number) b.get("itemId")).longValue();
        String name;
        BigDecimal rate;
        if (itemId != null) {
            Map<String, Object> item = db.sql("select name, qty, mrp from inventory_item where tenant_id=? and id=?").params(Tenant.id(), itemId)
                    .query().listOfRows().stream().findFirst().orElseThrow(() -> bad("Item not found"));
            int stock = ((Number) item.get("qty")).intValue();
            if (stock < qty) throw conflict("Only " + stock + " in stock");
            name = (String) item.get("name");
            rate = (BigDecimal) item.get("mrp");
            db.sql("update inventory_item set qty = qty - ? where tenant_id=? and id=?").params(qty, Tenant.id(), itemId).update();
            db.sql("insert into stock_txn (tenant_id, item_id, txn_type, qty, ref, user_name) values (?,?,?,?,?,?)")
                    .params(Tenant.id(), itemId, "OT", -qty, c.caseNo(), user(req)).update();
        } else {
            name = str(b.get("name"));
            if (name == null) throw bad("Choose an item or type a name");
            rate = b.get("rate") == null ? BigDecimal.ZERO : new BigDecimal(b.get("rate").toString());
        }
        db.sql("insert into ot_consumable (case_id, item_id, name, qty, rate, amount) values (?,?,?,?,?,?)")
                .params(id, itemId, name, qty, rate, rate.multiply(BigDecimal.valueOf(qty))).update();
        return detail(id);
    }

    @DeleteMapping("/cases/{id}/consumables/{cid}")
    @Transactional
    public Map<String, Object> removeConsumable(@PathVariable long id, @PathVariable long cid, HttpServletRequest req) {
        OtCase c = get(id);
        if (c.billed()) throw conflict("This case is already billed");
        Consumable x = db.sql("select id, item_id, name, qty, rate, amount, at from ot_consumable where id=? and case_id=?").params(cid, id)
                .query(Consumable.class).optional().orElseThrow(() -> bad("Line not found"));
        if (x.itemId() != null) {
            db.sql("update inventory_item set qty = qty + ? where tenant_id=? and id=?").params(x.qty(), Tenant.id(), x.itemId()).update();
            db.sql("insert into stock_txn (tenant_id, item_id, txn_type, qty, ref, user_name) values (?,?,?,?,?,?)")
                    .params(Tenant.id(), x.itemId(), "OT", x.qty(), c.caseNo() + " (returned)", user(req)).update();
        }
        db.sql("delete from ot_consumable where id=?").param(cid).update();
        return detail(id);
    }

    // ---------------------------------------------------------------- billing

    /** Post OT, surgeon, anaesthetist and consumable charges: to the IPD stay when admitted, otherwise a day-care invoice. */
    @PostMapping("/cases/{id}/bill")
    @Transactional
    public Map<String, Object> bill(@PathVariable long id) {
        OtCase c = get(id);
        if (c.billed()) throw conflict("This case is already billed");
        if (FLOW.indexOf(c.status()) < FLOW.indexOf("ENDED")) throw conflict("Bill the case after the surgery has ended");
        List<Map<String, Object>> lines = charges(c);
        String admStatus = c.admissionId() == null ? null
                : db.sql("select status from admission where id=?").param(c.admissionId()).query(String.class).optional().orElse(null);
        if ("ADMITTED".equals(admStatus)) {
            // IPD charges carry no separate tax, so tax is included in the line amount.
            for (Map<String, Object> l : lines) {
                BigDecimal tax = (BigDecimal) l.get("tax");
                String desc = (String) l.get("description") + (tax.signum() > 0 ? " (incl. tax " + ((BigDecimal) l.get("taxPct")).stripTrailingZeros().toPlainString() + "%)" : "");
                BigDecimal total = ((BigDecimal) l.get("amount")).add(tax);
                int qty = (Integer) l.get("qty");
                db.sql("insert into admission_charge (admission_id, description, qty, rate, amount, category) values (?,?,?,?,?,?)")
                        .params(c.admissionId(), desc, qty, total.divide(BigDecimal.valueOf(qty), 2, java.math.RoundingMode.HALF_UP), total, "OT").update();
            }
            db.sql("update ot_case set billed=true where id=?").param(id).update();
        } else {
            List<BillingController.Item> items = lines.stream().map(l -> new BillingController.Item(null, (String) l.get("description"),
                    (Integer) l.get("qty"), (BigDecimal) l.get("rate"), (BigDecimal) l.get("taxPct"), (BigDecimal) l.get("amount"))).toList();
            if (items.isEmpty()) throw conflict("Nothing to bill — add charges to the procedure or consumables");
            var inv = billing.create(new BillingController.NewInvoice(c.patientId(), items, BigDecimal.ZERO, null, "CASH"));
            db.sql("update ot_case set billed=true, invoice_id=? where id=?").params(inv.invoice().id(), id).update();
        }
        return detail(id);
    }

    // ---------------------------------------------------------------- dashboard

    @GetMapping("/dashboard")
    public Map<String, Object> dashboard() {
        String t = Tenant.id();
        LocalDateTime dayStart = LocalDate.now().atStartOfDay(), monthAgo = LocalDate.now().minusDays(30).atStartOfDay();
        List<OtCase> today = cases(LocalDate.now(), null, null, null, null);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("today", today.size());
        out.put("done", today.stream().filter(c -> "DONE".equals(c.status()) || "RECOVERY".equals(c.status())).count());
        out.put("inProgress", today.stream().filter(c -> Set.of("IN_OT", "STARTED", "ENDED").contains(c.status())).count());
        out.put("waiting", today.stream().filter(c -> Set.of("SCHEDULED", "PRE_OP").contains(c.status())).count());
        out.put("emergencies", today.stream().filter(c -> "EMERGENCY".equals(c.priority()) && !INACTIVE.contains(c.status())).count());
        out.put("unbilled", db.sql("select count(*) from ot_case where tenant_id=? and billed=false and status in ('ENDED','RECOVERY','DONE')")
                .param(t).query(Long.class).single());
        // Theatre usage today: minutes in theatre (wheel-in → wheel-out, or now if still inside) over that theatre's working hours.
        List<Map<String, Object>> usage = new ArrayList<>();
        for (Theatre th : theatres()) {
            long mins = 0;
            for (OtCase c : today) {
                if (!c.theatreId().equals(th.id()) || c.wheelInAt() == null) continue;
                LocalDateTime end = c.wheelOutAt() != null ? c.wheelOutAt() : LocalDateTime.now();
                mins += Math.max(0, Duration.between(c.wheelInAt(), end).toMinutes());
            }
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("theatre", th.name());
            m.put("status", th.status());
            m.put("minutes", mins);
            long hours = Math.max(60, Duration.between(java.time.LocalTime.parse(th.dayStart()), java.time.LocalTime.parse(th.dayEnd())).toMinutes());
            m.put("workingMinutes", hours);
            m.put("utilisation", Math.min(100, Math.round(mins * 100.0 / hours)));
            m.put("cases", today.stream().filter(c -> c.theatreId().equals(th.id()) && !INACTIVE.contains(c.status())).count());
            usage.add(m);
        }
        out.put("theatres", usage);
        // Start delays and cancellations over the last 30 days.
        List<Long> delays = new ArrayList<>();
        db.sql("select scheduled_at, start_at from ot_case where tenant_id=? and start_at is not null and scheduled_at >= ?").params(t, monthAgo)
                .query((rs, i) -> delays.add(Math.max(0, Duration.between(rs.getTimestamp(1).toLocalDateTime(), rs.getTimestamp(2).toLocalDateTime()).toMinutes())))
                .list();
        out.put("avgStartDelayMin", delays.isEmpty() ? null : Math.round(delays.stream().mapToLong(Long::longValue).average().orElse(0)));
        out.put("cancelled30d", db.sql("select count(*) from ot_case where tenant_id=? and status in ('CANCELLED','POSTPONED') and scheduled_at >= ?")
                .params(t, monthAgo).query(Long.class).single());
        out.put("bySurgeon", db.sql("""
                select d.full_name as label, count(*) as "value" from ot_case c join doctor d on d.id = c.surgeon_id
                where c.tenant_id=? and c.scheduled_at >= ? and c.status not in ('CANCELLED','POSTPONED')
                group by d.full_name order by count(*) desc""").params(t, monthAgo).query().listOfRows());
        out.put("since", dayStart);
        return out;
    }

    // ---------------------------------------------------------------- helpers

    private List<Consumable> consumables(long caseId) {
        return db.sql("select id, item_id, name, qty, rate, amount, at from ot_consumable where case_id=? order by id").param(caseId)
                .query(Consumable.class).list();
    }

    /** Lines that billing will post, so the screen can show them before billing. */
    private List<Map<String, Object>> charges(OtCase c) {
        List<Map<String, Object>> out = new ArrayList<>();
        Procedure p = c.procedureId() == null ? null : procedure(c.procedureId());
        if (p != null) {
            BigDecimal tax = nz(p.taxPct());
            line(out, "OT charges — " + c.procedureName() + " (" + c.theatreName() + ")", 1, p.otCharge(), tax);
            line(out, "Surgeon fee — " + c.surgeonName(), 1, p.surgeonFee(), tax);
            if (c.assistantId() != null) line(out, "Assistant surgeon fee — " + c.assistantName(), 1, p.assistantFee(), tax);
            if (c.anaesthetistId() != null) line(out, "Anaesthetist fee — " + c.anaesthetistName(), 1, p.anaesthetistFee(), tax);
            for (Map<String, Object> x : extras(p.extras())) {
                line(out, String.valueOf(x.get("name")), 1, new BigDecimal(String.valueOf(x.getOrDefault("amount", "0"))), tax);
            }
        }
        // Consumables are charged at MRP, which already includes tax.
        for (Consumable x : consumables(c.id())) line(out, "OT consumable — " + x.name(), x.qty(), x.rate(), BigDecimal.ZERO);
        return out;
    }

    private static void line(List<Map<String, Object>> out, String description, int qty, BigDecimal rate, BigDecimal taxPct) {
        if (rate == null || rate.signum() <= 0) return;
        BigDecimal amount = rate.multiply(BigDecimal.valueOf(qty));
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("description", description);
        m.put("qty", qty);
        m.put("rate", rate);
        m.put("amount", amount);
        m.put("taxPct", taxPct);
        m.put("tax", amount.multiply(taxPct).divide(BigDecimal.valueOf(100), 2, java.math.RoundingMode.HALF_UP));
        out.add(m);
    }

    static List<Map<String, Object>> extras(String json) {
        try {
            return json == null || json.isBlank() ? List.of() : JSON.readValue(json, new TypeReference<List<Map<String, Object>>>() {});
        } catch (Exception e) {
            return List.of();
        }
    }

    private static String extrasJson(String raw) {
        List<Map<String, Object>> clean = new ArrayList<>();
        for (Map<String, Object> x : extras(raw)) {
            String name = str(x.get("name"));
            if (name == null) continue;
            BigDecimal amount;
            try { amount = new BigDecimal(String.valueOf(x.getOrDefault("amount", "0"))); } catch (Exception e) { throw bad("Extra charge amounts must be numbers"); }
            if (amount.signum() < 0) throw bad("Extra charge amounts can't be negative");
            clean.add(Map.of("name", name, "amount", amount));
        }
        try { return clean.isEmpty() ? null : JSON.writeValueAsString(clean); } catch (Exception e) { return null; }
    }

    private static String customJson(Map<String, Object> custom) {
        if (custom == null) return null;
        Map<String, Object> clean = new LinkedHashMap<>();
        custom.forEach((k, v) -> { if (v != null && !String.valueOf(v).isBlank()) clean.put(k, v); });
        try { return clean.isEmpty() ? null : JSON.writeValueAsString(clean); } catch (Exception e) { return null; }
    }

    private static void gate(List<String> missing, String when) {
        if (missing.isEmpty()) return;
        throw conflict("Complete the checklist " + when + ": " + String.join("; ", missing.subList(0, Math.min(3, missing.size())))
                + (missing.size() > 3 ? " and " + (missing.size() - 3) + " more" : ""));
    }

    private Procedure procedure(long id) {
        return db.sql("select " + PROC_COLS + " from ot_procedure where tenant_id=? and id=?").params(Tenant.id(), id).query(Procedure.class).optional()
                .orElseThrow(() -> bad("Procedure not found"));
    }

    /** No double-booking of a theatre or a surgeon (cancelled and postponed cases don't count). */
    private void clash(Long self, long theatreId, long surgeonId, LocalDateTime at, int duration) {
        LocalDateTime end = at.plusMinutes(duration);
        for (OtCase o : db.sql(CASE_SELECT + " where c.tenant_id=? and c.status not in ('CANCELLED','POSTPONED') and c.scheduled_at < ? and c.scheduled_at > ?")
                .params(Tenant.id(), end, at.minusHours(24)).query(OtCase.class).list()) {
            if (o.id().equals(self)) continue;
            LocalDateTime oEnd = o.scheduledAt().plusMinutes(o.durationMin());
            if (!oEnd.isAfter(at)) continue;
            if (o.theatreId() == theatreId) throw conflict(o.theatreName() + " is booked " + hhmm(o.scheduledAt()) + "–" + hhmm(oEnd) + " (" + o.caseNo() + ", " + o.procedureName() + ")");
            if (o.surgeonId() == surgeonId) throw conflict(o.surgeonName() + " is operating " + hhmm(o.scheduledAt()) + "–" + hhmm(oEnd) + " (" + o.caseNo() + ")");
        }
    }

    static Map<String, Boolean> checklist(String json) {
        try {
            return json == null || json.isBlank() ? new LinkedHashMap<>() : new LinkedHashMap<>(JSON.readValue(json, new TypeReference<Map<String, Boolean>>() {}));
        } catch (Exception e) {
            return new LinkedHashMap<>();
        }
    }

    private static String anaesthesia(String chosen, Procedure p) {
        return !blank(chosen) ? chosen : p != null ? p.anaesthesia() : null;
    }

    private static boolean yes(Map<String, Boolean> m, String k) {
        return Boolean.TRUE.equals(m.get(k));
    }

    private static String label(String status) {
        return Map.of("PRE_OP", "Pre-op", "IN_OT", "Into theatre", "STARTED", "Surgery started", "ENDED", "Surgery ended",
                "RECOVERY", "Out to recovery", "DONE", "Done").getOrDefault(status, status);
    }

    private static String hhmm(LocalDateTime t) {
        return String.format("%02d:%02d", t.getHour(), t.getMinute());
    }

    private static String user(HttpServletRequest req) {
        AuthController.User u = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        return u == null ? null : u.fullName();
    }

    private static BigDecimal nz(BigDecimal b) {
        return b == null ? BigDecimal.ZERO : b;
    }

    private static boolean blank(String s) {
        return s == null || s.isBlank();
    }

    private static String trim(String s) {
        return blank(s) ? null : s.trim();
    }

    private static String str(Object o) {
        return o == null || o.toString().isBlank() ? null : o.toString().trim();
    }

    private static ResponseStatusException bad(String m) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, m);
    }

    private static ResponseStatusException conflict(String m) {
        return new ResponseStatusException(HttpStatus.CONFLICT, m);
    }
}
