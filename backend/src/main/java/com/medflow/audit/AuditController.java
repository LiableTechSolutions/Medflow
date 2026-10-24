package com.medflow.audit;

import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import com.medflow.platform.Tenant;
import jakarta.servlet.http.HttpServletRequest;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Audit log viewer for administrators: filter by date, person, record type, record id or words. */
@RestController
@RequestMapping("/api/v1/audit")
public class AuditController {
    private final JdbcClient db;

    public AuditController(JdbcClient db) {
        this.db = db;
    }

    @GetMapping
    public List<Map<String, Object>> list(@RequestParam(required = false) LocalDate from, @RequestParam(required = false) LocalDate to,
                                          @RequestParam(required = false) String user, @RequestParam(required = false) String entity,
                                          @RequestParam(required = false) String entityId, @RequestParam(required = false) String q,
                                          HttpServletRequest req) {
        AuthController.User me = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        if (!me.isAdmin()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only an administrator can see the audit log");
        LocalDate f = from == null ? LocalDate.now().minusDays(7) : from, t = to == null ? LocalDate.now() : to;
        StringBuilder sql = new StringBuilder("""
                select id, at, user_email, action, entity, entity_id, path, status, before_json, after_json, request, ip
                from audit_log where tenant_id=? and at >= ? and at < ?""");
        List<Object> args = new ArrayList<>(List.of(Tenant.id(), f.atStartOfDay(), t.plusDays(1).atStartOfDay()));
        if (user != null && !user.isBlank()) { sql.append(" and lower(user_email) like ?"); args.add("%" + user.trim().toLowerCase() + "%"); }
        if (entity != null && !entity.isBlank()) { sql.append(" and entity=?"); args.add(entity); }
        if (entityId != null && !entityId.isBlank()) { sql.append(" and entity_id=?"); args.add(entityId); }
        if (q != null && !q.isBlank()) {
            sql.append(" and (lower(coalesce(request,'')) like ? or lower(coalesce(after_json,'')) like ? or lower(path) like ?)");
            String like = "%" + q.trim().toLowerCase() + "%";
            args.add(like); args.add(like); args.add(like);
        }
        sql.append(" order by id desc limit 2000");
        return db.sql(sql.toString()).params(args).query().listOfRows();
    }
}
