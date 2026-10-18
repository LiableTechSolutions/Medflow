package com.medflow.platform;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Translation service. Base bundles ship as classpath JSON (i18n/messages_{locale}.json);
 * each workspace can override any key. The UI fetches the merged bundle at runtime.
 */
@RestController
@RequestMapping("/api/v1")
public class I18nController {
    /** Languages shipped with the product: i18n/locales.json plus a messages_{code}.json bundle each. */
    private volatile List<Map<String, String>> builtIn;
    private final JdbcClient db;
    private final ObjectMapper json;
    private final Map<String, Map<String, String>> base = new ConcurrentHashMap<>();

    public I18nController(JdbcClient db, ObjectMapper json) {
        this.db = db;
        this.json = json;
    }

    private Map<String, String> baseBundle(String locale) {
        return base.computeIfAbsent(locale, l -> {
            var res = new ClassPathResource("i18n/messages_" + l + ".json");
            if (!res.exists()) return Map.of();
            try (InputStream in = res.getInputStream()) {
                return json.readValue(in, new TypeReference<LinkedHashMap<String, String>>() {});
            } catch (IOException e) {
                throw new IllegalStateException("Cannot read bundle " + l, e);
            }
        });
    }

    private List<Map<String, String>> builtInLocales() {
        if (builtIn == null) {
            try (InputStream in = new ClassPathResource("i18n/locales.json").getInputStream()) {
                builtIn = json.readValue(in, new TypeReference<List<Map<String, String>>>() {});
            } catch (IOException e) {
                builtIn = List.of(Map.of("code", "en", "name", "English", "native", "English"));
            }
        }
        return builtIn;
    }

    /** Languages a workspace added itself (translated entirely through overrides). */
    private List<Map<String, String>> customLocales() {
        String raw = db.sql("select config_val from config_entry where tenant_id=? and scope='tenant' and config_key='i18n.custom'")
                .param(Tenant.id()).query(String.class).optional().orElse(null);
        if (raw == null || raw.isBlank()) return List.of();
        try {
            return json.readValue(raw, new TypeReference<List<Map<String, String>>>() {});
        } catch (IOException e) {
            return List.of();
        }
    }

    private List<Map<String, String>> allLocales() {
        List<Map<String, String>> out = new java.util.ArrayList<>(builtInLocales());
        for (Map<String, String> c : customLocales()) {
            if (out.stream().noneMatch(m -> m.get("code").equals(c.get("code")))) {
                Map<String, String> m = new LinkedHashMap<>(c);
                m.put("custom", "true");
                out.add(m);
            }
        }
        return out;
    }

    private void check(String locale) {
        if (allLocales().stream().noneMatch(m -> m.get("code").equals(locale))) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unsupported language");
        }
    }

    @GetMapping("/public/i18n")
    public List<Map<String, String>> locales() {
        return allLocales();
    }

    /** Merged bundle: base messages + this workspace's overrides. */
    @GetMapping("/public/i18n/{locale}")
    public Map<String, String> bundle(@PathVariable String locale) {
        check(locale);
        Map<String, String> out = new LinkedHashMap<>(baseBundle(locale));
        db.sql("select msg_key, msg_value from i18n_override where tenant_id=? and locale=?").params(Tenant.id(), locale)
                .query((rs, i) -> out.put(rs.getString(1), rs.getString(2))).list();
        return out;
    }

    /** Editor view: every key with English source, base translation and override. */
    @GetMapping("/i18n/{locale}/editor")
    public List<Map<String, String>> editor(@PathVariable String locale) {
        check(locale);
        Map<String, String> en = baseBundle("en");
        Map<String, String> loc = baseBundle(locale);
        Map<String, String> over = new LinkedHashMap<>();
        db.sql("select msg_key, msg_value from i18n_override where tenant_id=? and locale=?").params(Tenant.id(), locale)
                .query((rs, i) -> over.put(rs.getString(1), rs.getString(2))).list();
        return en.keySet().stream().map(k -> {
            Map<String, String> m = new LinkedHashMap<>();
            m.put("key", k);
            m.put("english", en.get(k));
            m.put("base", loc.getOrDefault(k, ""));
            m.put("override", over.getOrDefault(k, ""));
            return m;
        }).toList();
    }

    @PutMapping("/i18n/{locale}")
    @Transactional
    public Map<String, String> save(@PathVariable String locale, @RequestBody Map<String, String> overrides) {
        check(locale);
        overrides.forEach((k, v) -> {
            db.sql("delete from i18n_override where tenant_id=? and locale=? and msg_key=?").params(Tenant.id(), locale, k).update();
            if (v != null && !v.isBlank()) {
                db.sql("insert into i18n_override (tenant_id, locale, msg_key, msg_value) values (?,?,?,?)")
                        .params(Tenant.id(), locale, k, v.trim()).update();
            }
        });
        return bundle(locale);
    }

    /** Add a language for this workspace. Its labels start in English and are translated in Settings → Language. */
    @PostMapping("/i18n/locales")
    @Transactional
    public List<Map<String, String>> addLocale(@RequestBody Map<String, String> body) {
        String code = body.get("code") == null ? "" : body.get("code").trim().toLowerCase();
        String name = body.get("name") == null ? "" : body.get("name").trim();
        String nativeName = body.get("native") == null || body.get("native").isBlank() ? name : body.get("native").trim();
        if (!code.matches("[a-z]{2,3}(-[a-z0-9]{2,4})?") || name.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Give a language code (e.g. mr, ta, gu) and a name");
        }
        if (allLocales().stream().anyMatch(m -> m.get("code").equals(code))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "That language is already available");
        }
        List<Map<String, String>> custom = new java.util.ArrayList<>(customLocales());
        custom.add(Map.of("code", code, "name", name, "native", nativeName));
        saveCustom(custom);
        return allLocales();
    }

    @DeleteMapping("/i18n/locales/{code}")
    @Transactional
    public List<Map<String, String>> removeLocale(@PathVariable String code) {
        if (builtInLocales().stream().anyMatch(m -> m.get("code").equals(code))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Languages that ship with the product cannot be removed");
        }
        saveCustom(customLocales().stream().filter(m -> !code.equals(m.get("code"))).toList());
        db.sql("delete from i18n_override where tenant_id=? and locale=?").params(Tenant.id(), code).update();
        return allLocales();
    }

    private void saveCustom(List<Map<String, String>> custom) {
        String value;
        try {
            value = json.writeValueAsString(custom);
        } catch (IOException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Could not save");
        }
        int n = db.sql("update config_entry set config_val=? where tenant_id=? and scope='tenant' and config_key='i18n.custom'").params(value, Tenant.id()).update();
        if (n == 0) db.sql("insert into config_entry (tenant_id, scope, config_key, config_val) values (?, 'tenant', 'i18n.custom', ?)").params(Tenant.id(), value).update();
    }
}
