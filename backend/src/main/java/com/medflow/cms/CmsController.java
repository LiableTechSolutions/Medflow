package com.medflow.cms;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.medflow.platform.Tenant;
import java.util.List;
import java.util.Optional;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/cms/pages")
public class CmsController {
    private final JdbcClient db;
    private final ObjectMapper json;

    public CmsController(JdbcClient db, ObjectMapper json) {
        this.db = db;
        this.json = json;
    }

    public record Page(Long id, String slug, String title, String body, String status, JsonNode sections) {}

    public record SavePage(String slug, String title, String body, String status, JsonNode sections) {}

    Page map(java.sql.ResultSet rs) throws java.sql.SQLException {
        JsonNode sections = null;
        try {
            String s = rs.getString(6);
            sections = s == null ? json.createArrayNode() : json.readTree(s);
        } catch (JsonProcessingException e) {
            sections = json.createArrayNode();
        }
        return new Page(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5), sections);
    }

    @GetMapping
    public List<Page> list() {
        return db.sql("select id, slug, title, body, status, sections from cms_page where tenant_id=? order by id")
                .param(Tenant.id()).query((rs, i) -> map(rs)).list();
    }

    public Optional<Page> find(String slug, boolean publishedOnly) {
        return db.sql("select id, slug, title, body, status, sections from cms_page where tenant_id=? and slug=?"
                        + (publishedOnly ? " and status='PUBLISHED'" : ""))
                .params(Tenant.id(), slug).query((rs, i) -> map(rs)).optional();
    }

    @PutMapping
    @Transactional
    public Page save(@RequestBody SavePage p) throws JsonProcessingException {
        if (p.slug() == null || p.slug().isBlank() || p.title() == null || p.title().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Slug and title are required");
        }
        String slug = p.slug().trim().toLowerCase().replaceAll("[^a-z0-9-]+", "-");
        String status = p.status() == null ? "DRAFT" : p.status();
        String sections = p.sections() == null ? "[]" : json.writeValueAsString(p.sections());
        int n = db.sql("update cms_page set title=?, body=?, status=?, sections=?, updated_at=current_timestamp "
                        + "where tenant_id=? and slug=?")
                .params(p.title(), p.body(), status, sections, Tenant.id(), slug).update();
        if (n == 0) {
            db.sql("insert into cms_page (tenant_id, slug, title, body, status, sections) values (?,?,?,?,?,?)")
                    .params(Tenant.id(), slug, p.title(), p.body(), status, sections).update();
        }
        return find(slug, false).orElseThrow();
    }
}
