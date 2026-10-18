package com.medflow.pharmacy;

import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import com.medflow.platform.Tenant;
import jakarta.servlet.http.HttpServletRequest;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Medicines and stock. One row per batch; rows with the same SKU are the batches of one medicine and share its
 * details (name, generic, pack size, GST, schedule, rack, barcode, reorder level). Batch-level: batch, expiry, quantity,
 * MRP and purchase rate (both per pack). Quantity is in units, so strips can be sold loose.
 */
@RestController
@RequestMapping("/api/v1/inventory")
public class InventoryController {
    static final Set<String> SCHEDULES = Set.of("", "OTC", "H", "H1", "X", "G");
    static final String COLS = """
            id, sku, name, category, batch, expiry, qty, reorder_level, mrp, generic_name, manufacturer, pack_size, hsn, gst_pct,
            schedule, rack, purchase_rate, barcode, active""";
    private final JdbcClient db;

    public InventoryController(JdbcClient db) {
        this.db = db;
    }

    public record Item(Long id, String sku, String name, String category, String batch, LocalDate expiry, int qty, int reorderLevel,
                       BigDecimal mrp, String genericName, String manufacturer, Integer packSize, String hsn, BigDecimal gstPct,
                       String schedule, String rack, BigDecimal purchaseRate, String barcode, Boolean active) {}

    @GetMapping
    public List<Item> list() {
        return db.sql("select " + COLS + " from inventory_item where tenant_id=? order by name, expiry nulls last").param(Tenant.id())
                .query(Item.class).list();
    }

    /** Barcode scanner / exact code: the batches of the medicine with that barcode or SKU. */
    @GetMapping("/lookup")
    public List<Item> lookup(@RequestParam String code) {
        return db.sql("select " + COLS + " from inventory_item where tenant_id=? and (barcode=? or upper(sku)=upper(?)) order by expiry nulls last")
                .params(Tenant.id(), code.trim(), code.trim()).query(Item.class).list();
    }

    /** Other medicines with the same generic name (salt), in stock — for substitution. */
    @GetMapping("/substitutes")
    public List<Item> substitutes(@RequestParam String sku) {
        String generic = db.sql("select max(generic_name) from inventory_item where tenant_id=? and sku=?").params(Tenant.id(), sku)
                .query(String.class).optional().orElse(null);
        if (generic == null || generic.isBlank()) return List.of();
        return db.sql("select " + COLS + " from inventory_item where tenant_id=? and lower(generic_name)=lower(?) and sku<>? and qty>0 and active=true"
                        + " and (expiry is null or expiry >= current_date) order by name, expiry nulls last")
                .params(Tenant.id(), generic, sku).query(Item.class).list();
    }

    /**
     * Save a batch. New row: a new medicine (SKU made up if empty) or, when the SKU exists, a new batch of it (medicine
     * details copied). Existing row: batch fields on this row, medicine details on every batch of the SKU.
     */
    @PostMapping
    @Transactional
    public List<Item> save(@RequestBody Item i) {
        if (i.name() == null || i.name().isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter the medicine name");
        String schedule = i.schedule() == null ? "" : i.schedule().trim().toUpperCase();
        if (!SCHEDULES.contains(schedule)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Schedule must be OTC, H, H1, X or G");
        int pack = i.packSize() == null || i.packSize() < 1 ? 1 : i.packSize();
        if (i.id() == null) {
            String sku = i.sku() == null || i.sku().isBlank() ? null : i.sku().trim();
            if (sku == null) {
                long n = db.sql("select count(distinct sku)+1 from inventory_item where tenant_id=?").param(Tenant.id()).query(Long.class).single();
                sku = "MED-" + String.format("%04d", n);
                while (db.sql("select count(*) from inventory_item where tenant_id=? and sku=?").params(Tenant.id(), sku).query(Long.class).single() > 0) {
                    sku = "MED-" + String.format("%04d", ++n);
                }
            }
            if (i.batch() != null && !i.batch().isBlank() && db.sql("select count(*) from inventory_item where tenant_id=? and sku=? and upper(batch)=upper(?)")
                    .params(Tenant.id(), sku, i.batch().trim()).query(Long.class).single() > 0) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Batch " + i.batch() + " already exists for this medicine — receive stock into it instead");
            }
            Long first = db.sql("select id from inventory_item where tenant_id=? and sku=? order by id").params(Tenant.id(), sku).query(Long.class).list().stream().findFirst().orElse(null);
            if (first != null) {
                // A new batch of an existing medicine takes the medicine's current details (not whatever the screen sent).
                db.sql("""
                        insert into inventory_item (tenant_id, sku, name, category, batch, expiry, qty, reorder_level, mrp, generic_name, manufacturer,
                          pack_size, hsn, gst_pct, schedule, rack, purchase_rate, barcode, active)
                        select tenant_id, sku, name, category, ?, ?, ?, reorder_level, ?, generic_name, manufacturer, pack_size, hsn, gst_pct, schedule,
                          rack, ?, barcode, active from inventory_item where id=?""")
                        .params(blank(i.batch()), i.expiry(), Math.max(0, i.qty()), nz(i.mrp()), nz(i.purchaseRate()), first).update();
            } else {
                db.sql("insert into inventory_item (tenant_id, sku, name, category, batch, expiry, qty, reorder_level, mrp, generic_name, manufacturer, "
                                + "pack_size, hsn, gst_pct, schedule, rack, purchase_rate, barcode, active) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
                        .params(Tenant.id(), sku, i.name().trim(), i.category() == null ? "Tablet" : i.category(), blank(i.batch()), i.expiry(),
                                Math.max(0, i.qty()), i.reorderLevel(), nz(i.mrp()), blank(i.genericName()), blank(i.manufacturer()), pack,
                                blank(i.hsn()), i.gstPct() == null ? new BigDecimal("12") : i.gstPct(), schedule, blank(i.rack()), nz(i.purchaseRate()),
                                blank(i.barcode()), i.active() == null || i.active()).update();
            }
            if (i.qty() > 0) {
                long id = db.sql("select max(id) from inventory_item where tenant_id=? and sku=?").params(Tenant.id(), sku).query(Long.class).single();
                db.sql("insert into stock_txn (tenant_id, item_id, txn_type, qty, ref, user_name) values (?,?,?,?,?,?)")
                        .params(Tenant.id(), id, "IN", i.qty(), "Opening stock", null).update();
            }
        } else {
            String sku = db.sql("select sku from inventory_item where tenant_id=? and id=?").params(Tenant.id(), i.id()).query(String.class)
                    .optional().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Item not found"));
            db.sql("update inventory_item set batch=?, expiry=?, mrp=?, purchase_rate=? where tenant_id=? and id=?")
                    .params(blank(i.batch()), i.expiry(), nz(i.mrp()), nz(i.purchaseRate()), Tenant.id(), i.id()).update();
            masterUpdate(sku, i, schedule, pack);
        }
        return list();
    }

    private void masterUpdate(String sku, Item i, String schedule, int pack) {
        db.sql("""
                update inventory_item set name=?, category=?, reorder_level=?, generic_name=?, manufacturer=?, pack_size=?, hsn=?, gst_pct=?,
                  schedule=?, rack=?, barcode=?, active=? where tenant_id=? and sku=?""")
                .params(i.name().trim(), i.category() == null ? "Tablet" : i.category(), i.reorderLevel(), blank(i.genericName()), blank(i.manufacturer()),
                        pack, blank(i.hsn()), i.gstPct() == null ? new BigDecimal("12") : i.gstPct(), schedule, blank(i.rack()), blank(i.barcode()),
                        i.active() == null || i.active(), Tenant.id(), sku).update();
    }

    /** Stock in (positive) or out / write-off (negative), with a reason. */
    @PostMapping("/{id}/adjust")
    public List<Item> adjust(@PathVariable long id, @RequestBody Map<String, Object> body, HttpServletRequest req) {
        int delta = body.get("delta") == null ? 0 : ((Number) body.get("delta")).intValue();
        if (delta == 0) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter a quantity");
        int n = db.sql("update inventory_item set qty = qty + ? where tenant_id=? and id=? and qty + ? >= 0")
                .params(delta, Tenant.id(), id, delta).update();
        if (n == 0) throw new ResponseStatusException(HttpStatus.CONFLICT, "Not enough stock");
        AuthController.User user = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        Object ref = body.get("ref");
        db.sql("insert into stock_txn (tenant_id, item_id, txn_type, qty, ref, user_name) values (?,?,?,?,?,?)")
                .params(Tenant.id(), id, delta >= 0 ? "IN" : "OUT", delta,
                        ref == null || ref.toString().isBlank() ? (delta >= 0 ? "Stock received" : "Issued / write-off") : ref.toString(),
                        user == null ? null : user.fullName()).update();
        return list();
    }

    static String blank(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }

    static BigDecimal nz(BigDecimal b) {
        return b == null ? BigDecimal.ZERO : b;
    }
}
