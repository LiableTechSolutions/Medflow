package com.medflow.pharmacy;

import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import com.medflow.platform.Tenant;
import jakarta.servlet.http.HttpServletRequest;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Physical stock count: take a snapshot of the system quantities (all stock, one category or one rack), enter what is
 * actually on the shelf, review the differences, then apply — each difference becomes a COUNT entry in the stock ledger.
 */
@RestController
@RequestMapping("/api/v1/pharmacy/stock-counts")
public class StockCountController {
    private final JdbcClient db;
    private final PharmacyController pharmacy;

    public StockCountController(JdbcClient db, PharmacyController pharmacy) {
        this.db = db;
        this.pharmacy = pharmacy;
    }

    public record NewCount(String category, String rack, String note) {}

    @GetMapping
    public List<Map<String, Object>> list() {
        return db.sql("""
                select c.id, c.count_no, c.scope, c.status, c.note, c.created_by, c.created_at, c.applied_at,
                  (select count(*) from stock_count_item i where i.count_id = c.id) as lines,
                  (select count(*) from stock_count_item i where i.count_id = c.id and i.counted_qty is not null) as counted,
                  (select count(*) from stock_count_item i where i.count_id = c.id and i.counted_qty is not null and i.counted_qty <> i.system_qty) as differences
                from stock_count c where c.tenant_id=? order by c.id desc""").param(Tenant.id()).query().listOfRows();
    }

    @PostMapping
    @Transactional
    public Map<String, Object> create(@RequestBody NewCount req, HttpServletRequest http) {
        String t = Tenant.id();
        AuthController.User user = (AuthController.User) http.getAttribute(AuthInterceptor.USER_ATTR);
        String cat = InventoryController.blank(req.category()), rack = InventoryController.blank(req.rack());
        String scope = cat == null && rack == null ? "All stock" : (cat == null ? "" : "Category " + cat) + (cat != null && rack != null ? " · " : "") + (rack == null ? "" : "Rack " + rack);
        String no = pharmacy.nextNo("SC-", "stock_count", "count_no");
        db.sql("insert into stock_count (tenant_id, count_no, scope, note, created_by) values (?,?,?,?,?)")
                .params(t, no, scope, InventoryController.blank(req.note()), user.fullName()).update();
        long id = db.sql("select id from stock_count where tenant_id=? and count_no=?").params(t, no).query(Long.class).single();
        int n = db.sql("""
                insert into stock_count_item (count_id, item_id, system_qty)
                select ?, id, qty from inventory_item where tenant_id=? and active=true and (? is null or category=?) and (? is null or rack=?)""")
                .params(id, t, cat, cat, rack, rack).update();
        if (n == 0) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "No medicines match " + scope);
        return get(id);
    }

    @GetMapping("/{id}")
    public Map<String, Object> get(@PathVariable long id) {
        Map<String, Object> out = new LinkedHashMap<>(db.sql("select id, count_no, scope, status, note, created_by, created_at, applied_at from stock_count where tenant_id=? and id=?")
                .params(Tenant.id(), id).query().listOfRows().stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Stock count not found")));
        out.put("items", db.sql("""
                select ci.id, ci.item_id, i.sku, i.name, i.batch, i.expiry, i.rack, i.category, i.barcode, ci.system_qty, ci.counted_qty,
                  i.mrp / i.pack_size as unit_price
                from stock_count_item ci join inventory_item i on i.id = ci.item_id where ci.count_id=? order by i.rack nulls last, i.name, i.expiry""")
                .param(id).query().listOfRows());
        return out;
    }

    /** Save counted quantities: {itemId: counted} (null clears a count). */
    @PutMapping("/{id}")
    @Transactional
    public Map<String, Object> save(@PathVariable long id, @RequestBody Map<String, Integer> counted) {
        open(id);
        counted.forEach((itemId, qty) -> {
            if (qty != null && qty < 0) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Counts can't be negative");
            db.sql("update stock_count_item set counted_qty=? where count_id=? and item_id=?").params(qty, id, Long.parseLong(itemId)).update();
        });
        return get(id);
    }

    @PostMapping("/{id}/apply")
    @Transactional
    public Map<String, Object> apply(@PathVariable long id, HttpServletRequest http) {
        String no = open(id);
        AuthController.User user = (AuthController.User) http.getAttribute(AuthInterceptor.USER_ATTR);
        String t = Tenant.id();
        for (Map<String, Object> r : db.sql("""
                select ci.item_id, ci.system_qty, ci.counted_qty, i.qty as now_qty from stock_count_item ci join inventory_item i on i.id = ci.item_id
                where ci.count_id=? and ci.counted_qty is not null""").param(id).query().listOfRows()) {
            // Sales since the snapshot still count: shelf now = counted − (system at snapshot − system now).
            int counted = ((Number) r.get("counted_qty")).intValue(), snap = ((Number) r.get("system_qty")).intValue(), now = ((Number) r.get("now_qty")).intValue();
            int target = Math.max(0, counted - (snap - now));
            int diff = target - now;
            if (diff == 0) continue;
            db.sql("update inventory_item set qty=? where tenant_id=? and id=?").params(target, t, r.get("item_id")).update();
            db.sql("insert into stock_txn (tenant_id, item_id, txn_type, qty, ref, user_name) values (?,?,?,?,?,?)")
                    .params(t, r.get("item_id"), "COUNT", diff, no + " · physical count", user.fullName()).update();
        }
        db.sql("update stock_count set status='APPLIED', applied_at=current_timestamp where id=?").param(id).update();
        return get(id);
    }

    private String open(long id) {
        Map<String, Object> c = db.sql("select count_no, status from stock_count where tenant_id=? and id=?").params(Tenant.id(), id).query().listOfRows()
                .stream().findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Stock count not found"));
        if (!"OPEN".equals(c.get("status"))) throw new ResponseStatusException(HttpStatus.CONFLICT, "This count is already applied");
        return (String) c.get("count_no");
    }
}
