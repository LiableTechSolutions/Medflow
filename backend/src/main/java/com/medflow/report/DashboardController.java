package com.medflow.report;

import com.medflow.platform.Tenant;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/dashboard")
public class DashboardController {
    private final JdbcClient db;

    public DashboardController(JdbcClient db) {
        this.db = db;
    }

    public record DayRevenue(String day, BigDecimal amount) {}

    public record Count(String label, long value) {}

    @GetMapping
    public Map<String, Object> dashboard() {
        LocalDate today = LocalDate.now();
        String t = Tenant.id();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("appointmentsToday", count("select count(*) from appointment where tenant_id=? and appt_date=?", t, today));
        out.put("completedToday", count("select count(*) from appointment where tenant_id=? and appt_date=? and status='COMPLETED'", t, today));
        out.put("patientsTotal", count("select count(*) from patient where tenant_id=?", t));
        out.put("newPatientsToday", count("select count(*) from patient where tenant_id=? and cast(created_at as date)=?", t, today));
        out.put("queueWaiting", count("select count(*) from queue_token where tenant_id=? and status='WAITING'", t));
        out.put("labPending", count("select count(*) from lab_order where tenant_id=? and status in ('ORDERED','COLLECTED')", t));
        out.put("lowStock", count("select count(*) from (select sku from inventory_item where tenant_id=? and active=true group by sku having sum(qty) <= max(reorder_level)) x", t));
        out.put("revenueToday", money("select coalesce(sum(p.amount),0) from payment p join invoice i on i.id=p.invoice_id "
                + "where i.tenant_id=? and cast(p.paid_at as date)=?", t, today));
        out.put("outstanding", money("select coalesce(sum(total-paid),0) from invoice where tenant_id=?", t));

        List<DayRevenue> week = new ArrayList<>();
        for (int i = 6; i >= 0; i--) {
            LocalDate d = today.minusDays(i);
            week.add(new DayRevenue(d.getDayOfWeek().toString().substring(0, 3),
                    money("select coalesce(sum(p.amount),0) from payment p join invoice i on i.id=p.invoice_id "
                            + "where i.tenant_id=? and cast(p.paid_at as date)=?", t, d)));
        }
        out.put("revenueWeek", week);
        out.put("byDoctor", db.sql("""
                select d.full_name as label, count(a.id) as \"value\" from doctor d
                left join appointment a on a.doctor_id=d.id and a.appt_date=?
                where d.tenant_id=? group by d.full_name order by 2 desc""")
                .params(today, t).query(Count.class).list());
        out.put("byStatus", db.sql("""
                select status as label, count(*) as \"value\" from appointment where tenant_id=? and appt_date=?
                group by status order by 2 desc""").params(t, today).query(Count.class).list());
        out.put("paymentMix", db.sql("""
                select p.method as label, count(*) as \"value\" from payment p join invoice i on i.id=p.invoice_id
                where i.tenant_id=? group by p.method""").param(t).query(Count.class).list());
        return out;
    }

    private long count(String sql, Object... params) {
        return db.sql(sql).params(params).query(Long.class).single();
    }

    private BigDecimal money(String sql, Object... params) {
        return db.sql(sql).params(params).query(BigDecimal.class).single();
    }
}
