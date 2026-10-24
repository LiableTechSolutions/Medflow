package com.medflow.pharmacy;

import com.medflow.opd.EncounterController;
import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import com.medflow.patient.Phones;
import com.medflow.platform.Tenant;
import jakarta.servlet.http.HttpServletRequest;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Pharmacy counter: billing, prescriptions to dispense, sales history, dashboard.
 *
 * Billing rules (MRP is GST-inclusive, as printed on Indian packs): unit price = MRP / pack size; a line may have a
 * discount %, the bill may have a ₹ discount (spread over the lines); each line's GST is taken out of its net amount
 * (CGST = SGST = half). Lines given by SKU are filled from the batch that expires first (FEFO), across batches if needed;
 * expired batches are never sold. The bill is rounded to the rupee. Payment can be split (cash + UPI + card) and any
 * unpaid part is credit, which needs a known customer. Schedule H / H1 / X medicines need the doctor's name
 * (and for X the prescription reference) — they are recorded for the H1 register.
 */
@RestController
@RequestMapping("/api/v1/pharmacy")
public class PharmacyController {
    static final Set<String> PAY_METHODS = Set.of("CASH", "UPI", "CARD");
    static final BigDecimal HUNDRED = new BigDecimal("100");
    private final JdbcClient db;
    private final EncounterController encounters;

    /** Webhook events for the public API. */
    @org.springframework.beans.factory.annotation.Autowired
    private com.medflow.webhooks.WebhookService webhooks;

    public PharmacyController(JdbcClient db, EncounterController encounters) {
        this.db = db;
        this.encounters = encounters;
    }

    public record SaleLine(Long itemId, String sku, int qty, BigDecimal discountPct) {}

    public record Payment(String method, BigDecimal amount) {}

    public record NewSale(Long patientId, String customerName, String customerPhone, Long encounterId, String doctorName, String rxRef,
                          List<SaleLine> items, BigDecimal discount, String method, List<Payment> payments) {}

    public record SaleItem(Long id, Long itemId, String name, String batch, int qty, BigDecimal mrp, BigDecimal amount, BigDecimal unitPrice,
                           BigDecimal discount, BigDecimal gstPct, BigDecimal taxable, BigDecimal tax, String hsn, String schedule, int returnedQty) {}

    public record PaymentRow(String kind, String method, BigDecimal amount, LocalDateTime at) {}

    public record Sale(Long id, String saleNo, Long patientId, String customerName, String customerPhone, Long encounterId, LocalDateTime saleAt,
                       BigDecimal subtotal, BigDecimal discount, BigDecimal taxable, BigDecimal tax, BigDecimal roundOff, BigDecimal total,
                       BigDecimal paid, BigDecimal due, BigDecimal returned, String status, String method, String soldBy, String doctorName,
                       String rxRef, List<SaleItem> items, List<PaymentRow> payments) {}

    public record Txn(Long id, Long itemId, String itemName, String txnType, int qty, String ref, LocalDateTime at, String userName) {}

    public record RxCandidate(Long encounterId, Long patientId, String patientName, String uhid, String doctorName,
                              LocalDateTime visitAt, List<Map<String, Object>> lines) {}

    /** Signed prescriptions from the last 7 days that have not been dispensed, with a stock match per line. */
    @GetMapping("/rx-queue")
    public List<RxCandidate> rxQueue() {
        List<Long> ids = db.sql("""
                select id from encounter where tenant_id=? and status='SIGNED' and dispensed = false and visit_at >= ?
                order by visit_at desc""").params(Tenant.id(), LocalDate.now().minusDays(7).atStartOfDay())
                .query(Long.class).list();
        List<RxCandidate> out = new ArrayList<>();
        for (Long id : ids) {
            var e = encounters.get(id);
            if (e.prescription().isEmpty()) continue;
            List<Map<String, Object>> lines = new ArrayList<>();
            for (var r : e.prescription()) {
                String first = r.drug().split("\\s+")[0].toLowerCase();
                var match = db.sql("""
                        select id, sku, name, qty, mrp, batch, pack_size from inventory_item where tenant_id=? and (lower(name) like ? or lower(coalesce(generic_name,'')) like ?)
                          and qty > 0 and active = true and (expiry is null or expiry >= current_date) order by expiry nulls last limit 1""")
                        .params(Tenant.id(), first + "%", first + "%").query().listOfRows();
                Map<String, Object> line = new LinkedHashMap<>();
                line.put("drug", r.drug());
                line.put("frequency", r.frequency());
                line.put("duration", r.duration());
                line.put("match", match.isEmpty() ? null : match.get(0));
                lines.add(line);
            }
            out.add(new RxCandidate(e.id(), e.patientId(), e.patientName(), e.uhid(), e.doctorName(), e.visitAt(), lines));
        }
        return out;
    }

    private record Batch(long id, String name, String batch, LocalDate expiry, int qty, BigDecimal mrp, int packSize, BigDecimal gstPct,
                         String hsn, String schedule, BigDecimal purchaseRate) {}

    private record Alloc(Batch b, int qty, BigDecimal discountPct) {}

    private static final String BATCH = """
            select id, name, batch, expiry, qty, mrp, pack_size, gst_pct, hsn, schedule, purchase_rate from inventory_item where tenant_id=?""";

    @PostMapping("/sales")
    @Transactional
    public Sale sell(@RequestBody NewSale req, HttpServletRequest http) {
        if (req.items() == null || req.items().stream().noneMatch(l -> l.qty() > 0)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Add at least one medicine");
        AuthController.User user = (AuthController.User) http.getAttribute(AuthInterceptor.USER_ATTR);
        String t = Tenant.id();
        LocalDate today = LocalDate.now();

        // 1. Which batches: given batch, or nearest expiry first across the medicine's batches.
        List<Alloc> allocs = new ArrayList<>();
        for (SaleLine l : req.items()) {
            if (l.qty() <= 0) continue;
            BigDecimal disc = l.discountPct() == null ? BigDecimal.ZERO : l.discountPct().max(BigDecimal.ZERO).min(HUNDRED);
            if (l.itemId() != null) {
                Batch b = db.sql(BATCH + " and id=?").params(t, l.itemId()).query(Batch.class).optional()
                        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Medicine not found"));
                if (b.expiry() != null && b.expiry().isBefore(today)) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, b.name() + " batch " + b.batch() + " expired on " + b.expiry() + " and can't be sold");
                }
                if (b.qty() < l.qty()) throw new ResponseStatusException(HttpStatus.CONFLICT, "Only " + b.qty() + " left of " + b.name() + " batch " + b.batch());
                allocs.add(new Alloc(b, l.qty(), disc));
            } else {
                List<Batch> batches = db.sql(BATCH + " and sku=? and qty>0 and active=true and (expiry is null or expiry >= ?) order by expiry nulls last, id")
                        .params(t, l.sku(), today).query(Batch.class).list();
                int need = l.qty(), have = batches.stream().mapToInt(Batch::qty).sum();
                if (have < need) {
                    String name = db.sql("select max(name) from inventory_item where tenant_id=? and sku=?").params(t, l.sku()).query(String.class).optional().orElse(l.sku());
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "Only " + have + " in stock of " + name);
                }
                for (Batch b : batches) {
                    if (need == 0) break;
                    int take = Math.min(need, b.qty());
                    allocs.add(new Alloc(b, take, disc));
                    need -= take;
                }
            }
        }

        // 2. Schedule H / H1 / X need a doctor (X also the prescription).
        Set<String> scheduled = new LinkedHashSet<>();
        allocs.stream().filter(a -> Set.of("H", "H1", "X").contains(a.b().schedule())).forEach(a -> scheduled.add(a.b().name() + " (" + a.b().schedule() + ")"));
        if (!scheduled.isEmpty() && (req.doctorName() == null || req.doctorName().isBlank())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Prescription medicines need the doctor's name: " + String.join(", ", scheduled));
        }
        if (allocs.stream().anyMatch(a -> "X".equals(a.b().schedule())) && (req.rxRef() == null || req.rxRef().isBlank())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Schedule X medicines need the prescription number / reference");
        }

        // 3. Prices, discounts, GST.
        BigDecimal subtotal = BigDecimal.ZERO, lineDiscounts = BigDecimal.ZERO;
        List<BigDecimal[]> calc = new ArrayList<>(); // gross, unit, lineDisc
        for (Alloc a : allocs) {
            BigDecimal unit = a.b().mrp().divide(BigDecimal.valueOf(Math.max(1, a.b().packSize())), 4, RoundingMode.HALF_UP);
            BigDecimal gross = unit.multiply(BigDecimal.valueOf(a.qty())).setScale(2, RoundingMode.HALF_UP);
            BigDecimal ld = gross.multiply(a.discountPct()).divide(HUNDRED, 2, RoundingMode.HALF_UP);
            subtotal = subtotal.add(gross);
            lineDiscounts = lineDiscounts.add(ld);
            calc.add(new BigDecimal[]{gross, unit, ld});
        }
        BigDecimal afterLine = subtotal.subtract(lineDiscounts);
        BigDecimal billDisc = req.discount() == null ? BigDecimal.ZERO : req.discount().max(BigDecimal.ZERO).min(afterLine);
        BigDecimal discount = lineDiscounts.add(billDisc);
        BigDecimal exact = subtotal.subtract(discount);
        BigDecimal total = exact.setScale(0, RoundingMode.HALF_UP);
        BigDecimal roundOff = total.subtract(exact);

        // 4. Payments: split across cash / UPI / card; whatever is unpaid is credit.
        List<Payment> pays = new ArrayList<>();
        if (req.payments() != null && !req.payments().isEmpty()) {
            for (Payment p : req.payments()) {
                if (p.amount() == null || p.amount().signum() <= 0) continue;
                if (!PAY_METHODS.contains(p.method())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Payment method must be CASH, UPI or CARD");
                pays.add(p);
            }
        } else if (!"CREDIT".equals(req.method())) {
            pays.add(new Payment(req.method() == null || !PAY_METHODS.contains(req.method()) ? "CASH" : req.method(), total));
        }
        BigDecimal paid = BigDecimal.ZERO;
        List<Payment> recorded = new ArrayList<>();
        for (Payment p : pays) { // more cash than the bill = change given back, not recorded
            BigDecimal take = p.amount().min(total.subtract(paid));
            if (take.signum() <= 0) break;
            recorded.add(new Payment(p.method(), take));
            paid = paid.add(take);
        }
        BigDecimal due = total.subtract(paid);

        // 5. Customer: picked, or found / added by mobile number (needed for credit).
        Long patientId = req.patientId();
        String phone = Phones.normalize(req.customerPhone());
        String customer = req.customerName() == null || req.customerName().isBlank() ? null : req.customerName().trim();
        if (patientId == null && phone != null) patientId = findOrAddCustomer(customer, phone);
        if (patientId != null) {
            Map<String, Object> p = db.sql("select full_name, phone from patient where tenant_id=? and id=?").params(t, patientId).query().listOfRows()
                    .stream().findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Customer not found"));
            customer = (String) p.get("full_name");
            if (phone == null) phone = (String) p.get("phone");
        }
        if (due.signum() > 0 && patientId == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unpaid (credit) bills need the customer: enter the customer's name and mobile number");
        }
        String method = recorded.isEmpty() ? "CREDIT" : due.signum() > 0 ? "PARTIAL" : recorded.size() == 1 ? recorded.get(0).method() : "SPLIT";

        String saleNo = nextNo("PH-", "pharmacy_sale", "sale_no");
        db.sql("""
                insert into pharmacy_sale (tenant_id, sale_no, patient_id, customer_name, customer_phone, encounter_id, subtotal, discount, total, method,
                  sold_by, doctor_name, rx_ref, round_off, paid, due) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""")
                .params(t, saleNo, patientId, customer == null ? "Walk-in" : customer, phone, req.encounterId(), subtotal, discount, total, method,
                        user.fullName(), InventoryController.blank(req.doctorName()), InventoryController.blank(req.rxRef()), roundOff, paid, due).update();
        long saleId = db.sql("select id from pharmacy_sale where tenant_id=? and sale_no=?").params(t, saleNo).query(Long.class).single();

        BigDecimal taxableSum = BigDecimal.ZERO, taxSum = BigDecimal.ZERO;
        for (int i = 0; i < allocs.size(); i++) {
            Alloc a = allocs.get(i);
            BigDecimal gross = calc.get(i)[0], unit = calc.get(i)[1], ld = calc.get(i)[2];
            BigDecimal afterLd = gross.subtract(ld);
            BigDecimal share = afterLine.signum() == 0 ? BigDecimal.ZERO : billDisc.multiply(afterLd).divide(afterLine, 2, RoundingMode.HALF_UP);
            BigDecimal net = afterLd.subtract(share);
            BigDecimal taxable = net.multiply(HUNDRED).divide(HUNDRED.add(a.b().gstPct()), 2, RoundingMode.HALF_UP);
            BigDecimal tax = net.subtract(taxable);
            BigDecimal cost = a.b().purchaseRate().multiply(BigDecimal.valueOf(a.qty())).divide(BigDecimal.valueOf(Math.max(1, a.b().packSize())), 2, RoundingMode.HALF_UP);
            taxableSum = taxableSum.add(taxable);
            taxSum = taxSum.add(tax);
            db.sql("""
                    insert into pharmacy_sale_item (sale_id, item_id, name, batch, qty, mrp, amount, unit_price, discount, gst_pct, taxable, tax, hsn, schedule, cost)
                    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""")
                    .params(saleId, a.b().id(), a.b().name(), a.b().batch(), a.qty(), a.b().mrp(), net, unit, ld.add(share), a.b().gstPct(), taxable, tax,
                            a.b().hsn(), a.b().schedule(), cost).update();
            db.sql("update inventory_item set qty = qty - ? where tenant_id=? and id=?").params(a.qty(), t, a.b().id()).update();
            db.sql("insert into stock_txn (tenant_id, item_id, txn_type, qty, ref, user_name) values (?,?,?,?,?,?)")
                    .params(t, a.b().id(), "SALE", -a.qty(), saleNo, user.fullName()).update();
        }
        db.sql("update pharmacy_sale set taxable=?, tax=? where id=?").params(taxableSum, taxSum, saleId).update();
        for (Payment p : recorded) {
            db.sql("insert into pharmacy_payment (tenant_id, sale_id, patient_id, kind, method, amount, by_user) values (?,?,?,?,?,?,?)")
                    .params(t, saleId, patientId, "SALE", p.method(), p.amount(), user.fullName()).update();
        }
        if (req.encounterId() != null) db.sql("update encounter set dispensed = true where tenant_id=? and id=?").params(t, req.encounterId()).update();
        Sale sold = sale(saleId);
        webhooks.publish(t, "pharmacy.sale.created", com.medflow.webhooks.WebhookService.data("id", saleId, "saleNo", saleNo, "total", sold.total(), "due", sold.due(),
                "customer", sold.customerName(), "items", sold.items().size()));
        return sold;
    }

    /** Finds the customer by mobile (and name, when several share the number) or adds them. */
    long findOrAddCustomer(String name, String phone) {
        List<Map<String, Object>> found = db.sql("select id, full_name from patient where tenant_id=? and phone=? order by id").params(Tenant.id(), phone).query().listOfRows();
        if (!found.isEmpty()) {
            if (name == null) return ((Number) found.get(0).get("id")).longValue();
            for (var f : found) if (name.equalsIgnoreCase((String) f.get("full_name"))) return ((Number) f.get("id")).longValue();
        }
        if (name == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter the customer's name for this new mobile number");
        long next = db.sql("select coalesce(max(id),0)+1 from patient").query(Long.class).single();
        String uhid = "UH" + String.format("%06d", next);
        while (db.sql("select count(*) from patient where tenant_id=? and uhid=?").params(Tenant.id(), uhid).query(Long.class).single() > 0) {
            uhid = "UH" + String.format("%06d", ++next);
        }
        db.sql("insert into patient (tenant_id, uhid, full_name, phone) values (?,?,?,?)").params(Tenant.id(), uhid, name, phone).update();
        return db.sql("select id from patient where tenant_id=? and uhid=?").params(Tenant.id(), uhid).query(Long.class).single();
    }

    String nextNo(String prefix, String table, String col) {
        long n = db.sql("select count(*)+1 from " + table + " where tenant_id=?").param(Tenant.id()).query(Long.class).single();
        String no = prefix + String.format("%05d", n);
        while (db.sql("select count(*) from " + table + " where tenant_id=? and " + col + "=?").params(Tenant.id(), no).query(Long.class).single() > 0) {
            no = prefix + String.format("%05d", ++n);
        }
        return no;
    }

    private static final String SALE_COLS = """
            select id, sale_no, patient_id, customer_name, customer_phone, encounter_id, sale_at, subtotal, discount, taxable, tax, round_off, total,
              paid, due, returned, status, method, sold_by, doctor_name, rx_ref from pharmacy_sale""";

    @GetMapping("/sales/{id}")
    public Sale sale(@PathVariable long id) {
        return db.sql(SALE_COLS + " where tenant_id=? and id=?").params(Tenant.id(), id).query((rs, i) -> mapSale(rs)).optional()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Sale not found"));
    }

    /** Find a bill by its number (for returns and reprints). */
    @GetMapping("/sales/by-no/{saleNo}")
    public Sale saleByNo(@PathVariable String saleNo) {
        return db.sql(SALE_COLS + " where tenant_id=? and upper(sale_no)=upper(?)").params(Tenant.id(), saleNo.trim()).query((rs, i) -> mapSale(rs)).optional()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "No bill " + saleNo));
    }

    @GetMapping("/sales")
    public List<Sale> sales(@RequestParam(required = false) LocalDate from, @RequestParam(required = false) LocalDate to,
                            @RequestParam(required = false) Long patientId) {
        LocalDate f = from == null ? LocalDate.now().minusDays(30) : from;
        LocalDate t = to == null ? LocalDate.now() : to;
        if (patientId != null) {
            return db.sql(SALE_COLS + " where tenant_id=? and patient_id=? order by id desc").params(Tenant.id(), patientId).query((rs, i) -> mapSale(rs)).list();
        }
        return db.sql(SALE_COLS + " where tenant_id=? and sale_at >= ? and sale_at < ? order by id desc")
                .params(Tenant.id(), f.atStartOfDay(), t.plusDays(1).atStartOfDay()).query((rs, i) -> mapSale(rs)).list();
    }

    private Sale mapSale(java.sql.ResultSet rs) throws java.sql.SQLException {
        long id = rs.getLong(1);
        List<SaleItem> items = db.sql("""
                select id, item_id, name, batch, qty, mrp, amount, unit_price, discount, gst_pct, taxable, tax, hsn, schedule, returned_qty
                from pharmacy_sale_item where sale_id=? order by id""").param(id).query(SaleItem.class).list();
        List<PaymentRow> pays = db.sql("select kind, method, amount, at from pharmacy_payment where sale_id=? order by id").param(id).query(PaymentRow.class).list();
        return new Sale(id, rs.getString(2), rs.getObject(3, Long.class), rs.getString(4), rs.getString(5), rs.getObject(6, Long.class),
                rs.getTimestamp(7).toLocalDateTime(), rs.getBigDecimal(8), rs.getBigDecimal(9), rs.getBigDecimal(10), rs.getBigDecimal(11),
                rs.getBigDecimal(12), rs.getBigDecimal(13), rs.getBigDecimal(14), rs.getBigDecimal(15), rs.getBigDecimal(16), rs.getString(17),
                rs.getString(18), rs.getString(19), rs.getString(20), rs.getString(21), items, pays);
    }

    @GetMapping("/ledger")
    public List<Txn> ledger(@RequestParam(required = false) Long itemId) {
        String where = itemId == null ? "" : " and t.item_id = " + itemId;
        return db.sql("""
                select t.id, t.item_id, i.name as item_name, t.txn_type, t.qty, t.ref, t.at, t.user_name
                from stock_txn t join inventory_item i on i.id = t.item_id where t.tenant_id=?""" + where + " order by t.id desc limit 500")
                .param(Tenant.id()).query(Txn.class).list();
    }

    @GetMapping("/dashboard")
    public Map<String, Object> dashboard() {
        String t = Tenant.id();
        LocalDate today = LocalDate.now();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("salesToday", db.sql("select coalesce(sum(total - returned),0) from pharmacy_sale where tenant_id=? and sale_at >= ?")
                .params(t, today.atStartOfDay()).query(BigDecimal.class).single());
        out.put("billsToday", db.sql("select count(*) from pharmacy_sale where tenant_id=? and sale_at >= ?")
                .params(t, today.atStartOfDay()).query(Long.class).single());
        out.put("sales30d", db.sql("select coalesce(sum(total - returned),0) from pharmacy_sale where tenant_id=? and sale_at >= ?")
                .params(t, today.minusDays(30).atStartOfDay()).query(BigDecimal.class).single());
        out.put("collectedToday", db.sql("select coalesce(sum(amount),0) from pharmacy_payment where tenant_id=? and at >= ?")
                .params(t, today.atStartOfDay()).query(BigDecimal.class).single());
        out.put("todayByMethod", db.sql("select method as label, sum(amount) as amount from pharmacy_payment where tenant_id=? and at >= ? group by method")
                .params(t, today.atStartOfDay()).query().listOfRows());
        out.put("customerDues", db.sql("select coalesce(sum(due),0) from pharmacy_sale where tenant_id=?").param(t).query(BigDecimal.class).single());
        out.put("stockValue", db.sql("select coalesce(sum(qty * mrp / pack_size),0) from inventory_item where tenant_id=?").param(t)
                .query(BigDecimal.class).single());
        out.put("skus", db.sql("select count(distinct sku) from inventory_item where tenant_id=? and active=true").param(t).query(Long.class).single());
        out.put("pendingRx", rxQueue().size());
        out.put("lowStock", db.sql("""
                select min(id) as id, sku, max(name) as name, sum(qty) as qty, max(reorder_level) as reorder_level from inventory_item
                where tenant_id=? and active=true group by sku having sum(qty) <= max(reorder_level) order by 4""")
                .param(t).query().listOfRows());
        out.put("expiring", db.sql("""
                select id, sku, name, batch, expiry, qty from inventory_item where tenant_id=? and qty > 0 and expiry is not null and expiry <= ?
                order by expiry""").params(t, today.plusDays(90)).query().listOfRows());
        List<Map<String, Object>> week = new ArrayList<>();
        for (int i = 6; i >= 0; i--) {
            LocalDate d = today.minusDays(i);
            week.add(Map.of("day", d.getDayOfWeek().toString().substring(0, 3),
                    "amount", db.sql("select coalesce(sum(total - returned),0) from pharmacy_sale where tenant_id=? and sale_at >= ? and sale_at < ?")
                            .params(t, d.atStartOfDay(), d.plusDays(1).atStartOfDay()).query(BigDecimal.class).single()));
        }
        out.put("week", week);
        out.put("topItems", db.sql("""
                select si.name as label, sum(si.qty - si.returned_qty) as qty, sum(si.amount) as amount from pharmacy_sale_item si
                join pharmacy_sale s on s.id = si.sale_id where s.tenant_id=? and s.sale_at >= ?
                group by si.name order by 3 desc limit 6""").params(t, today.minusDays(30).atStartOfDay()).query().listOfRows());
        out.put("paymentMix", db.sql("""
                select method as label, count(*) as n from pharmacy_sale where tenant_id=? and sale_at >= ? group by method""")
                .params(t, today.minusDays(30).atStartOfDay()).query().listOfRows());
        return out;
    }
}
