package com.medflow.crm;

import com.medflow.platform.Tenant;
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
 * Patient engagement: audience-based campaigns, automatic reminders and NPS feedback.
 * Messages are written to an outbox (crm_message, status QUEUED); delivery needs an SMS / WhatsApp / email gateway.
 */
@RestController
@RequestMapping("/api/v1/crm")
public class CrmController {
    private static final Set<String> CHANNELS = Set.of("SMS", "WHATSAPP", "EMAIL");
    public static final Map<String, String> AUDIENCES = new LinkedHashMap<>();
    static {
        AUDIENCES.put("ALL", "All patients with a mobile number");
        AUDIENCES.put("INACTIVE_90", "No visit in the last 90 days");
        AUDIENCES.put("BIRTHDAY_MONTH", "Birthday this month");
        AUDIENCES.put("FOLLOW_UP_DUE", "Follow-up due in the next 7 days");
        AUDIENCES.put("ABNORMAL_LAB", "Abnormal lab result in last 30 days");
        AUDIENCES.put("SENIOR", "Age 60 and above");
        AUDIENCES.put("DETRACTORS", "Gave feedback score 0-6");
    }

    private final JdbcClient db;

    public CrmController(JdbcClient db) {
        this.db = db;
    }

    public record Campaign(Long id, String name, String channel, String audience, String message, String status, int recipients,
                           LocalDateTime sentAt, LocalDateTime createdAt) {}

    public record Recipient(Long patientId, String fullName, String phone, String email) {}

    @GetMapping("/audiences")
    public List<Map<String, Object>> audiences() {
        List<Map<String, Object>> out = new ArrayList<>();
        AUDIENCES.forEach((k, v) -> out.add(Map.of("key", k, "label", v, "count", audience(k).size())));
        return out;
    }

    List<Recipient> audience(String key) {
        String t = Tenant.id();
        String base = "select p.id as patient_id, p.full_name, p.phone, p.email from patient p where p.tenant_id=? and p.phone is not null and p.phone <> '' ";
        LocalDate today = LocalDate.now();
        return switch (key) {
            case "INACTIVE_90" -> db.sql(base + """
                    and not exists (select 1 from appointment a where a.patient_id = p.id and a.appt_date >= ?)
                    and not exists (select 1 from invoice i where i.patient_id = p.id and i.invoice_date >= ?)""")
                    .params(t, today.minusDays(90), today.minusDays(90)).query(Recipient.class).list();
            case "BIRTHDAY_MONTH" -> db.sql(base + "and p.dob is not null").param(t).query(Recipient.class).list().stream()
                    .filter(r -> db.sql("select dob from patient where id=?").param(r.patientId()).query(LocalDate.class).single().getMonth() == today.getMonth())
                    .toList();
            case "FOLLOW_UP_DUE" -> db.sql(base + "and exists (select 1 from encounter e where e.patient_id = p.id and e.follow_up between ? and ?)")
                    .params(t, today, today.plusDays(7)).query(Recipient.class).list();
            case "ABNORMAL_LAB" -> db.sql(base + """
                    and exists (select 1 from lab_order o join lab_order_item i on i.order_id = o.id
                                where o.patient_id = p.id and i.flag in ('HIGH','LOW') and o.ordered_at >= ?)""")
                    .params(t, today.minusDays(30).atStartOfDay()).query(Recipient.class).list();
            case "SENIOR" -> db.sql(base + "and p.dob <= ?").params(t, today.minusYears(60)).query(Recipient.class).list();
            case "DETRACTORS" -> db.sql(base + "and exists (select 1 from feedback f where f.patient_id = p.id and f.score <= 6)").param(t).query(Recipient.class).list();
            default -> db.sql(base).param(t).query(Recipient.class).list();
        };
    }

    @GetMapping("/audiences/{key}")
    public List<Recipient> preview(@PathVariable String key) {
        return audience(key);
    }

    @GetMapping("/campaigns")
    public List<Campaign> campaigns() {
        return db.sql("select id, name, channel, audience, message, status, recipients, sent_at, created_at from crm_campaign where tenant_id=? order by id desc")
                .param(Tenant.id()).query(Campaign.class).list();
    }

    @PostMapping("/campaigns")
    public List<Campaign> saveCampaign(@RequestBody Campaign c) {
        if (c.name() == null || c.name().isBlank() || c.message() == null || c.message().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Name and message are required");
        }
        if (!CHANNELS.contains(c.channel()) || !AUDIENCES.containsKey(c.audience())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown channel or audience");
        if (c.id() == null) {
            db.sql("insert into crm_campaign (tenant_id, name, channel, audience, message) values (?,?,?,?,?)")
                    .params(Tenant.id(), c.name().trim(), c.channel(), c.audience(), c.message()).update();
        } else {
            db.sql("update crm_campaign set name=?, channel=?, audience=?, message=? where tenant_id=? and id=? and status='DRAFT'")
                    .params(c.name().trim(), c.channel(), c.audience(), c.message(), Tenant.id(), c.id()).update();
        }
        return campaigns();
    }

    private String brand() {
        return db.sql("select config_val from config_entry where tenant_id=? and config_key='brand.name'").param(Tenant.id())
                .query(String.class).optional().orElse("our clinic");
    }

    static String personalise(String template, String name, String clinic) {
        String first = name == null ? "" : name.replaceFirst("^(Dr\\.?|Mr\\.?|Mrs\\.?|Ms\\.?)\\s+", "").split("\\s+")[0];
        return template.replace("{name}", first).replace("{fullName}", name == null ? "" : name).replace("{clinic}", clinic);
    }

    @PostMapping("/campaigns/{id}/send")
    @Transactional
    public Map<String, Object> send(@PathVariable long id) {
        Campaign c = campaigns().stream().filter(x -> x.id() == id).findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Campaign not found"));
        if (!"DRAFT".equals(c.status())) throw new ResponseStatusException(HttpStatus.CONFLICT, "Campaign already sent");
        String clinic = brand();
        List<Recipient> to = audience(c.audience()).stream().filter(r -> !"EMAIL".equals(c.channel()) || (r.email() != null && !r.email().isBlank())).toList();
        for (Recipient r : to) {
            db.sql("insert into crm_message (tenant_id, campaign_id, patient_id, kind, channel, to_addr, body) values (?,?,?,?,?,?,?)")
                    .params(Tenant.id(), id, r.patientId(), "CAMPAIGN", c.channel(), "EMAIL".equals(c.channel()) ? r.email() : r.phone(),
                            personalise(c.message(), r.fullName(), clinic)).update();
        }
        db.sql("update crm_campaign set status='SENT', recipients=?, sent_at=current_timestamp where id=?").params(to.size(), id).update();
        return Map.of("queued", to.size());
    }

    /** Automatic reminders that are due now: tomorrow's appointments, follow-ups due, abnormal-lab call-backs. */
    @GetMapping("/reminders")
    public Map<String, Object> reminders() {
        String t = Tenant.id();
        LocalDate tomorrow = LocalDate.now().plusDays(1);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("appointments", db.sql("""
                select a.id, a.patient_id, coalesce(p.full_name, a.guest_name) as full_name, coalesce(p.phone, a.guest_phone) as phone,
                       a.appt_date, a.start_time, d.full_name as doctor
                from appointment a left join patient p on p.id = a.patient_id join doctor d on d.id = a.doctor_id
                where a.tenant_id=? and a.appt_date=? and a.status='BOOKED' and coalesce(p.phone, a.guest_phone) is not null
                  and not exists (select 1 from crm_message m where m.to_addr = coalesce(p.phone, a.guest_phone) and m.kind='REMINDER'
                                  and cast(m.created_at as date)=current_date)
                order by a.start_time""").params(t, tomorrow).query().listOfRows());
        out.put("followUps", db.sql("""
                select e.id, p.id as patient_id, p.full_name, p.phone, e.follow_up, d.full_name as doctor, e.diagnosis
                from encounter e join patient p on p.id = e.patient_id join doctor d on d.id = e.doctor_id
                where e.tenant_id=? and e.follow_up between current_date and ?
                  and not exists (select 1 from crm_message m where m.patient_id = p.id and m.kind='FOLLOW_UP' and m.created_at >= ?)
                order by e.follow_up""").params(t, LocalDate.now().plusDays(3), LocalDate.now().minusDays(7).atStartOfDay()).query().listOfRows());
        out.put("outbox", db.sql("""
                select m.id, m.kind, m.channel, m.to_addr, m.body, m.status, m.created_at, p.full_name from crm_message m
                left join patient p on p.id = m.patient_id where m.tenant_id=? order by m.id desc limit 100""").param(t).query().listOfRows());
        return out;
    }

    @PostMapping("/reminders/send")
    @Transactional
    public Map<String, Object> sendReminders(@RequestBody Map<String, String> body) {
        String channel = CHANNELS.contains(body.get("channel")) ? body.get("channel") : "WHATSAPP";
        String clinic = brand();
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> appts = (List<Map<String, Object>>) reminders().get("appointments");
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> fus = (List<Map<String, Object>>) reminders().get("followUps");
        for (var a : appts) {
            db.sql("insert into crm_message (tenant_id, patient_id, kind, channel, to_addr, body) values (?,?,?,?,?,?)")
                    .params(Tenant.id(), a.get("patient_id"), "REMINDER", channel, a.get("phone"),
                            personalise("Hi {name}, reminder: your appointment with " + a.get("doctor") + " at {clinic} is tomorrow at "
                                    + a.get("start_time") + ". Reply C to cancel.", (String) a.get("full_name"), clinic)).update();
        }
        for (var f : fus) {
            db.sql("insert into crm_message (tenant_id, patient_id, kind, channel, to_addr, body) values (?,?,?,?,?,?)")
                    .params(Tenant.id(), f.get("patient_id"), "FOLLOW_UP", channel, f.get("phone"),
                            personalise("Hi {name}, your follow-up with " + f.get("doctor") + " at {clinic} is due on " + f.get("follow_up")
                                    + ". Book here or reply YES and we will call you.", (String) f.get("full_name"), clinic)).update();
        }
        return Map.of("queued", appts.size() + fus.size());
    }

    // ------------------------------------------------------------ feedback / NPS

    @GetMapping("/feedback")
    public Map<String, Object> feedback() {
        List<Map<String, Object>> rows = db.sql("""
                select f.id, f.score, f.comment, f.source, f.created_at, p.full_name, p.phone from feedback f
                left join patient p on p.id = f.patient_id where f.tenant_id=? order by f.id desc""").param(Tenant.id()).query().listOfRows();
        long promoters = rows.stream().filter(r -> ((Number) r.get("score")).intValue() >= 9).count();
        long detractors = rows.stream().filter(r -> ((Number) r.get("score")).intValue() <= 6).count();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("responses", rows.size());
        out.put("promoters", promoters);
        out.put("passives", rows.size() - promoters - detractors);
        out.put("detractors", detractors);
        out.put("nps", rows.isEmpty() ? null : Math.round((promoters - detractors) * 100.0 / rows.size()));
        out.put("average", rows.isEmpty() ? null : Math.round(rows.stream().mapToInt(r -> ((Number) r.get("score")).intValue()).average().orElse(0) * 10) / 10.0);
        out.put("rows", rows);
        return out;
    }

    @PostMapping("/feedback")
    public Map<String, Object> addFeedback(@RequestBody Map<String, Object> body) {
        int score = Integer.parseInt(String.valueOf(body.get("score")));
        if (score < 0 || score > 10) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Score must be 0-10");
        Object pid = body.get("patientId");
        db.sql("insert into feedback (tenant_id, patient_id, score, comment, source) values (?,?,?,?,?)")
                .params(Tenant.id(), pid == null ? null : Long.valueOf(pid.toString()), score, body.get("comment"), body.getOrDefault("source", "DESK")).update();
        return feedback();
    }

    /** Queues a feedback request to patients seen in the last N days who haven't been asked yet. */
    @PostMapping("/feedback/request")
    @Transactional
    public Map<String, Object> requestFeedback(@RequestBody Map<String, Object> body) {
        int days = body.get("days") == null ? 2 : Integer.parseInt(body.get("days").toString());
        String clinic = brand();
        var rows = db.sql("""
                select distinct p.id, p.full_name, p.phone from appointment a join patient p on p.id = a.patient_id
                where a.tenant_id=? and a.status='COMPLETED' and a.appt_date >= ? and p.phone is not null
                  and not exists (select 1 from crm_message m where m.patient_id = p.id and m.kind='FEEDBACK' and m.created_at >= ?)""")
                .params(Tenant.id(), LocalDate.now().minusDays(days), LocalDate.now().minusDays(30).atStartOfDay()).query().listOfRows();
        for (var r : rows) {
            db.sql("insert into crm_message (tenant_id, patient_id, kind, channel, to_addr, body) values (?,?,?,?,?,?)")
                    .params(Tenant.id(), r.get("id"), "FEEDBACK", "WHATSAPP", r.get("phone"),
                            personalise("Hi {name}, thank you for visiting {clinic}. On a scale of 0-10, how likely are you to recommend us? Reply with a number.",
                                    (String) r.get("full_name"), clinic)).update();
        }
        return Map.of("queued", rows.size());
    }
}
