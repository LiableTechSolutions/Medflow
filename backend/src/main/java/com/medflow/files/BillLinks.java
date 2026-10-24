package com.medflow.files;

import com.medflow.billing.BillingController;
import com.medflow.pharmacy.PharmacyController;
import com.medflow.platform.Tenant;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.format.DateTimeFormatter;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Map;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import javax.imageio.ImageIO;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * A secure link to one bill that can go in a WhatsApp / SMS message: the customer opens it on the phone, sees the bill,
 * taps "Pay with UPI" (any UPI app opens with the amount due filled in) or downloads the printed bill as PDF.
 * The link carries a signature made with a per-workspace key, so other bill numbers can't be guessed.
 */
@RestController
public class BillLinks {
    private static final DateTimeFormatter DT = DateTimeFormatter.ofPattern("dd MMM yyyy");
    private final JdbcClient db;
    private final PdfService pdf;
    private final PharmacyController pharmacy;
    private final BillingController billing;

    public BillLinks(JdbcClient db, PdfService pdf, PharmacyController pharmacy, BillingController billing) {
        this.db = db;
        this.pdf = pdf;
        this.pharmacy = pharmacy;
        this.billing = billing;
    }

    // ---- staff: make the link (same rights as downloading the PDF)

    @GetMapping("/api/v1/pdf/pharmacy-sale/{id}/link")
    public Map<String, String> pharmacyLink(@PathVariable long id) {
        pharmacy.sale(id);
        return Map.of("path", path("p", id));
    }

    @GetMapping("/api/v1/pdf/invoice/{id}/link")
    public Map<String, String> invoiceLink(@PathVariable long id) {
        billing.get(id);
        return Map.of("path", path("i", id));
    }

    private String path(String kind, long id) {
        String slug = db.sql("select slug from tenant where id=?").param(Tenant.id()).query(String.class).optional().orElse(null);
        return "/api/v1/public/bill/" + kind + id + "." + sign(kind + id) + (slug == null || slug.isBlank() ? "" : "?tenant=" + slug);
    }

    // ---- customer: open the bill (no sign-in)

    @GetMapping(value = "/api/v1/public/bill/{token}", produces = MediaType.TEXT_HTML_VALUE)
    public ResponseEntity<String> page(@PathVariable String token, @RequestParam(required = false) String tenant) throws Exception {
        Bill b = bill(token);
        String brand = cfg("brand.name", "Clinic"), upi = cfg("payments.upiId", ""), payee = cfg("payments.upiName", brand);
        String pdfHref = "/api/v1/public/bill/" + token + "/pdf" + (tenant == null ? "" : "?tenant=" + esc(tenant));
        StringBuilder pay = new StringBuilder();
        if (b.due.signum() > 0 && !upi.isBlank()) {
            String link = PdfService.upiLink(upi, payee, b.due, b.number);
            ByteArrayOutputStream png = new ByteArrayOutputStream();
            ImageIO.write(PdfService.qrImage(link, 260), "png", png);
            pay.append("<a class='pay' href='").append(esc(link)).append("'>Pay ").append(rs(b.due)).append(" with UPI</a>")
                    .append("<div class='muted'>Opens GPay, PhonePe, Paytm or BHIM with the amount filled in.</div>")
                    .append("<img class='qr' alt='UPI QR' src='data:image/png;base64,").append(Base64.getEncoder().encodeToString(png.toByteArray())).append("'>")
                    .append("<div class='muted'>On a computer? Scan this with your phone.<br>UPI ID: ").append(esc(upi)).append("</div>");
        } else if (b.due.signum() <= 0) {
            pay.append("<div class='paid'>Paid in full — thank you!</div>");
        }
        String html = """
                <!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>
                <title>%s · %s</title><style>
                body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f1f5f9;color:#0f172a}
                .card{max-width:420px;margin:24px auto;background:#fff;border-radius:14px;padding:22px;box-shadow:0 4px 18px rgba(0,0,0,.08);text-align:center}
                h1{font-size:20px;margin:0 0 4px}.muted{color:#64748b;font-size:13px;margin:6px 0}
                .row{display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #e2e8f0;font-size:15px}
                .due{font-weight:700;color:#b91c1c}.pay{display:block;margin:18px 0 4px;padding:14px;border-radius:10px;background:#0f766e;color:#fff;
                font-weight:700;font-size:18px;text-decoration:none}.qr{width:200px;height:200px;margin:10px auto 0;display:block;image-rendering:pixelated}
                .pdf{display:inline-block;margin-top:16px;padding:10px 16px;border:1px solid #cbd5e1;border-radius:8px;color:#0f172a;text-decoration:none}
                .paid{margin:18px 0;padding:12px;border-radius:10px;background:#dcfce7;color:#166534;font-weight:700}
                </style></head><body><div class='card'>
                <h1>%s</h1><div class='muted'>%s · %s</div><div class='muted'>%s</div>
                <div class='row'><span>Total</span><b>%s</b></div><div class='row'><span>Paid</span><span>%s</span></div>
                <div class='row'><span>Balance due</span><span class='due'>%s</span></div>
                %s<a class='pdf' href='%s'>Download bill (PDF)</a></div></body></html>"""
                .formatted(esc(b.number), esc(brand), esc(brand), esc(b.number), esc(b.date), esc(b.name), rs(b.total), rs(b.paid), rs(b.due.max(BigDecimal.ZERO)),
                        pay, pdfHref);
        return ResponseEntity.ok().header("Cache-Control", "no-store").header("X-Robots-Tag", "noindex").contentType(MediaType.TEXT_HTML).body(html);
    }

    @GetMapping("/api/v1/public/bill/{token}/pdf")
    public ResponseEntity<byte[]> file(@PathVariable String token) {
        Bill b = bill(token);
        byte[] bytes = b.kind.equals("p") ? pdf.pharmacySale(b.id) : pdf.invoice(b.id);
        return PdfService.pdf(bytes, b.number.replace(' ', '-') + ".pdf");
    }

    private record Bill(String kind, long id, String number, String date, String name, BigDecimal total, BigDecimal paid, BigDecimal due) {}

    private Bill bill(String token) {
        var m = java.util.regex.Pattern.compile("([ip])(\\d{1,12})\\.([A-Za-z0-9_-]{10,64})").matcher(token);
        if (!m.matches() || !MessageDigest.isEqual(sign(m.group(1) + m.group(2)).getBytes(StandardCharsets.UTF_8), m.group(3).getBytes(StandardCharsets.UTF_8))) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "This bill link is not valid");
        }
        long id = Long.parseLong(m.group(2));
        try {
            if (m.group(1).equals("p")) {
                var s = pharmacy.sale(id);
                BigDecimal paid = s.paid() == null ? s.total() : s.paid();
                return new Bill("p", id, "Bill " + s.saleNo(), s.saleAt().format(DT), s.customerName(), s.total(), paid, s.due() == null ? BigDecimal.ZERO : s.due());
            }
            var i = billing.get(id).invoice();
            return new Bill("i", id, "Invoice " + i.invoiceNo(), i.invoiceDate().format(DT), i.patientName(), i.total(), i.paid(), i.total().subtract(i.paid()));
        } catch (ResponseStatusException e) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "This bill link is not valid");
        }
    }

    /** HMAC of the bill reference with this workspace's own link key (made on first use, never shown). */
    private String sign(String ref) {
        String key = db.sql("select config_val from config_entry where tenant_id=? and scope='secret' and config_key='bill.linkKey'")
                .param(Tenant.id()).query(String.class).optional().orElse(null);
        if (key == null) {
            byte[] k = new byte[32];
            new SecureRandom().nextBytes(k);
            key = HexFormat.of().formatHex(k);
            db.sql("insert into config_entry (tenant_id, scope, config_key, config_val) values (?,'secret','bill.linkKey',?)").params(Tenant.id(), key).update();
        }
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            byte[] h = mac.doFinal((Tenant.id() + "|" + ref).getBytes(StandardCharsets.UTF_8));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(java.util.Arrays.copyOf(h, 16));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private String cfg(String key, String def) {
        return db.sql("select config_val from config_entry where tenant_id=? and scope='tenant' and config_key=?").params(Tenant.id(), key)
                .query(String.class).optional().filter(v -> !v.isBlank()).orElse(def);
    }

    private static String rs(BigDecimal v) {
        return "₹" + (v == null ? "0.00" : v.setScale(2, RoundingMode.HALF_UP).toPlainString());
    }

    private static String esc(String s) {
        return s == null ? "" : s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("'", "&#39;").replace("\"", "&quot;");
    }
}
