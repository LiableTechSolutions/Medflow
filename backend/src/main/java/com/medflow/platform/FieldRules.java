package com.medflow.platform;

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
 * Admin-configurable form fields. Each optional field on the website booking form, the desk booking form and the
 * patient registration form is HIDDEN, OPTIONAL or REQUIRED per workspace (config keys {@code fields.<form>.<field>}).
 * The name is always required. Rules are enforced here on the server, not only in the UI.
 */
@RestController
@RequestMapping("/api/v1/fields")
public class FieldRules {
    public static final Set<String> MODES = Set.of("HIDDEN", "OPTIONAL", "REQUIRED");

    public record Field(String key, String label, String mode) {}

    private static final Map<String, String> LABELS = new LinkedHashMap<>();
    static {
        LABELS.put("phone", "Mobile number");
        LABELS.put("gender", "Gender");
        LABELS.put("age", "Age");
        LABELS.put("dob", "Date of birth / age");
        LABELS.put("email", "Email");
        LABELS.put("reason", "Reason for visit");
        LABELS.put("bloodGroup", "Blood group");
        LABELS.put("address", "Address");
        LABELS.put("city", "City");
        LABELS.put("pincode", "PIN code");
        LABELS.put("allergies", "Known allergies");
        LABELS.put("abhaNo", "ABHA number");
        LABELS.put("emergencyContact", "Emergency contact");
        LABELS.put("idProof", "ID proof");
        LABELS.put("referredBy", "Referred by");
    }

    /** Forms and their configurable fields, in display order. */
    public static final Map<String, List<String>> FORMS = Map.of(
            "booking", List.of("phone", "gender", "age", "email", "reason"),
            "desk", List.of("phone", "gender", "age", "email", "reason"),
            "patient", List.of("phone", "gender", "dob", "email", "bloodGroup", "address", "city", "pincode", "allergies",
                    "abhaNo", "emergencyContact", "idProof", "referredBy"));

    private static final Map<String, String> DEFAULTS = Map.of("booking.email", "HIDDEN", "patient.idProof", "HIDDEN");

    private final JdbcClient db;

    public FieldRules(JdbcClient db) {
        this.db = db;
    }

    public Map<String, String> rules(String form) {
        Map<String, String> out = new LinkedHashMap<>();
        for (String f : FORMS.getOrDefault(form, List.of())) out.put(f, DEFAULTS.getOrDefault(form + "." + f, "OPTIONAL"));
        db.sql("select config_key, config_val from config_entry where tenant_id=? and scope='tenant' and config_key like ?")
                .params(Tenant.id(), "fields." + form + ".%")
                .query((rs, i) -> {
                    String key = rs.getString(1).substring(("fields." + form + ".").length());
                    if (out.containsKey(key) && MODES.contains(rs.getString(2))) out.put(key, rs.getString(2));
                    return null;
                }).list();
        return out;
    }

    /** Throws 400 naming every required field that is blank. {@code values} is keyed by field key. */
    public void require(String form, Map<String, Object> values) {
        List<String> missing = new ArrayList<>();
        rules(form).forEach((key, mode) -> {
            if (!"REQUIRED".equals(mode)) return;
            Object v = values.get(key);
            if (v == null || v.toString().isBlank()) missing.add(LABELS.getOrDefault(key, key));
        });
        if (!missing.isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Please fill in: " + String.join(", ", missing));
    }

    @GetMapping
    public Map<String, List<Field>> all() {
        Map<String, List<Field>> out = new LinkedHashMap<>();
        for (String form : List.of("booking", "desk", "patient")) {
            out.put(form, rules(form).entrySet().stream().map(e -> new Field(e.getKey(), LABELS.get(e.getKey()), e.getValue())).toList());
        }
        return out;
    }

    @PutMapping
    @Transactional
    public Map<String, List<Field>> set(@RequestBody Map<String, String> body) {
        String form = body.get("form"), key = body.get("key"), mode = body.get("mode");
        if (!FORMS.containsKey(form) || !FORMS.get(form).contains(key) || !MODES.contains(mode)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown form, field or mode");
        }
        String k = "fields." + form + "." + key;
        int n = db.sql("update config_entry set config_val=? where tenant_id=? and scope='tenant' and config_key=?").params(mode, Tenant.id(), k).update();
        if (n == 0) db.sql("insert into config_entry (tenant_id, scope, config_key, config_val) values (?, 'tenant', ?, ?)").params(Tenant.id(), k, mode).update();
        return all();
    }
}
