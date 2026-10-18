package com.medflow.ai;

import com.medflow.opd.EncounterController;
import com.medflow.patient.PatientController;
import java.time.LocalDate;
import java.time.Period;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;

/**
 * Clinical insight endpoints. This first version is rule-based so it runs offline;
 * the response shape is what an LLM-backed provider will return later.
 */
@RestController
@RequestMapping("/api/v1/ai")
public class InsightsController {
    private final JdbcClient db;
    private final PatientController patients;
    private final EncounterController encounters;

    public InsightsController(JdbcClient db, PatientController patients, EncounterController encounters) {
        this.db = db;
        this.patients = patients;
        this.encounters = encounters;
    }

    @GetMapping("/patient-summary/{patientId}")
    public Map<String, Object> summary(@PathVariable long patientId) {
        var p = patients.get(patientId);
        var visits = encounters.list(patientId);
        List<String> points = new ArrayList<>();
        String age = p.dob() == null ? "age not recorded" : Period.between(p.dob(), LocalDate.now()).getYears() + " y";
        points.add(p.fullName() + ", " + age + (p.gender() == null ? "" : ", " + p.gender())
                + (p.bloodGroup() == null ? "" : ", blood group " + p.bloodGroup()) + ".");
        if (p.allergies() != null && !p.allergies().isBlank()) points.add("Allergy alert: " + p.allergies() + ".");
        points.add(visits.size() + " recorded consultation(s).");
        if (!visits.isEmpty()) {
            var last = visits.get(0);
            points.add("Last visit " + last.visitAt().toLocalDate() + " with " + last.doctorName()
                    + (last.diagnosis() == null ? "" : ": " + last.diagnosis()) + ".");
            if (!last.prescription().isEmpty()) {
                points.add("Current medication: " + String.join(", ",
                        last.prescription().stream().map(EncounterController.RxItem::drug).toList()) + ".");
            }
        }
        List<String> abnormal = db.sql("""
                select t.name || ' ' || i.result || ' ' || coalesce(t.unit,'') || ' (' || i.flag || ')'
                from lab_order_item i join lab_order o on o.id = i.order_id join lab_test t on t.id = i.test_id
                where o.patient_id = ? and i.flag in ('HIGH','LOW') order by o.id desc""")
                .param(patientId).query(String.class).list();
        if (!abnormal.isEmpty()) points.add("Abnormal labs: " + String.join("; ", abnormal) + ".");
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("points", points);
        out.put("engine", "rules-v1");
        return out;
    }

    /** Medicine safety checks against recorded allergies and simple duplicate-class rules. */
    @PostMapping("/rx-check")
    public List<String> rxCheck(@RequestBody Map<String, Object> body) {
        List<String> warnings = new ArrayList<>();
        String allergies = "";
        if (body.get("patientId") != null) {
            var p = patients.get(Long.parseLong(body.get("patientId").toString()));
            allergies = p.allergies() == null ? "" : p.allergies().toLowerCase();
        }
        @SuppressWarnings("unchecked")
        List<String> drugs = (List<String>) body.getOrDefault("drugs", List.of());
        Map<String, List<String>> classes = Map.of(
                "penicillin", List.of("amoxicillin", "ampicillin", "penicillin", "augmentin"),
                "sulfa", List.of("sulfamethoxazole", "cotrimoxazole", "sulfasalazine"),
                "nsaid", List.of("ibuprofen", "diclofenac", "naproxen", "aceclofenac"));
        for (var e : classes.entrySet()) {
            List<String> hits = drugs.stream().filter(d -> e.getValue().stream().anyMatch(d.toLowerCase()::contains)).toList();
            if (!hits.isEmpty() && allergies.contains(e.getKey())) {
                warnings.add("Allergy: patient is allergic to " + e.getKey() + " - check " + String.join(", ", hits));
            }
            if (hits.size() > 1) warnings.add("Duplicate " + e.getKey() + " class: " + String.join(", ", hits));
        }
        return warnings;
    }
}
