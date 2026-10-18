package com.medflow.platform;

import jakarta.servlet.http.HttpServletRequest;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Bulk data import / export for migrating from other software.
 * The UI parses CSV / Excel, maps columns to these fields and posts rows as JSON; rows are validated first
 * (dry run) and then upserted by each entity's natural key.
 */
@RestController
@RequestMapping("/api/v1/data")
public class DataController {
    public record Field(String key, String label, String column, String type, boolean required, String example, List<String> aliases) {}

    public record Entity(String key, String label, String module, String table, String keyField, String description, List<Field> fields) {}

    static Field f(String key, String label, String column, String type, boolean required, String example, String... aliases) {
        return new Field(key, label, column, type, required, example, List.of(aliases));
    }

    static final List<Entity> ENTITIES = List.of(
            new Entity("patients", "Patients", "PAT", "patient", "uhid", "Matched on UHID, then mobile number. New UHIDs are generated when blank.", List.of(
                    f("uhid", "UHID / MRN", "uhid", "text", false, "UH000101", "mrn", "patient id", "reg no", "registration no"),
                    f("fullName", "Full name", "full_name", "text", true, "Asha Verma", "name", "patient name", "patient"),
                    f("gender", "Gender (M/F/O)", "gender", "gender", false, "F", "sex"),
                    f("dob", "Date of birth", "dob", "date", false, "1988-05-21", "birth date", "date of birth"),
                    f("phone", "Mobile", "phone", "text", false, "9876543210", "mobile", "contact", "phone number"),
                    f("email", "Email", "email", "text", false, "asha@example.com", "e-mail"),
                    f("bloodGroup", "Blood group", "blood_group", "text", false, "B+", "blood"),
                    f("address", "Address", "address", "text", false, "MG Road, Pune"),
                    f("allergies", "Allergies", "allergies", "text", false, "Penicillin"))),
            new Entity("doctors", "Doctors", "SET", "doctor", "fullName", "Matched on doctor name.", List.of(
                    f("fullName", "Doctor name", "full_name", "text", true, "Dr. Rakesh Jain", "name", "doctor"),
                    f("specialty", "Specialty", "specialty", "text", true, "Dermatology", "speciality", "department"),
                    f("qualification", "Qualification", "qualification", "text", false, "MBBS, MD", "degree"),
                    f("fee", "Consultation fee", "fee", "number", false, "800", "fees", "charges"),
                    f("color", "Calendar colour", "color", "text", false, "#0f766e"),
                    f("bio", "Bio", "bio", "text", false, "10 years experience"))),
            new Entity("services", "Services & price list", "SET", "service", "code", "Matched on service code.", List.of(
                    f("code", "Code", "code", "text", true, "CONS-DERM", "service code"),
                    f("name", "Service name", "name", "text", true, "Dermatology consultation", "service", "description"),
                    f("category", "Category", "category", "text", true, "Consultation", "group", "type"),
                    f("price", "Price", "price", "number", true, "900", "rate", "amount", "mrp"),
                    f("taxPct", "Tax %", "tax_pct", "number", false, "0", "gst", "tax"))),
            new Entity("labTests", "Lab tests", "LAB", "lab_test", "code", "Matched on test code.", List.of(
                    f("code", "Test code", "code", "text", true, "LIPID", "code"),
                    f("name", "Test name", "name", "text", true, "Lipid profile", "test", "test name", "investigation"),
                    f("category", "Department", "category", "text", false, "Biochemistry", "department", "section"),
                    f("sample", "Sample type", "sample", "text", false, "Serum", "specimen", "sample"),
                    f("unit", "Unit", "unit", "text", false, "mg/dL", "units"),
                    f("refLow", "Reference low", "ref_low", "number", false, "0", "min", "low", "lower limit"),
                    f("refHigh", "Reference high", "ref_high", "number", false, "200", "max", "high", "upper limit"),
                    f("price", "Price", "price", "number", true, "650", "rate", "mrp", "amount"),
                    f("tatHours", "Turnaround (hours)", "tat_hours", "int", false, "24", "tat"))),
            new Entity("inventory", "Pharmacy inventory", "PHM", "inventory_item", "sku", "Matched on SKU / barcode, then item name. Quantity sets current stock.", List.of(
                    f("sku", "SKU / barcode", "sku", "text", false, "8901234567890", "barcode", "item code", "code"),
                    f("name", "Item name", "name", "text", true, "Azithromycin 500 mg (3 tabs)", "item", "product", "medicine", "drug"),
                    f("category", "Category", "category", "text", false, "Tablet", "form", "type"),
                    f("batch", "Batch", "batch", "text", false, "AZ2510", "batch no", "lot"),
                    f("expiry", "Expiry date", "expiry", "date", false, "2027-09-30", "exp", "expiry", "exp date"),
                    f("qty", "Quantity in stock", "qty", "int", false, "120", "stock", "quantity", "closing stock", "balance"),
                    f("reorderLevel", "Reorder level", "reorder_level", "int", false, "20", "min stock", "reorder"),
                    f("mrp", "MRP", "mrp", "number", false, "72", "price", "rate", "selling price"))),
            new Entity("otProcedures", "OT procedures & rates", "OTM", "ot_procedure", "code", "Matched on procedure code.", List.of(
                    f("code", "Procedure code", "code", "text", true, "GS-HERNIA", "code", "procedure code", "package code"),
                    f("name", "Procedure name", "name", "text", true, "Inguinal hernia repair (mesh)", "procedure", "surgery", "operation", "package"),
                    f("specialty", "Specialty", "specialty", "text", true, "General Surgery", "speciality", "department"),
                    f("durationMin", "Usual duration (minutes)", "duration_min", "int", false, "75", "duration", "minutes", "time"),
                    f("anaesthesia", "Default anaesthesia", "anaesthesia", "text", false, "SPINAL", "anesthesia", "anaesthesia type"),
                    f("otCharge", "OT charge", "ot_charge", "number", false, "14000", "ot charges", "theatre charge"),
                    f("surgeonFee", "Surgeon fee", "surgeon_fee", "number", false, "18000", "surgeon", "surgeon charges"),
                    f("assistantFee", "Assistant surgeon fee", "assistant_fee", "number", false, "4000", "assistant", "assistant charges"),
                    f("anaesthetistFee", "Anaesthetist fee", "anaesthetist_fee", "number", false, "5000", "anaesthetist", "anesthetist fee"),
                    f("taxPct", "Tax %", "tax_pct", "number", false, "0", "gst", "tax"))),
            new Entity("suppliers", "Suppliers", "PHM", "supplier", "name", "Matched on supplier name.", List.of(
                    f("name", "Supplier name", "name", "text", true, "Global Meds Pvt Ltd", "supplier", "vendor", "company"),
                    f("contact", "Contact person", "contact", "text", false, "Mr. Patel", "contact person"),
                    f("phone", "Phone", "phone", "text", false, "9822000000", "mobile"),
                    f("email", "Email", "email", "text", false, "orders@globalmeds.example"),
                    f("gstin", "GSTIN", "gstin", "text", false, "27AAAAA0000A1Z5", "gst", "gst no"),
                    f("address", "Address", "address", "text", false, "Nagpur"))));

    private final JdbcClient db;
    private final AccessService access;

    public DataController(JdbcClient db, AccessService access) {
        this.db = db;
        this.access = access;
    }

    private Entity entity(String key, HttpServletRequest req, boolean write) {
        Entity e = ENTITIES.stream().filter(x -> x.key().equals(key)).findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown data type"));
        AuthController.User u = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        var p = access.forUser(u).get(e.module());
        if (p == null || (write ? !p.edit() : !p.view())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Your role cannot " + (write ? "import" : "export") + " " + e.label().toLowerCase());
        }
        return e;
    }

    @GetMapping("/entities")
    public List<Entity> entities(HttpServletRequest req) {
        AuthController.User u = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        var perms = access.forUser(u);
        return ENTITIES.stream().filter(e -> perms.get(e.module()) != null && perms.get(e.module()).view()).toList();
    }

    @GetMapping("/{key}/export")
    public List<Map<String, Object>> export(@PathVariable String key, HttpServletRequest req) {
        Entity e = entity(key, req, false);
        String cols = String.join(", ", e.fields().stream().map(Field::column).toList());
        return db.sql("select " + cols + " from " + e.table() + " where tenant_id=? order by id").param(Tenant.id()).query().listOfRows()
                .stream().map(r -> {
                    Map<String, Object> m = new LinkedHashMap<>();
                    for (Field fd : e.fields()) m.put(fd.key(), r.get(fd.column()));
                    return m;
                }).toList();
    }

    public record ImportRequest(List<Map<String, String>> rows, boolean dryRun, String mode) {}

    public record RowError(int row, String field, String message) {}

    @PostMapping("/{key}/import")
    @Transactional
    public Map<String, Object> importRows(@PathVariable String key, @RequestBody ImportRequest body, HttpServletRequest req) {
        Entity e = entity(key, req, true);
        List<Map<String, String>> rows = body.rows() == null ? List.of() : body.rows();
        if (rows.size() > 5000) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Import up to 5,000 rows at a time");
        boolean insertOnly = "INSERT".equals(body.mode());
        List<RowError> errors = new ArrayList<>();
        int inserted = 0, updated = 0, skipped = 0;
        for (int i = 0; i < rows.size(); i++) {
            Map<String, String> raw = rows.get(i);
            int rowNo = i + 2; // header is row 1 in the source file
            Map<String, Object> values = new LinkedHashMap<>();
            boolean ok = true;
            for (Field fd : e.fields()) {
                String v = raw.get(fd.key());
                v = v == null ? null : v.trim();
                if (v == null || v.isEmpty()) {
                    if (fd.required()) { errors.add(new RowError(rowNo, fd.label(), "Required")); ok = false; }
                    continue;
                }
                try {
                    values.put(fd.column(), convert(fd.type(), v));
                } catch (IllegalArgumentException ex) {
                    errors.add(new RowError(rowNo, fd.label(), ex.getMessage()));
                    ok = false;
                }
            }
            if (!ok) { skipped++; continue; }
            Long existing = findExisting(e, values);
            if (existing != null && insertOnly) {
                errors.add(new RowError(rowNo, null, "Already exists — skipped (insert-only mode)"));
                skipped++;
                continue;
            }
            if (body.dryRun()) {
                if (existing == null) inserted++; else updated++;
                continue;
            }
            if (existing == null) { insert(e, values); inserted++; } else { update(e, existing, values); updated++; }
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("total", rows.size());
        out.put("inserted", inserted);
        out.put("updated", updated);
        out.put("skipped", skipped);
        out.put("errors", errors);
        out.put("dryRun", body.dryRun());
        return out;
    }

    private Long findExisting(Entity e, Map<String, Object> v) {
        String t = Tenant.id();
        return switch (e.key()) {
            case "patients" -> {
                Long id = v.get("uhid") == null ? null : one("select id from patient where tenant_id=? and uhid=?", t, v.get("uhid"));
                yield id != null || v.get("phone") == null ? id
                        : one("select id from patient where tenant_id=? and phone=? and lower(full_name)=lower(?)", t, v.get("phone"), v.get("full_name"));
            }
            case "doctors" -> one("select id from doctor where tenant_id=? and lower(full_name)=lower(?)", t, v.get("full_name"));
            case "services" -> one("select id from service where tenant_id=? and upper(code)=upper(?)", t, v.get("code"));
            case "labTests" -> one("select id from lab_test where tenant_id=? and upper(code)=upper(?)", t, v.get("code"));
            case "inventory" -> {
                Long id = v.get("sku") == null ? null : one("select id from inventory_item where tenant_id=? and sku=?", t, v.get("sku"));
                yield id != null ? id : one("select id from inventory_item where tenant_id=? and lower(name)=lower(?)", t, v.get("name"));
            }
            case "suppliers" -> one("select id from supplier where tenant_id=? and lower(name)=lower(?)", t, v.get("name"));
            default -> null;
        };
    }

    private Long one(String sql, Object... params) {
        return db.sql(sql + " order by id limit 1").params(params).query(Long.class).optional().orElse(null);
    }

    private void insert(Entity e, Map<String, Object> values) {
        Map<String, Object> v = new LinkedHashMap<>(values);
        switch (e.key()) {
            case "patients" -> {
                if (v.get("uhid") == null) {
                    long next = db.sql("select coalesce(max(id),0)+1 from patient").query(Long.class).single();
                    String uhid = "UH" + String.format("%06d", next);
                    while (one("select id from patient where tenant_id=? and uhid=?", Tenant.id(), uhid) != null) {
                        next++;
                        uhid = "UH" + String.format("%06d", next);
                    }
                    v.put("uhid", uhid);
                }
            }
            case "doctors" -> { v.putIfAbsent("fee", BigDecimal.ZERO); v.putIfAbsent("color", "#0f766e"); v.put("active", true); }
            case "services" -> v.putIfAbsent("tax_pct", BigDecimal.ZERO);
            case "labTests" -> { v.putIfAbsent("category", "Biochemistry"); v.putIfAbsent("sample", "Blood"); v.putIfAbsent("tat_hours", 24); v.put("active", true); }
            case "inventory" -> {
                if (v.get("sku") == null) {
                    long n = db.sql("select count(*)+1 from inventory_item where tenant_id=?").param(Tenant.id()).query(Long.class).single();
                    v.put("sku", "ITM-" + String.format("%04d", n));
                }
                v.putIfAbsent("category", "Tablet"); v.putIfAbsent("qty", 0); v.putIfAbsent("reorder_level", 10); v.putIfAbsent("mrp", BigDecimal.ZERO);
            }
            case "suppliers" -> v.put("active", true);
            case "otProcedures" -> { v.computeIfPresent("anaesthesia", (k, x) -> x.toString().toUpperCase()); v.put("active", true); }
            default -> { }
        }
        v.put("tenant_id", Tenant.id());
        String cols = String.join(", ", v.keySet());
        String qs = String.join(", ", v.keySet().stream().map(k -> "?").toList());
        db.sql("insert into " + e.table() + " (" + cols + ") values (" + qs + ")").params(new ArrayList<>(v.values())).update();
        if ("inventory".equals(e.key()) && v.get("qty") instanceof Integer q && q != 0) {
            Long id = one("select id from inventory_item where tenant_id=? and sku=?", Tenant.id(), v.get("sku"));
            db.sql("insert into stock_txn (tenant_id, item_id, txn_type, qty, ref) values (?,?,?,?,?)").params(Tenant.id(), id, "IMPORT", q, "Opening stock (import)").update();
        }
    }

    private void update(Entity e, long id, Map<String, Object> values) {
        if (values.isEmpty()) return;
        Map<String, Object> v = new LinkedHashMap<>(values);
        Integer before = null;
        if ("inventory".equals(e.key()) && v.containsKey("qty")) {
            before = db.sql("select qty from inventory_item where id=?").param(id).query(Integer.class).single();
        }
        String set = String.join(", ", v.keySet().stream().map(k -> k + "=?").toList());
        List<Object> params = new ArrayList<>(v.values());
        params.add(Tenant.id());
        params.add(id);
        db.sql("update " + e.table() + " set " + set + " where tenant_id=? and id=?").params(params).update();
        if (before != null && v.get("qty") instanceof Integer q && q - before != 0) {
            db.sql("insert into stock_txn (tenant_id, item_id, txn_type, qty, ref) values (?,?,?,?,?)").params(Tenant.id(), id, "IMPORT", q - before, "Stock correction (import)").update();
        }
    }

    private static DateTimeFormatter ci(String p) {
        return new java.time.format.DateTimeFormatterBuilder().parseCaseInsensitive().appendPattern(p).toFormatter(java.util.Locale.ENGLISH);
    }

    /** Full dates (day first, Indian convention) and month-year forms common on medicine packs (taken as month end). */
    private static final List<DateTimeFormatter> DATES = List.of(DateTimeFormatter.ISO_LOCAL_DATE,
            ci("d/M/yyyy"), ci("d-M-yyyy"), ci("d.M.yyyy"), ci("d-MMM-yyyy"), ci("d MMM yyyy"), ci("d/M/yy"), ci("d-MMM-yy"));
    private static final List<DateTimeFormatter> MONTHS = List.of(ci("M/yyyy"), ci("M-yyyy"), ci("MMM yyyy"), ci("MMM-yyyy"),
            ci("MMMM yyyy"), ci("M/yy"), ci("MMM-yy"), ci("MMM yy"), ci("yyyy-MM"));

    static Object convert(String type, String v) {
        switch (type) {
            case "number":
                try { return new BigDecimal(v.replace(",", "").replace("₹", "").trim()); } catch (NumberFormatException ex) { throw new IllegalArgumentException("Not a number: " + v); }
            case "int":
                try { return new BigDecimal(v.replace(",", "").trim()).intValueExact(); } catch (ArithmeticException | NumberFormatException ex) { throw new IllegalArgumentException("Not a whole number: " + v); }
            case "date":
                String d = v.length() > 10 && v.charAt(10) == 'T' ? v.substring(0, 10) : v; // Excel/ISO date-times
                for (DateTimeFormatter f : DATES) {
                    try { return LocalDate.parse(d, f); } catch (DateTimeParseException ignored) { /* next */ }
                }
                for (DateTimeFormatter f : MONTHS) {
                    try { return java.time.YearMonth.parse(d, f).atEndOfMonth(); } catch (DateTimeParseException ignored) { /* next */ }
                }
                throw new IllegalArgumentException("Unrecognised date: " + v + " (use YYYY-MM-DD, DD/MM/YYYY or MM/YYYY)");
            case "gender":
                String g = v.toUpperCase();
                if (g.startsWith("M")) return "M";
                if (g.startsWith("F")) return "F";
                if (g.startsWith("O") || g.startsWith("T")) return "O";
                throw new IllegalArgumentException("Gender must be M, F or O");
            default:
                return v.length() > 300 ? v.substring(0, 300) : v;
        }
    }
}
