package com.medflow.billing;

import com.medflow.platform.Numbers;
import com.medflow.platform.Tenant;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/invoices")
public class BillingController {
    private static final Set<String> METHODS = Set.of("CASH", "CARD", "UPI", "INSURANCE", "BANK", "ONLINE");
    private final JdbcClient db;

    /** Webhook events for the public API. */
    @org.springframework.beans.factory.annotation.Autowired
    private com.medflow.webhooks.WebhookService webhooks;

    public BillingController(JdbcClient db) {
        this.db = db;
    }

    public record Item(Long id, String description, int qty, BigDecimal unitPrice, BigDecimal taxPct, BigDecimal amount) {}

    public record Payment(Long id, BigDecimal amount, String method, LocalDateTime paidAt) {}

    public record Invoice(Long id, String invoiceNo, Long patientId, String patientName, String uhid, LocalDate invoiceDate,
                          BigDecimal subtotal, BigDecimal discount, BigDecimal tax, BigDecimal total, BigDecimal paid,
                          String status) {}

    public record InvoiceDetail(Invoice invoice, List<Item> items, List<Payment> payments) {}

    public record NewInvoice(Long patientId, List<Item> items, BigDecimal discount, BigDecimal payNow, String method) {}

    public record NewPayment(BigDecimal amount, String method) {}

    private static final String SELECT = """
            select i.id, i.invoice_no, i.patient_id, p.full_name as patient_name, p.uhid, i.invoice_date, i.subtotal,
                   i.discount, i.tax, i.total, i.paid, i.status
            from invoice i join patient p on p.id = i.patient_id
            """;

    @GetMapping
    public List<Invoice> list(@RequestParam(required = false) String status) {
        if (status != null && !status.isBlank()) {
            return db.sql(SELECT + " where i.tenant_id=? and i.status=? order by i.id desc")
                    .params(Tenant.id(), status).query(Invoice.class).list();
        }
        return db.sql(SELECT + " where i.tenant_id=? order by i.id desc limit 200")
                .param(Tenant.id()).query(Invoice.class).list();
    }

    @GetMapping("/{id}")
    public InvoiceDetail get(@PathVariable long id) {
        Invoice inv = db.sql(SELECT + " where i.tenant_id=? and i.id=?").params(Tenant.id(), id)
                .query(Invoice.class).optional()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Invoice not found"));
        List<Item> items = db.sql("select id, description, qty, unit_price, tax_pct, amount from invoice_item "
                + "where invoice_id=? order by id").param(id).query(Item.class).list();
        List<Payment> pays = db.sql("select id, amount, method, paid_at from payment where invoice_id=? order by id")
                .param(id).query(Payment.class).list();
        return new InvoiceDetail(inv, items, pays);
    }

    @PostMapping
    @Transactional
    public InvoiceDetail create(@RequestBody NewInvoice req) {
        if (req.patientId() == null || req.items() == null || req.items().isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Patient and at least one item are required");
        }
        BigDecimal subtotal = BigDecimal.ZERO;
        BigDecimal tax = BigDecimal.ZERO;
        for (Item it : req.items()) {
            BigDecimal line = it.unitPrice().multiply(BigDecimal.valueOf(Math.max(1, it.qty())));
            subtotal = subtotal.add(line);
            BigDecimal pct = it.taxPct() == null ? BigDecimal.ZERO : it.taxPct();
            tax = tax.add(line.multiply(pct).divide(BigDecimal.valueOf(100), 2, RoundingMode.HALF_UP));
        }
        BigDecimal discount = req.discount() == null ? BigDecimal.ZERO : req.discount().min(subtotal);
        BigDecimal total = subtotal.subtract(discount).add(tax);
        String no = Numbers.next(db, "invoice", "INV");
        db.sql("insert into invoice (tenant_id, invoice_no, patient_id, invoice_date, subtotal, discount, tax, total) "
                        + "values (?,?,?,?,?,?,?,?)")
                .params(Tenant.id(), no, req.patientId(), LocalDate.now(), subtotal, discount, tax, total).update();
        long id = db.sql("select id from invoice where tenant_id=? and invoice_no=?").params(Tenant.id(), no)
                .query(Long.class).single();
        for (Item it : req.items()) {
            int qty = Math.max(1, it.qty());
            db.sql("insert into invoice_item (invoice_id, description, qty, unit_price, tax_pct, amount) values (?,?,?,?,?,?)")
                    .params(id, it.description(), qty, it.unitPrice(), it.taxPct() == null ? BigDecimal.ZERO : it.taxPct(),
                            it.unitPrice().multiply(BigDecimal.valueOf(qty))).update();
        }
        if (req.payNow() != null && req.payNow().signum() > 0) {
            pay(id, new NewPayment(req.payNow(), req.method()));
        } else {
            refreshStatus(id);
        }
        InvoiceDetail made = get(id);
        webhooks.publish(Tenant.id(), "invoice.created", com.medflow.webhooks.WebhookService.data("id", id, "invoiceNo", made.invoice().invoiceNo(), "total", made.invoice().total(),
                "patient", made.invoice().patientName(), "status", made.invoice().status()));
        return made;
    }

    @PostMapping("/{id}/payments")
    @Transactional
    public InvoiceDetail pay(@PathVariable long id, @RequestBody NewPayment p) {
        Invoice inv = get(id).invoice();
        String method = p.method() == null ? "CASH" : p.method();
        if (!METHODS.contains(method)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown method");
        BigDecimal due = inv.total().subtract(inv.paid());
        BigDecimal amount = p.amount() == null ? due : p.amount().min(due);
        if (amount.signum() <= 0) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Nothing due");
        db.sql("insert into payment (invoice_id, amount, method) values (?,?,?)").params(id, amount, method).update();
        db.sql("update invoice set paid = paid + ? where id=?").params(amount, id).update();
        refreshStatus(id);
        InvoiceDetail after = get(id);
        if ("PAID".equals(after.invoice().status())) webhooks.publish(Tenant.id(), "invoice.paid", com.medflow.webhooks.WebhookService.data("id", id,
                "invoiceNo", after.invoice().invoiceNo(), "total", after.invoice().total()));
        return after;
    }

    private void refreshStatus(long id) {
        db.sql("""
                update invoice set status = case when paid >= total then 'PAID' when paid > 0 then 'PARTIAL'
                else 'UNPAID' end where id=?""").param(id).update();
    }
}
