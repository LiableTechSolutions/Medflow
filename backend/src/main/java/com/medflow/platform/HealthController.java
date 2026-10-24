package com.medflow.platform;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** For uptime checks and deploy scripts: is the server up, and can it reach its database? No sign-in needed. */
@RestController
public class HealthController {
    private final JdbcClient db;

    public HealthController(JdbcClient db) {
        this.db = db;
    }

    @GetMapping("/api/v1/public/health")
    public ResponseEntity<Map<String, String>> health() {
        Map<String, String> out = new LinkedHashMap<>();
        boolean dbUp;
        try {
            dbUp = db.sql("select 1").query(Integer.class).single() == 1;
        } catch (Exception e) {
            dbUp = false;
        }
        out.put("status", dbUp ? "UP" : "DOWN");
        out.put("database", dbUp ? "UP" : "DOWN");
        return ResponseEntity.status(dbUp ? 200 : 503).body(out);
    }
}
