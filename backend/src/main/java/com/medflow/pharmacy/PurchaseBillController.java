package com.medflow.pharmacy;

import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import com.medflow.platform.Tenant;
import jakarta.servlet.http.HttpServletRequest;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Supplier bills (goods receipt) and supplier payments. Each bill line adds (packs + free packs) × pack size units to the
 * batch (created if new) and updates its expiry, MRP and purchase rate. Purchase rates are before GST; line amount =
 * (packs × rate − discount) + GST. Supplier due = bills − payments − returns to that supplier.
 */
@RestController
@RequestMapping("/api/v1/pharmacy")
public class PurchaseBillController {
    private final JdbcClient db;
    private final PharmacyController pharmacy;

    public PurchaseBillController(JdbcClient db, PharmacyController pharmacy) {
        this.db = db;
        this.pharmacy = pharmacy;
    }

    public record BillLine(Long itemId, String sku, String name, String category, String hsn, String batch, LocalDate expiry, int packs,
                           Integer freePacks, Integer packSize, BigDecimal rate, BigDecimal mrp, BigDecimal gstPct, BigDecimal discountPct) {}

    public record NewBill(Long supplierId, String billNo, LocalDate billDate, Long poId, BigDecimal discount, String notes,
                          BigDecimal paidNow, String payMethod, List<BillLine> lines) {}

    public record BillItem(Long id, Long itemId, String name, String batch, LocalDate expiry, int packs, int freePacks, int packSize,
                           BigDecimal rate, BigDecimal mrp, BigDecimal gstPct, BigDecimal discountPct, BigDecimal taxable, BigDecimal tax, BigDecimal amount) {}

    public record Bill(Long id, String entryNo, Long supplierId, String supplierName, String billNo, LocalDate billDate, Long poId,
                       BigDecimal subtotal, BigDecimal discount, BigDecimal taxable, BigDecimal tax, BigDecimal total, BigDecimal paid,
                       String notes, String createdBy, LocalDateTime createdAt, List<BillItem> items) {}

    /** A bill without its lines, as read from the table. */
    public record Head(Long id, String entryNo, Long supplierId, String supplierName, String billNo, LocalDate billDate, Long poId,
                       BigDecimal subtotal, BigDecimal discount, BigDecimal taxable, BigDecimal tax, BigDecimal total, BigDecimal paid,
                       String notes, String createdBy, LocalDateTime createdAt) {}

    public record SupplierPayment(Long supplierId, Long invoiceId, BigDecimal amount, String method, String ref, LocalDate paidOn) {}

    private static final String BILL = """
            select b.id, b.entry_no, b.supplier_id, s.name as supplier_name, b.bill_no, b.bill_date, b.po_id, b.subtotal, b.discount, b.taxable,
              b.tax, b.total, b.paid, b.notes, b.created_by, b.created_at from purchase_invoice b join supplier s on s.id = b.supplier_id""";

    private Bill withItems(Head b) {
        List<BillItem> items = db.sql("""
                select id, item_id, name, batch, expiry, packs, free_packs, pack_size, rate, mrp, gst_pct, discount_pct, taxable, tax, amount
                from purchase_invoice_item where invoice_id=? order by id""").param(b.id()).query(BillItem.class).list();
        return new Bill(b.id(), b.entryNo(), b.supplierId(), b.supplierName(), b.billNo(), b.billDate(), b.poId(), b.subtotal(), b.discount(),
                b.taxable(), b.tax(), b.total(), b.paid(), b.notes(), b.createdBy(), b.createdAt(), items);
    }

    @GetMapping("/purchase-bills")
    public List<Bill> bills(@RequestParam(required = false) LocalDate from, @RequestParam(required = false) LocalDate to,
                            @RequestParam(required = false) Long supplierId) {
        LocalDate f = from == null ? LocalDate.now().minusDays(90) : from, t = to == null ? LocalDate.now() : to;
        if (supplierId != null) {
            return db.sql(BILL + " where b.tenant_id=? and b.supplier_id=? order by b.bill_date desc, b.id desc").params(Tenant.id(), supplierId)
                    .query(Head.class).list().stream().map(this::withItems).toList();
        }
        return db.sql(BILL + " where b.tenant_id=? and b.bill_date >= ? and b.bill_date <= ? order by b.bill_date desc, b.id desc")
                .params(Tenant.id(), f, t).query(Head.class).list().stream().map(this::withItems).toList();
    }

    @GetMapping("/purchase-bills/{id}")
    public Bill bill(@PathVariable long id) {
        return db.sql(BILL + " where b.tenant_id=? and b.id=?").params(Tenant.id(), id).query(Head.class).optional().map(this::withItems)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Supplier bill not found"));
    }

    @PostMapping("/purchase-bills")
    @Transactional
    public Bill create(@RequestBody NewBill req, HttpServletRequest http) {
        String t = Tenant.id();
        AuthController.User user = (AuthController.User) http.getAttribute(AuthInterceptor.USER_ATTR);
        String supplier = db.sql("select name from supplier where tenant_id=? and id=?").params(t, req.supplierId()).query(String.class).optional()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose the supplier"));
        if (req.billNo() == null || req.billNo().isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter the supplier's bill number");
        if (db.sql("select count(*) from purchase_invoice where tenant_id=? and supplier_id=? and upper(bill_no)=upper(?)")
                .params(t, req.supplierId(), req.billNo().trim()).query(Long.class).single() > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Bill " + req.billNo() + " from " + supplier + " is already entered");
        }
        if (req.lines() == null || req.lines().stream().noneMatch(l -> l.packs() > 0 || (l.freePacks() != null && l.freePacks() > 0))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Add at least one medicine");
        }
        LocalDate billDate = req.billDate() == null ? LocalDate.now() : req.billDate();
        String entryNo = pharmacy.nextNo("GRN-", "purchase_invoice", "entry_no");
        db.sql("insert into purchase_invoice (tenant_id, entry_no, supplier_id, bill_no, bill_date, po_id, notes, created_by) values (?,?,?,?,?,?,?,?)")
                .params(t, entryNo, req.supplierId(), req.billNo().trim(), billDate, req.poId(), InventoryController.blank(req.notes()),
                        user == null ? null : user.fullName()).update();
        long id = db.sql("select id from purchase_invoice where tenant_id=? and entry_no=?").params(t, entryNo).query(Long.class).single();

        BigDecimal subtotal = BigDecimal.ZERO, lineDisc = BigDecimal.ZERO, taxable = BigDecimal.ZERO, tax = BigDecimal.ZERO;
        for (BillLine l : req.lines()) {
            int free = l.freePacks() == null ? 0 : Math.max(0, l.freePacks());
            if (l.packs() <= 0 && free == 0) continue;
            if (l.name() == null || l.name().isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Every line needs the medicine name");
            if (l.expiry() == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter the expiry date for " + l.name());
            if (l.expiry().isBefore(billDate)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, l.name() + " is already expired (" + l.expiry() + ")");
            int pack = l.packSize() == null || l.packSize() < 1 ? 1 : l.packSize();
            BigDecimal rate = InventoryController.nz(l.rate()), mrp = InventoryController.nz(l.mrp());
            BigDecimal gst = l.gstPct() == null ? new BigDecimal("12") : l.gstPct();
            BigDecimal dpct = l.discountPct() == null ? BigDecimal.ZERO : l.discountPct();
            BigDecimal gross = rate.multiply(BigDecimal.valueOf(Math.max(0, l.packs()))).setScale(2, RoundingMode.HALF_UP);
            BigDecimal d = gross.multiply(dpct).divide(PharmacyController.HUNDRED, 2, RoundingMode.HALF_UP);
            BigDecimal tx = gross.subtract(d), g = tx.multiply(gst).divide(PharmacyController.HUNDRED, 2, RoundingMode.HALF_UP);
            subtotal = subtotal.add(gross);
            lineDisc = lineDisc.add(d);
            taxable = taxable.add(tx);
            tax = tax.add(g);

            // Which medicine: the one picked, or the one with that SKU, or a new one.
            Map<String, Object> master = null;
            if (l.itemId() != null) {
                master = db.sql("select * from inventory_item where tenant_id=? and id=?").params(t, l.itemId()).query().listOfRows().stream().findFirst().orElse(null);
            } else if (l.sku() != null && !l.sku().isBlank()) {
                master = db.sql("select * from inventory_item where tenant_id=? and sku=? order by id").params(t, l.sku().trim()).query().listOfRows().stream().findFirst().orElse(null);
            } else {
                master = db.sql("select * from inventory_item where tenant_id=? and lower(name)=lower(?) order by id").params(t, l.name().trim()).query().listOfRows().stream().findFirst().orElse(null);
            }
            int units = (Math.max(0, l.packs()) + free) * pack;
            // Cost per pack after the free goods and discount, so profit reports are right.
            BigDecimal effRate = l.packs() + free == 0 ? rate : tx.divide(BigDecimal.valueOf(l.packs() + free), 2, RoundingMode.HALF_UP);
            long itemId;
            String batch = InventoryController.blank(l.batch());
            if (master != null) {
                String sku = (String) master.get("sku");
                var existing = db.sql("select id from inventory_item where tenant_id=? and sku=? and upper(coalesce(batch,''))=upper(?)")
                        .params(t, sku, batch == null ? "" : batch).query(Long.class).optional();
                if (existing.isPresent()) {
                    itemId = existing.get();
                    db.sql("update inventory_item set qty=qty+?, expiry=?, mrp=?, purchase_rate=?, gst_pct=?, pack_size=? where id=?")
                            .params(units, l.expiry(), mrp, effRate, gst, pack, itemId).update();
                } else {
                    db.sql("""
                            insert into inventory_item (tenant_id, sku, name, category, batch, expiry, qty, reorder_level, mrp, generic_name, manufacturer,
                              pack_size, hsn, gst_pct, schedule, rack, purchase_rate, barcode, active)
                            select tenant_id, sku, name, category, ?, ?, ?, reorder_level, ?, generic_name, manufacturer, ?, coalesce(?, hsn), ?, schedule, rack, ?, barcode, true
                            from inventory_item where id=?""")
                            .params(batch, l.expiry(), units, mrp, pack, InventoryController.blank(l.hsn()), gst, effRate, master.get("id")).update();
                    itemId = db.sql("select max(id) from inventory_item where tenant_id=? and sku=?").params(t, sku).query(Long.class).single();
                }
                // Every batch shares pack size and GST.
                db.sql("update inventory_item set pack_size=?, gst_pct=? where tenant_id=? and sku=?").params(pack, gst, t, sku).update();
            } else {
                long n = db.sql("select count(distinct sku)+1 from inventory_item where tenant_id=?").param(t).query(Long.class).single();
                String sku = "MED-" + String.format("%04d", n);
                while (db.sql("select count(*) from inventory_item where tenant_id=? and sku=?").params(t, sku).query(Long.class).single() > 0) {
                    sku = "MED-" + String.format("%04d", ++n);
                }
                db.sql("""
                        insert into inventory_item (tenant_id, sku, name, category, batch, expiry, qty, reorder_level, mrp, pack_size, hsn, gst_pct, purchase_rate)
                        values (?,?,?,?,?,?,?,?,?,?,?,?,?)""")
                        .params(t, sku, l.name().trim(), l.category() == null ? "Tablet" : l.category(), batch, l.expiry(), units, 10, mrp, pack,
                                InventoryController.blank(l.hsn()) == null ? "3004" : l.hsn().trim(), gst, effRate).update();
                itemId = db.sql("select max(id) from inventory_item where tenant_id=? and sku=?").params(t, sku).query(Long.class).single();
            }
            db.sql("""
                    insert into purchase_invoice_item (invoice_id, item_id, name, batch, expiry, packs, free_packs, pack_size, rate, mrp, gst_pct, discount_pct,
                      taxable, tax, amount) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""")
                    .params(id, itemId, l.name().trim(), batch, l.expiry(), Math.max(0, l.packs()), free, pack, rate, mrp, gst, dpct, tx, g, tx.add(g)).update();
            db.sql("insert into stock_txn (tenant_id, item_id, txn_type, qty, ref, user_name) values (?,?,?,?,?,?)")
                    .params(t, itemId, "PURCHASE", units, entryNo + " · " + supplier + " bill " + req.billNo().trim(), user == null ? null : user.fullName()).update();
        }
        BigDecimal billDisc = req.discount() == null ? BigDecimal.ZERO : req.discount().max(BigDecimal.ZERO).min(taxable.add(tax));
        BigDecimal total = taxable.add(tax).subtract(billDisc).setScale(0, RoundingMode.HALF_UP);
        db.sql("update purchase_invoice set subtotal=?, discount=?, taxable=?, tax=?, total=? where id=?")
                .params(subtotal, lineDisc.add(billDisc), taxable, tax, total, id).update();
        if (req.poId() != null) {
            db.sql("update purchase_order set status='RECEIVED', received_at=current_timestamp where tenant_id=? and id=? and status='ORDERED'").params(t, req.poId()).update();
        }
        if (req.paidNow() != null && req.paidNow().signum() > 0) {
            pay(new SupplierPayment(req.supplierId(), id, req.paidNow().min(total), req.payMethod() == null ? "BANK" : req.payMethod(), null, billDate), http);
        }
        return bill(id);
    }

    @PostMapping("/supplier-payments")
    @Transactional
    public Map<String, Object> pay(@RequestBody SupplierPayment p, HttpServletRequest http) {
        if (p.amount() == null || p.amount().signum() <= 0) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter the amount");
        AuthController.User user = (AuthController.User) http.getAttribute(AuthInterceptor.USER_ATTR);
        db.sql("insert into supplier_payment (tenant_id, supplier_id, invoice_id, amount, method, ref, paid_on, by_user) values (?,?,?,?,?,?,?,?)")
                .params(Tenant.id(), p.supplierId(), p.invoiceId(), p.amount(), p.method() == null ? "BANK" : p.method(), InventoryController.blank(p.ref()),
                        p.paidOn() == null ? LocalDate.now() : p.paidOn(), user == null ? null : user.fullName()).update();
        if (p.invoiceId() != null) {
            db.sql("update purchase_invoice set paid = paid + ? where tenant_id=? and id=?").params(p.amount(), Tenant.id(), p.invoiceId()).update();
        }
        return ledger(p.supplierId());
    }

    /** Dues per supplier: billed, paid, returned, due. */
    @GetMapping("/supplier-dues")
    public List<Map<String, Object>> dues() {
        return db.sql("""
                select s.id, s.name, s.phone,
                  coalesce((select sum(total) from purchase_invoice b where b.supplier_id = s.id), 0) as billed,
                  coalesce((select sum(amount) from supplier_payment p where p.supplier_id = s.id), 0) as paid,
                  coalesce((select sum(total) from pharmacy_return r where r.supplier_id = s.id and r.kind = 'SUPPLIER'), 0) as returned,
                  coalesce((select max(bill_date) from purchase_invoice b where b.supplier_id = s.id), null) as last_bill
                from supplier s where s.tenant_id=? order by s.name""").param(Tenant.id()).query().listOfRows().stream().map(r -> {
            Map<String, Object> m = new LinkedHashMap<>(r);
            m.put("due", ((BigDecimal) r.get("billed")).subtract((BigDecimal) r.get("paid")).subtract((BigDecimal) r.get("returned")));
            return m;
        }).toList();
    }

    @GetMapping("/suppliers/{id}/ledger")
    public Map<String, Object> ledger(@PathVariable long id) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("supplier", db.sql("select id, name, phone, gstin from supplier where tenant_id=? and id=?").params(Tenant.id(), id).query().singleRow());
        out.put("bills", db.sql("select id, entry_no, bill_no, bill_date, total, paid from purchase_invoice where tenant_id=? and supplier_id=? order by bill_date desc, id desc")
                .params(Tenant.id(), id).query().listOfRows());
        out.put("payments", db.sql("select id, invoice_id, amount, method, ref, paid_on, by_user from supplier_payment where tenant_id=? and supplier_id=? order by paid_on desc, id desc")
                .params(Tenant.id(), id).query().listOfRows());
        out.put("returns", db.sql("select id, return_no, total, reason, at from pharmacy_return where tenant_id=? and supplier_id=? and kind='SUPPLIER' order by id desc")
                .params(Tenant.id(), id).query().listOfRows());
        dues().stream().filter(d -> ((Number) d.get("id")).longValue() == id).findFirst().ifPresent(d -> {
            out.put("billed", d.get("billed"));
            out.put("paid", d.get("paid"));
            out.put("returned", d.get("returned"));
            out.put("due", d.get("due"));
        });
        return out;
    }
}
