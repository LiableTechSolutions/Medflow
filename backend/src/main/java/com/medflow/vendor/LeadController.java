package com.medflow.vendor;

import com.medflow.platform.*;

import java.time.LocalDateTime;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Demo requests from the product landing page. Managing them lives in {@link PlatformController}. */
@RestController
@RequestMapping("/api/v1/public/leads")
public class LeadController {
    private final JdbcClient db;

    public LeadController(JdbcClient db) {
        this.db = db;
    }

    public record Lead(Long id, String fullName, String email, String phone, String organisation, String segment,
                       String size, String message, String status, LocalDateTime createdAt) {}

    @PostMapping
    public Map<String, String> create(@RequestBody Lead l) {
        if (l.fullName() == null || l.fullName().isBlank() || l.email() == null || !l.email().contains("@")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Name and a valid email are required");
        }
        db.sql("insert into sales_lead (full_name, email, phone, organisation, segment, size, message) values (?,?,?,?,?,?,?)")
                .params(trim(l.fullName(), 200), trim(l.email(), 200), trim(l.phone(), 30), trim(l.organisation(), 200),
                        trim(l.segment(), 50), trim(l.size(), 50), trim(l.message(), 1000)).update();
        return Map.of("status", "received");
    }

    private static String trim(String v, int max) {
        if (v == null) return null;
        String t = v.trim();
        return t.length() > max ? t.substring(0, max) : t;
    }
}
