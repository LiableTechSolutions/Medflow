package com.medflow.ot;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.medflow.platform.AccessService;
import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import com.medflow.platform.Tenant;
import jakarta.servlet.http.HttpServletRequest;
import java.util.ArrayList;
import java.util.HashSet;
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
 * Per-hospital OT set-up (config keys ot.*): safety checklist (items and which ones must be ticked before each step),
 * consent wording in English and Hindi, anaesthesia and theatre types, OT note fields (rename, hide, add your own)
 * and case numbering. Anything not set falls back to the defaults below.
 */
@RestController
@RequestMapping("/api/v1/ot/settings")
public class OtSettings {
    /** Checklist phases are fixed because each one guards a step: preop + signIn → into theatre, timeOut → incision, signOut → out of theatre. */
    public static final List<String> PHASES = List.of("preop", "signIn", "timeOut", "signOut");
    public static final List<String> BUILTIN_NOTES = List.of("postOpDiagnosis", "findings", "procedureNotes", "implants", "bloodLossMl", "complications", "postOpOrders");
    private static final ObjectMapper JSON = new ObjectMapper();

    public record Item(String key, String label, boolean required) {}
    public record Group(String phase, String title, String when, List<Item> items) {}
    public record NoteField(String key, String label, String type, boolean visible, boolean builtin) {}
    public record Settings(List<Group> checklist, List<String> anaesthesiaTypes, List<String> theatreTypes, String consentEn, String consentHi,
                           List<NoteField> noteFields, String casePrefix, int caseDigits) {}

    static final List<Group> DEFAULT_CHECKLIST = List.of(
            new Group("preop", "Pre-operative (ward)", "Before shifting to OT", List.of(
                    new Item("consent", "Surgical and anaesthesia consent signed", true),
                    new Item("fitness", "Pre-anaesthetic check done / fit for surgery", false),
                    new Item("nbm", "Nil by mouth confirmed", false),
                    new Item("siteMarked", "Operative site marked", false),
                    new Item("bloodArranged", "Blood arranged (if needed)", false))),
            new Group("signIn", "Sign in", "Before induction of anaesthesia", List.of(
                    new Item("si_identity", "Patient identity, site, procedure and consent confirmed", true),
                    new Item("si_site", "Site marked / not applicable", true),
                    new Item("si_machine", "Anaesthesia machine and medication check complete", true),
                    new Item("si_oximeter", "Pulse oximeter on patient and functioning", true),
                    new Item("si_allergy", "Known allergy checked", true),
                    new Item("si_airway", "Difficult airway / aspiration risk assessed", true),
                    new Item("si_blood", "Risk of >500 ml blood loss assessed", true))),
            new Group("timeOut", "Time out", "Before skin incision", List.of(
                    new Item("to_team", "All team members introduced by name and role", true),
                    new Item("to_confirm", "Patient, site and procedure confirmed by surgeon, anaesthetist and nurse", true),
                    new Item("to_antibiotic", "Antibiotic prophylaxis given within the last 60 minutes", true),
                    new Item("to_critical", "Anticipated critical events reviewed", true),
                    new Item("to_imaging", "Essential imaging displayed", true))),
            new Group("signOut", "Sign out", "Before the patient leaves the theatre", List.of(
                    new Item("so_name", "Name of the procedure recorded", true),
                    new Item("so_counts", "Instrument, sponge and needle counts correct", true),
                    new Item("so_specimen", "Specimen labelled (including patient name)", true),
                    new Item("so_equipment", "Equipment problems addressed", true),
                    new Item("so_recovery", "Key concerns for recovery and management reviewed", true))));

    static final String CONSENT_EN = """
            I, the undersigned, give my consent for the following procedure to be performed on me / my ward {patient} ({uhid}): {procedure}{diagnosis}.

            The procedure will be performed by {surgeon} and team, under {anaesthesia} anaesthesia{anaesthetist}.

            The nature of the procedure, its expected benefits, the risks (including bleeding, infection, reaction to anaesthesia and, rarely, the need for further surgery), the alternatives and the likely outcome of not having it have been explained to me in a language I understand. I have had the opportunity to ask questions and my questions have been answered.

            I consent to any additional or different procedure that the doctors consider necessary in an emergency during the operation, to the administration of anaesthesia, and to blood transfusion if required. I understand that no guarantee has been given about the result.""";

    static final String CONSENT_HI = """
            मैं, नीचे हस्ताक्षर करने वाला/वाली, अपने / अपने आश्रित {patient} ({uhid}) पर निम्नलिखित प्रक्रिया किए जाने की सहमति देता/देती हूँ: {procedure}{diagnosis}।

            यह प्रक्रिया {surgeon} और उनकी टीम द्वारा {anaesthesia} एनेस्थीसिया{anaesthetist} में की जाएगी।

            मुझे मेरी समझ में आने वाली भाषा में प्रक्रिया का स्वरूप, इसके अपेक्षित लाभ, जोखिम (जैसे रक्तस्राव, संक्रमण, एनेस्थीसिया से प्रतिक्रिया और कभी-कभी दोबारा सर्जरी की आवश्यकता), विकल्प तथा यह प्रक्रिया न कराने के संभावित परिणाम समझा दिए गए हैं। मुझे प्रश्न पूछने का अवसर मिला और मेरे प्रश्नों के उत्तर दिए गए।

            ऑपरेशन के दौरान आपात स्थिति में डॉक्टर जो अतिरिक्त या भिन्न प्रक्रिया आवश्यक समझें, एनेस्थीसिया देने तथा आवश्यकता होने पर रक्त चढ़ाने के लिए मैं सहमति देता/देती हूँ। मैं समझता/समझती हूँ कि परिणाम के बारे में कोई गारंटी नहीं दी गई है।""";

    static final List<NoteField> DEFAULT_NOTES = List.of(
            new NoteField("postOpDiagnosis", "Post-operative diagnosis", "text", true, true),
            new NoteField("findings", "Findings", "textarea", true, true),
            new NoteField("procedureNotes", "Procedure notes", "textarea", true, true),
            new NoteField("implants", "Implants", "text", true, true),
            new NoteField("bloodLossMl", "Blood loss (ml)", "number", true, true),
            new NoteField("complications", "Complications", "text", true, true),
            new NoteField("postOpOrders", "Post-operative orders", "textarea", true, true));

    private final JdbcClient db;
    private final AccessService access;

    public OtSettings(JdbcClient db, AccessService access) {
        this.db = db;
        this.access = access;
    }

    @GetMapping
    public Settings get() {
        Map<String, String> c = new LinkedHashMap<>();
        db.sql("select config_key, config_val from config_entry where tenant_id=? and scope='tenant' and config_key like 'ot.%'")
                .param(Tenant.id()).query((rs, i) -> c.put(rs.getString(1), rs.getString(2))).list();
        return new Settings(
                read(c.get("ot.checklist"), new TypeReference<List<Group>>() {}, DEFAULT_CHECKLIST),
                read(c.get("ot.anaesthesiaTypes"), new TypeReference<List<String>>() {}, List.of("GA", "SPINAL", "REGIONAL", "LOCAL", "SEDATION")),
                read(c.get("ot.theatreTypes"), new TypeReference<List<String>>() {}, List.of("MAJOR", "MINOR", "DAYCARE", "EMERGENCY")),
                c.getOrDefault("ot.consentEn", CONSENT_EN), c.getOrDefault("ot.consentHi", CONSENT_HI),
                read(c.get("ot.noteFields"), new TypeReference<List<NoteField>>() {}, DEFAULT_NOTES),
                c.getOrDefault("ot.casePrefix", "OT-"),
                c.get("ot.caseDigits") == null ? 5 : Integer.parseInt(c.get("ot.caseDigits")));
    }

    /** Save any part of the set-up. Only administrators (Settings edit access) can change it. */
    @PutMapping
    @Transactional
    public Settings save(@RequestBody Settings s, HttpServletRequest req) {
        AuthController.User u = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        var set = access.forUser(u).get("SET");
        if (!u.isAdmin() && (set == null || !set.edit())) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only administrators can change the OT set-up");
        if (s.checklist() != null) put("ot.checklist", json(cleanChecklist(s.checklist())));
        if (s.anaesthesiaTypes() != null) put("ot.anaesthesiaTypes", json(cleanList(s.anaesthesiaTypes(), "anaesthesia type")));
        if (s.theatreTypes() != null) put("ot.theatreTypes", json(cleanList(s.theatreTypes(), "theatre type")));
        if (s.consentEn() != null) put("ot.consentEn", s.consentEn().isBlank() ? CONSENT_EN : s.consentEn().strip());
        if (s.consentHi() != null) put("ot.consentHi", s.consentHi().isBlank() ? CONSENT_HI : s.consentHi().strip());
        if (s.noteFields() != null) put("ot.noteFields", json(cleanNotes(s.noteFields())));
        if (s.casePrefix() != null) {
            if (s.casePrefix().isBlank() || s.casePrefix().length() > 12) throw bad("Case number prefix must be 1–12 characters");
            put("ot.casePrefix", s.casePrefix().strip());
        }
        if (s.caseDigits() != 0) {
            if (s.caseDigits() < 3 || s.caseDigits() > 8) throw bad("Case number digits must be between 3 and 8");
            put("ot.caseDigits", String.valueOf(s.caseDigits()));
        }
        return get();
    }

    /** Restore one part (checklist, consentEn, consentHi, noteFields, ...) to the default. */
    @DeleteMapping("/{part}")
    public Settings reset(@PathVariable String part, HttpServletRequest req) {
        AuthController.User u = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        if (!u.isAdmin()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only administrators can change the OT set-up");
        db.sql("delete from config_entry where tenant_id=? and scope='tenant' and config_key=?").params(Tenant.id(), "ot." + part).update();
        return get();
    }

    // ---- used by OtController ----

    /** Required checklist items for a phase that are not ticked (a phase flag set to true by older records counts as complete). */
    List<String> missing(String phase, Map<String, Boolean> ticks) {
        if (Boolean.TRUE.equals(ticks.get(phase))) return List.of();
        return get().checklist().stream().filter(g -> g.phase().equals(phase)).flatMap(g -> g.items().stream())
                .filter(i -> i.required() && !Boolean.TRUE.equals(ticks.get(i.key()))).map(Item::label).toList();
    }

    String nextCaseNo() {
        Settings s = get();
        String prefix = s.casePrefix().replace("{YYYY}", String.valueOf(java.time.Year.now().getValue()))
                .replace("{YY}", String.format("%02d", java.time.Year.now().getValue() % 100));
        long next = db.sql("select count(*) + 1 from ot_case where tenant_id=? and case_no like ?").params(Tenant.id(), prefix + "%")
                .query(Long.class).single();
        String no;
        do {
            no = prefix + String.format("%0" + s.caseDigits() + "d", next++);
        } while (db.sql("select count(*) from ot_case where tenant_id=? and case_no=?").params(Tenant.id(), no).query(Long.class).single() > 0);
        return no;
    }

    // ---- validation ----

    private static List<Group> cleanChecklist(List<Group> in) {
        Set<String> keys = new HashSet<>();
        List<Group> out = new ArrayList<>();
        for (String phase : PHASES) {
            Group g = in.stream().filter(x -> phase.equals(x.phase())).findFirst()
                    .orElse(DEFAULT_CHECKLIST.stream().filter(x -> x.phase().equals(phase)).findFirst().orElseThrow());
            List<Item> items = new ArrayList<>();
            for (Item i : g.items() == null ? List.<Item>of() : g.items()) {
                if (i.label() == null || i.label().isBlank()) continue;
                String key = i.key() == null || i.key().isBlank() ? slug(phase, i.label()) : i.key();
                while (!keys.add(key)) key = key + "_x";
                items.add(new Item(key, i.label().strip(), i.required()));
            }
            out.add(new Group(phase, blank(g.title()) ? phase : g.title().strip(), blank(g.when()) ? "" : g.when().strip(), items));
        }
        return out;
    }

    private static List<NoteField> cleanNotes(List<NoteField> in) {
        List<NoteField> out = new ArrayList<>();
        Set<String> keys = new HashSet<>();
        for (NoteField f : in) {
            boolean builtin = f.key() != null && BUILTIN_NOTES.contains(f.key());
            if (blank(f.label())) continue;
            String key = builtin ? f.key() : blank(f.key()) || BUILTIN_NOTES.contains(f.key()) ? slug("c", f.label()) : f.key();
            while (!keys.add(key)) key = key + "_x";
            String type = builtin ? DEFAULT_NOTES.stream().filter(d -> d.key().equals(f.key())).findFirst().orElseThrow().type()
                    : Set.of("text", "textarea", "number", "yesno").contains(f.type()) ? f.type() : "text";
            out.add(new NoteField(key, f.label().strip(), type, f.visible(), builtin));
        }
        // Built-in fields can be renamed or hidden, never deleted (old notes keep their values).
        for (NoteField d : DEFAULT_NOTES) if (out.stream().noneMatch(o -> o.key().equals(d.key()))) out.add(new NoteField(d.key(), d.label(), d.type(), false, true));
        return out;
    }

    private static List<String> cleanList(List<String> in, String what) {
        List<String> out = in.stream().filter(x -> x != null && !x.isBlank()).map(x -> x.strip().toUpperCase()).distinct().toList();
        if (out.isEmpty()) throw bad("Keep at least one " + what);
        return out;
    }

    private void put(String key, String value) {
        int n = db.sql("update config_entry set config_val=? where tenant_id=? and scope='tenant' and config_key=?").params(value, Tenant.id(), key).update();
        if (n == 0) db.sql("insert into config_entry (tenant_id, scope, config_key, config_val) values (?, 'tenant', ?, ?)").params(Tenant.id(), key, value).update();
    }

    private static <T> T read(String json, TypeReference<T> type, T fallback) {
        if (json == null || json.isBlank()) return fallback;
        try {
            return JSON.readValue(json, type);
        } catch (Exception e) {
            return fallback;
        }
    }

    private static String json(Object o) {
        try {
            return JSON.writeValueAsString(o);
        } catch (Exception e) {
            throw bad("Could not save");
        }
    }

    private static String slug(String prefix, String label) {
        String s = label.toLowerCase().replaceAll("[^a-z0-9]+", "_").replaceAll("^_|_$", "");
        if (s.isEmpty()) s = Long.toString(System.nanoTime() % 100000, 36);
        return prefix + "_" + (s.length() > 24 ? s.substring(0, 24) : s);
    }

    private static boolean blank(String s) {
        return s == null || s.isBlank();
    }

    private static ResponseStatusException bad(String m) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, m);
    }
}
