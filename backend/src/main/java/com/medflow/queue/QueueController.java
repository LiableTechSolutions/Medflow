package com.medflow.queue;

import com.medflow.platform.Tenant;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/queues")
public class QueueController {
    private final JdbcClient db;

    public QueueController(JdbcClient db) {
        this.db = db;
    }

    public record QueueDef(Long id, String code, String name, int waiting, int servedToday, Integer avgWaitMin) {}

    public record Token(Long id, String tokenNo, Long patientId, String patientName, int priority, String status,
                        LocalDateTime issuedAt, LocalDateTime calledAt) {}

    static final String TOKEN_COLS = "id, token_no, patient_id, patient_name, priority, status, issued_at, called_at";

    @GetMapping
    public List<QueueDef> queues() {
        List<QueueDef> defs = db.sql("""
                select q.id, q.code, q.name,
                  (select count(*) from queue_token t where t.queue_id=q.id and t.status='WAITING') as waiting,
                  (select count(*) from queue_token t where t.queue_id=q.id and t.status in ('CALLED','DONE')
                     and cast(t.issued_at as date)=current_date) as served_today,
                  cast(null as int) as avg_wait_min
                from queue_def q where q.tenant_id=? order by q.id""")
                .param(Tenant.id()).query(QueueDef.class).list();
        return defs.stream().map(d -> new QueueDef(d.id(), d.code(), d.name(), d.waiting(), d.servedToday(),
                avgWait(d.id()))).toList();
    }

    private Integer avgWait(long queueId) {
        List<LocalDateTime[]> rows = db.sql("select issued_at, called_at from queue_token where queue_id=? "
                        + "and called_at is not null and cast(issued_at as date)=current_date")
                .param(queueId)
                .query((rs, i) -> new LocalDateTime[]{rs.getTimestamp(1).toLocalDateTime(), rs.getTimestamp(2).toLocalDateTime()})
                .list();
        if (rows.isEmpty()) return null;
        long total = rows.stream().mapToLong(r -> java.time.Duration.between(r[0], r[1]).toMinutes()).sum();
        return (int) (total / rows.size());
    }

    @GetMapping("/{queueId}/tokens")
    public List<Token> tokens(@PathVariable long queueId) {
        return db.sql("select " + TOKEN_COLS + """
                 from queue_token where queue_id=? and tenant_id=? and status in ('WAITING','CALLED')
                order by case when status='CALLED' then 0 else 1 end, priority desc, id""")
                .params(queueId, Tenant.id()).query(Token.class).list();
    }

    @PostMapping("/{queueId}/tokens")
    @Transactional
    public Token issue(@PathVariable long queueId, @RequestBody Map<String, Object> body) {
        String code = db.sql("select code from queue_def where id=? and tenant_id=?")
                .params(queueId, Tenant.id()).query(String.class).optional()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Queue not found"));
        long seq = db.sql("select count(*)+1 from queue_token where queue_id=? and cast(issued_at as date)=current_date")
                .param(queueId).query(Long.class).single();
        String tokenNo = code + "-" + String.format("%03d", seq);
        Object rawName = body.get("patientName");
        String name = rawName == null || rawName.toString().isBlank() ? "Walk-in" : rawName.toString();
        int priority = body.get("priority") == null ? 0 : Integer.parseInt(body.get("priority").toString());
        Long patientId = body.get("patientId") == null ? null : Long.valueOf(body.get("patientId").toString());
        db.sql("insert into queue_token (tenant_id, queue_id, token_no, patient_id, patient_name, priority) values (?,?,?,?,?,?)")
                .params(Tenant.id(), queueId, tokenNo, patientId, name, priority).update();
        return db.sql("select " + TOKEN_COLS + " from queue_token where queue_id=? and token_no=? order by id desc limit 1")
                .params(queueId, tokenNo).query(Token.class).single();
    }

    @PostMapping("/{queueId}/call-next")
    @Transactional
    public List<Token> callNext(@PathVariable long queueId) {
        db.sql("update queue_token set status='DONE', done_at=current_timestamp where queue_id=? and tenant_id=? and status='CALLED'")
                .params(queueId, Tenant.id()).update();
        db.sql("""
                update queue_token set status='CALLED', called_at=current_timestamp where id = (
                  select id from queue_token where queue_id=? and tenant_id=? and status='WAITING'
                  order by priority desc, id limit 1)""")
                .params(queueId, Tenant.id()).update();
        return tokens(queueId);
    }

    @PutMapping("/tokens/{tokenId}")
    public Map<String, String> setStatus(@PathVariable long tokenId, @RequestBody Map<String, String> body) {
        String status = body.get("status");
        if (!List.of("WAITING", "SKIPPED", "DONE").contains(status)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown status");
        }
        db.sql("update queue_token set status=? where id=? and tenant_id=?").params(status, tokenId, Tenant.id()).update();
        return Map.of("status", status);
    }
}
