package com.medflow.platform;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class ConfigController {
    private final JdbcClient db;

    public ConfigController(JdbcClient db) {
        this.db = db;
    }

    public record ModuleDto(String code, String name, String description, boolean enabled, boolean licensed) {}

    @GetMapping("/config")
    public Map<String, String> config() {
        Map<String, String> out = new LinkedHashMap<>();
        db.sql("select config_key, config_val from config_entry where tenant_id=? and scope='tenant' order by config_key")
                .param(Tenant.id())
                .query((rs, i) -> {
                    out.put(rs.getString(1), rs.getString(2));
                    return null;
                })
                .list();
        // Read-only: which product edition this workspace is (e.g. PHARMACY shows a pharmacy-only app).
        db.sql("select edition from tenant where id=?").param(Tenant.id()).query(String.class).optional()
                .ifPresent(e -> out.put("tenant.edition", e));
        return out;
    }

    @PutMapping("/config")
    @Transactional
    public Map<String, String> update(@RequestBody Map<String, String> values) {
        values.forEach((k, v) -> {
            if (k.startsWith("tenant.")) return; // read-only values
            int n = db.sql("update config_entry set config_val=? where tenant_id=? and scope='tenant' and config_key=?")
                    .params(v, Tenant.id(), k).update();
            if (n == 0) {
                db.sql("insert into config_entry (tenant_id, scope, config_key, config_val) values (?, 'tenant', ?, ?)")
                        .params(Tenant.id(), k, v).update();
            }
        });
        return config();
    }

    /** Every module, with whether it is in the workspace's plan; only licensed modules can be switched on. */
    @GetMapping("/modules")
    public List<ModuleDto> modules() {
        return db.sql("select code, name, description, enabled and licensed, licensed from module_registry where tenant_id=? order by sort_order")
                .param(Tenant.id())
                .query((rs, i) -> new ModuleDto(rs.getString(1), rs.getString(2), rs.getString(3), rs.getBoolean(4), rs.getBoolean(5)))
                .list();
    }

    /** The workspace admin can switch a licensed module on or off; licences are managed by the product team. */
    @PutMapping("/modules/{code}")
    public List<ModuleDto> toggle(@PathVariable String code, @RequestBody Map<String, Boolean> body) {
        int n = db.sql("update module_registry set enabled=? where tenant_id=? and code=? and licensed = true")
                .params(Boolean.TRUE.equals(body.get("enabled")), Tenant.id(), code).update();
        if (n == 0) throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.FORBIDDEN,
                "This module is not part of your plan. Contact your MedFlow account manager to add it.");
        return modules();
    }
}
