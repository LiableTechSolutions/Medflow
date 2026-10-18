package com.medflow.ai;

import com.medflow.ipd.IpdController;
import com.medflow.platform.Tenant;
import java.math.BigDecimal;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;

/**
 * AI Services module: forecasting and risk scoring (statistical, always available) and clinical / marketing drafting
 * (Claude when configured, otherwise a structured template). Drafts are always marked for human review.
 */
@RestController
@RequestMapping("/api/v1/ai-services")
public class AiServicesController {
    private static final String CLINICAL_SYSTEM = """
            You are a clinical documentation assistant for a hospital information system in India.
            Draft documents only from the facts provided. Never invent results, medications, doses or findings that are not in the input;
            where information is missing, write "[to be completed by clinician]". Use concise professional medical English with plain section
            headings and short bullet points. The output is a draft that a doctor will review and sign.""";
    private final JdbcClient db;
    private final ClaudeService claude;
    private final IpdController ipd;
    private final InsightsController insights;

    public AiServicesController(JdbcClient db, ClaudeService claude, IpdController ipd, InsightsController insights) {
        this.db = db;
        this.claude = claude;
        this.ipd = ipd;
        this.insights = insights;
    }

    @GetMapping("/status")
    public Map<String, Object> status() {
        return Map.of("llm", claude.enabled(), "model", claude.model(),
                "engine", claude.enabled() ? "Claude (" + claude.model() + ")" : "Built-in statistical & template engine");
    }

    private Map<String, Object> result(String text, boolean llm) {
        return Map.of("text", text, "engine", llm ? "claude" : "template", "review", "AI-assisted draft — review and edit before use");
    }

    // ------------------------------------------------------------ drafting

    @PostMapping("/discharge-summary/{admissionId}")
    public Map<String, Object> dischargeSummary(@PathVariable long admissionId) {
        Map<String, Object> data = ipd.admission(admissionId);
        IpdController.Admission a = (IpdController.Admission) data.get("admission");
        @SuppressWarnings("unchecked")
        List<IpdController.Note> notes = (List<IpdController.Note>) data.get("notes");
        @SuppressWarnings("unchecked")
        List<IpdController.Charge> charges = (List<IpdController.Charge>) data.get("charges");
        List<String> meds = notes.stream().filter(n -> "MEDICATION".equals(n.noteType()) && n.body() != null).map(IpdController.Note::body).toList();
        List<String> course = notes.stream().filter(n -> !"VITALS".equals(n.noteType()) && n.body() != null)
                .sorted((x, y) -> x.at().compareTo(y.at())).map(n -> n.at().toLocalDate() + " (" + n.noteType().toLowerCase() + "): " + n.body()).toList();
        String lastVitals = notes.stream().filter(n -> "VITALS".equals(n.noteType()) && n.vitals() != null).findFirst().map(IpdController.Note::vitals).orElse("not recorded");
        String procedures = charges.stream().filter(c -> !"CONSULTATION".equals(c.category())).map(c -> c.description() + (c.qty() > 1 ? " ×" + c.qty() : "")).collect(Collectors.joining(", "));

        String facts = "Patient: " + a.patientName() + " (" + a.uhid() + "), " + a.gender() + (a.dob() == null ? "" : ", DOB " + a.dob()) + "\n"
                + "Admission: " + a.admNo() + ", admitted " + a.admittedAt().toLocalDate() + ", " + a.days() + " day(s), ward " + a.wardName() + " bed " + a.bedNo() + "\n"
                + "Treating doctor: " + a.doctorName() + "\nReason for admission: " + a.reason() + "\nWorking diagnosis: " + a.diagnosis() + "\n"
                + "Investigations/procedures billed: " + (procedures.isEmpty() ? "none recorded" : procedures) + "\n"
                + "Last recorded vitals: " + lastVitals + "\nClinical notes in order:\n- " + String.join("\n- ", course) + "\n"
                + "Medication notes:\n- " + (meds.isEmpty() ? "none recorded" : String.join("\n- ", meds));

        var llm = claude.draft(CLINICAL_SYSTEM, "Draft a discharge summary with these sections: Diagnosis, Presenting complaints, "
                + "Investigations, Course in hospital, Condition at discharge, Medications on discharge, Advice, Follow-up.\n\nFacts:\n" + facts);
        if (llm.isPresent()) return result(llm.get(), true);

        String text = "DIAGNOSIS\n" + nz(a.diagnosis()) + "\n\n"
                + "PRESENTING COMPLAINTS\n" + nz(a.reason()) + "\n\n"
                + "INVESTIGATIONS\n" + (procedures.isEmpty() ? "[to be completed by clinician]" : procedures) + "\n\n"
                + "COURSE IN HOSPITAL\nAdmitted on " + a.admittedAt().toLocalDate() + " under " + a.doctorName() + " (" + a.days() + " day stay).\n"
                + (course.isEmpty() ? "[to be completed by clinician]" : "- " + String.join("\n- ", course)) + "\n\n"
                + "CONDITION AT DISCHARGE\nVitals: " + lastVitals + ". [to be completed by clinician]\n\n"
                + "MEDICATIONS ON DISCHARGE\n" + (meds.isEmpty() ? "[to be completed by clinician]" : "- " + String.join("\n- ", meds)) + "\n\n"
                + "ADVICE\n[to be completed by clinician]\n\nFOLLOW-UP\nReview with " + a.doctorName() + " in 7 days or earlier if symptoms recur.";
        return result(text, false);
    }

    @PostMapping("/patient-summary/{patientId}")
    public Map<String, Object> patientSummary(@PathVariable long patientId) {
        @SuppressWarnings("unchecked")
        List<String> points = (List<String>) insights.summary(patientId).get("points");
        var llm = claude.draft(CLINICAL_SYSTEM, "Write a 4-6 sentence clinical handover summary of this patient for a doctor about to see them, "
                + "then a short 'Watch for' list. Facts:\n- " + String.join("\n- ", points));
        return llm.map(s -> result(s, true)).orElseGet(() -> result(String.join("\n", points), false));
    }

    @PostMapping("/draft-message")
    public Map<String, Object> draftMessage(@RequestBody Map<String, String> body) {
        String purpose = body.getOrDefault("purpose", "health check-up offer");
        String channel = body.getOrDefault("channel", "WHATSAPP");
        String clinic = db.sql("select config_val from config_entry where tenant_id=? and config_key='brand.name'").param(Tenant.id())
                .query(String.class).optional().orElse("our clinic");
        var llm = claude.draft("You write short, warm, compliant patient communication for an Indian healthcare provider. No medical claims or guarantees. "
                        + "Use the placeholders {name} and {clinic} exactly as written. Output only the message text.",
                "Write one " + channel + " message (max " + ("SMS".equals(channel) ? "300" : "500") + " characters) for: " + purpose + ". Clinic name placeholder is {clinic}.");
        if (llm.isPresent()) return result(llm.get(), true);
        String text = "Hi {name}, " + switch (purpose.toLowerCase().contains("vaccin") ? "v" : purpose.toLowerCase().contains("camp") ? "c" : "o") {
            case "v" -> "a gentle reminder that your vaccination is due. Book a slot at {clinic} — reply YES and we'll call you.";
            case "c" -> "{clinic} is hosting a free health camp this weekend. Reply YES to reserve your slot.";
            default -> "we care about your health! " + purpose + " is now available at {clinic}. Reply YES to book or call us.";
        };
        return result(text, false);
    }

    // ------------------------------------------------------------ forecasting & risk

    /** Pharmacy demand: 30-day sales velocity, days of cover, stock-out date and order quantity for 30 days of cover. */
    @GetMapping("/forecast/inventory")
    public List<Map<String, Object>> inventoryForecast() {
        LocalDateTime since = LocalDate.now().minusDays(30).atStartOfDay();
        return db.sql("""
                select i.id, i.sku, i.name, i.qty, i.reorder_level, i.mrp, i.expiry,
                  coalesce((select sum(si.qty) from pharmacy_sale_item si join pharmacy_sale s on s.id = si.sale_id
                            where si.item_id = i.id and s.sale_at >= ?), 0) as sold30
                from inventory_item i where i.tenant_id=? order by i.name""").params(since, Tenant.id()).query().listOfRows().stream().map(r -> {
            Map<String, Object> m = new LinkedHashMap<>(r);
            double perDay = ((Number) r.get("sold30")).doubleValue() / 30.0;
            int qty = ((Number) r.get("qty")).intValue();
            Double cover = perDay > 0 ? Math.round(qty / perDay * 10) / 10.0 : null;
            m.put("perDay", Math.round(perDay * 100) / 100.0);
            m.put("daysCover", cover);
            m.put("stockoutDate", cover == null ? null : LocalDate.now().plusDays((long) Math.floor(cover)));
            int target = (int) Math.ceil(perDay * 30) + ((Number) r.get("reorder_level")).intValue();
            m.put("suggestedOrder", Math.max(0, target - qty));
            m.put("risk", cover != null && cover < 7 ? "HIGH" : cover != null && cover < 15 ? "MEDIUM" : qty <= ((Number) r.get("reorder_level")).intValue() ? "MEDIUM" : "LOW");
            return m;
        }).toList();
    }

    /** Weekly collections (billing + pharmacy) for 8 weeks with a least-squares trend projected 4 weeks ahead. */
    @GetMapping("/forecast/revenue")
    public Map<String, Object> revenueForecast() {
        LocalDate thisWeek = LocalDate.now().with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        List<Map<String, Object>> series = new ArrayList<>();
        double[] ys = new double[8];
        for (int i = 7; i >= 0; i--) {
            LocalDate from = thisWeek.minusWeeks(i), to = from.plusDays(7);
            BigDecimal billing = db.sql("select coalesce(sum(p.amount),0) from payment p join invoice v on v.id = p.invoice_id where v.tenant_id=? and p.paid_at >= ? and p.paid_at < ?")
                    .params(Tenant.id(), from.atStartOfDay(), to.atStartOfDay()).query(BigDecimal.class).single();
            BigDecimal pharmacy = db.sql("select coalesce(sum(total),0) from pharmacy_sale where tenant_id=? and sale_at >= ? and sale_at < ?")
                    .params(Tenant.id(), from.atStartOfDay(), to.atStartOfDay()).query(BigDecimal.class).single();
            ys[7 - i] = billing.add(pharmacy).doubleValue();
            series.add(Map.of("week", from.toString(), "actual", billing.add(pharmacy)));
        }
        double n = 8, sx = 0, sy = 0, sxy = 0, sxx = 0;
        for (int x = 0; x < 8; x++) { sx += x; sy += ys[x]; sxy += x * ys[x]; sxx += x * x; }
        double slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
        double intercept = (sy - slope * sx) / n;
        for (int k = 1; k <= 4; k++) {
            series.add(Map.of("week", thisWeek.plusWeeks(k).toString(), "forecast", Math.max(0, Math.round(intercept + slope * (7 + k)))));
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("series", series);
        out.put("trendPerWeek", Math.round(slope));
        out.put("method", "Linear trend over the last 8 weeks of collections (billing + pharmacy)");
        return out;
    }

    /** No-show risk for upcoming bookings, from the patient's history and booking pattern (explainable points, not a black box). */
    @GetMapping("/no-show-risk")
    public List<Map<String, Object>> noShowRisk() {
        return db.sql("""
                select a.id, a.appt_date, a.start_time, a.source, a.created_at, a.patient_id, coalesce(p.full_name, a.guest_name) as full_name,
                  coalesce(p.phone, a.guest_phone) as phone, d.full_name as doctor,
                  (select count(*) from appointment x where x.patient_id = p.id and x.status = 'NO_SHOW') as past_no_shows,
                  (select count(*) from appointment x where x.patient_id = p.id and x.status = 'COMPLETED') as past_visits
                from appointment a left join patient p on p.id = a.patient_id join doctor d on d.id = a.doctor_id
                where a.tenant_id=? and a.status = 'BOOKED' and a.appt_date between current_date and ? order by a.appt_date, a.start_time""")
                .params(Tenant.id(), LocalDate.now().plusDays(7)).query().listOfRows().stream().map(r -> {
                    int score = 10;
                    List<String> why = new ArrayList<>();
                    int ns = ((Number) r.get("past_no_shows")).intValue();
                    if (ns > 0) { score += Math.min(45, ns * 25); why.add(ns + " previous no-show" + (ns > 1 ? "s" : "")); }
                    if (((Number) r.get("past_visits")).intValue() == 0) { score += 15; why.add("first visit"); }
                    if ("ONLINE".equals(r.get("source"))) { score += 10; why.add("booked online"); }
                    String t = String.valueOf(r.get("start_time"));
                    if (t.compareTo("09:30") < 0 || t.compareTo("17:00") >= 0) { score += 8; why.add("early/late slot"); }
                    LocalDate day = ((java.sql.Date) r.get("appt_date")).toLocalDate();
                    LocalDateTime created = ((java.sql.Timestamp) r.get("created_at")).toLocalDateTime();
                    if (java.time.Duration.between(created, day.atStartOfDay()).toDays() > 7) { score += 10; why.add("booked over a week ahead"); }
                    if (r.get("phone") == null) { score += 10; why.add("no mobile for reminder"); }
                    Map<String, Object> m = new LinkedHashMap<>(r);
                    m.put("score", Math.min(95, score));
                    m.put("level", score >= 50 ? "HIGH" : score >= 30 ? "MEDIUM" : "LOW");
                    m.put("reasons", why.isEmpty() ? List.of("regular patient") : why);
                    return m;
                }).toList();
    }

    private static String nz(String s) {
        return s == null || s.isBlank() ? "[to be completed by clinician]" : s;
    }
}
