package com.medflow.files;

import com.lowagie.text.Document;
import com.lowagie.text.Element;
import com.google.zxing.BarcodeFormat;
import com.google.zxing.EncodeHintType;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.qrcode.QRCodeWriter;
import com.lowagie.text.Font;
import com.lowagie.text.FontFactory;
import com.lowagie.text.PageSize;
import com.lowagie.text.Paragraph;
import com.lowagie.text.Image;
import com.lowagie.text.Phrase;
import com.lowagie.text.Rectangle;
import com.lowagie.text.pdf.PdfPCell;
import com.lowagie.text.pdf.PdfPTable;
import com.lowagie.text.pdf.PdfWriter;
import com.medflow.billing.BillingController;
import com.medflow.pharmacy.PharmacyController;
import com.medflow.platform.Tenant;
import java.awt.Color;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;

/**
 * Bills as PDF files (A4 or A5), with the workspace's name, address, phone, GSTIN and UPI ID in the header — used for
 * download, email attachments and WhatsApp documents. Amounts are shown as "Rs." (the PDF base fonts have no ₹).
 */
@RestController
@RequestMapping("/api/v1/pdf")
public class PdfService {
    private static final DateTimeFormatter DT = DateTimeFormatter.ofPattern("dd MMM yyyy, hh:mm a");
    private static final DateTimeFormatter D = DateTimeFormatter.ofPattern("dd MMM yyyy");
    private static final Font H = FontFactory.getFont(FontFactory.HELVETICA_BOLD, 15);
    private static final Font B = FontFactory.getFont(FontFactory.HELVETICA_BOLD, 9);
    private static final Font N = FontFactory.getFont(FontFactory.HELVETICA, 9);
    private static final Font S = FontFactory.getFont(FontFactory.HELVETICA, 7.5f, Color.DARK_GRAY);
    private final JdbcClient db;
    private final PharmacyController pharmacy;
    private final BillingController billing;

    public PdfService(JdbcClient db, PharmacyController pharmacy, BillingController billing) {
        this.db = db;
        this.pharmacy = pharmacy;
        this.billing = billing;
    }

    @GetMapping("/pharmacy-sale/{id}")
    public ResponseEntity<byte[]> pharmacySalePdf(@PathVariable long id) {
        PharmacyController.Sale s = pharmacy.sale(id);
        return pdf(pharmacySale(id), "Bill-" + s.saleNo() + ".pdf");
    }

    @GetMapping("/invoice/{id}")
    public ResponseEntity<byte[]> invoicePdf(@PathVariable long id) {
        var d = billing.get(id);
        return pdf(invoice(id), "Invoice-" + d.invoice().invoiceNo() + ".pdf");
    }

    static ResponseEntity<byte[]> pdf(byte[] bytes, String name) {
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_PDF)
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.inline().filename(name).build().toString()).body(bytes);
    }

    public byte[] pharmacySale(long id) {
        PharmacyController.Sale s = pharmacy.sale(id);
        return build("Pharmacy bill", "Bill " + s.saleNo(), s.saleAt().format(DT), lines -> {
            lines.put("Customer", s.customerName() + (s.customerPhone() == null ? "" : " · " + s.customerPhone()));
            if (s.doctorName() != null) lines.put("Doctor", s.doctorName() + (s.rxRef() == null ? "" : " · Rx " + s.rxRef()));
            lines.put("Payment", s.method());
        }, new String[]{"Medicine", "Batch", "Qty", "MRP", "GST", "Amount"}, new float[]{38, 14, 8, 13, 9, 18},
                s.items().stream().map(i -> new String[]{i.name() + (i.schedule() != null && !i.schedule().isBlank() && !"OTC".equals(i.schedule()) ? " (" + i.schedule() + ")" : "")
                        + (i.hsn() == null ? "" : "  HSN " + i.hsn()), nz(i.batch()), String.valueOf(i.qty()), rs(i.mrp()),
                        i.gstPct() == null ? "" : i.gstPct().stripTrailingZeros().toPlainString() + "%", rs(i.amount())}).toList(),
                totals(s), "Prices include GST. Medicines are taken back only with this bill, in good condition.",
                s.due() == null ? BigDecimal.ZERO : s.due(), "Bill " + s.saleNo());
    }

    private Map<String, String> totals(PharmacyController.Sale s) {
        Map<String, String> t = new LinkedHashMap<>();
        t.put("Subtotal", rs(s.subtotal()));
        if (s.discount().signum() > 0) t.put("Discount", "- " + rs(s.discount()));
        BigDecimal tax = s.tax() == null ? BigDecimal.ZERO : s.tax();
        if (tax.signum() > 0) {
            t.put("Taxable value", rs(s.taxable()));
            t.put("CGST", rs(tax.divide(BigDecimal.TWO, 2, RoundingMode.HALF_UP)));
            t.put("SGST", rs(tax.subtract(tax.divide(BigDecimal.TWO, 2, RoundingMode.HALF_UP))));
        }
        if (s.roundOff() != null && s.roundOff().signum() != 0) t.put("Round off", s.roundOff().toPlainString());
        t.put("TOTAL", rs(s.total()));
        if (s.paid() != null) t.put("Paid", rs(s.paid()));
        if (s.due() != null && s.due().signum() > 0) t.put("Balance due", rs(s.due()));
        if (s.returned() != null && s.returned().signum() > 0) t.put("Returned", rs(s.returned()));
        return t;
    }

    public byte[] invoice(long id) {
        var d = billing.get(id);
        var i = d.invoice();
        Map<String, String> t = new LinkedHashMap<>();
        t.put("Subtotal", rs(i.subtotal()));
        if (i.discount().signum() > 0) t.put("Discount", "- " + rs(i.discount()));
        if (i.tax().signum() > 0) t.put("Tax", rs(i.tax()));
        t.put("TOTAL", rs(i.total()));
        t.put("Paid", rs(i.paid()));
        BigDecimal due = i.total().subtract(i.paid());
        if (due.signum() > 0) t.put("Balance due", rs(due));
        return build("Invoice", "Invoice " + i.invoiceNo(), i.invoiceDate().format(D), lines -> {
            lines.put("Patient", i.patientName() + " · " + i.uhid());
            lines.put("Status", i.status());
        }, new String[]{"Description", "Qty", "Rate", "Tax", "Amount"}, new float[]{46, 8, 16, 10, 20},
                d.items().stream().map(x -> new String[]{x.description(), String.valueOf(x.qty()), rs(x.unitPrice()),
                        x.taxPct() == null ? "" : x.taxPct().stripTrailingZeros().toPlainString() + "%", rs(x.amount())}).toList(),
                t, d.payments().isEmpty() ? null : "Payments: " + String.join(", ", d.payments().stream().map(p -> p.method() + " " + rs(p.amount())).toList()),
                due, "Invoice " + i.invoiceNo());
    }

    private interface Meta { void fill(Map<String, String> lines); }

    private byte[] build(String kind, String number, String date, Meta meta, String[] head, float[] widths, List<String[]> rows,
                         Map<String, String> totals, String footer, BigDecimal due, String payNote) {
        Map<String, String> brand = brand();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        Document doc = new Document("A5".equalsIgnoreCase(brand.get("print.pdf.paper")) ? PageSize.A5 : PageSize.A4, 36, 36, 32, 32);
        PdfWriter.getInstance(doc, out);
        doc.addTitle(kind + " " + number);
        doc.open();
        Paragraph name = new Paragraph(brand.getOrDefault("brand.name", "MedFlow"), H);
        doc.add(name);
        String contact = String.join("  ·  ", java.util.stream.Stream.of(brand.get("brand.address"), brand.get("brand.phone"), brand.get("brand.email"))
                .filter(x -> x != null && !x.isBlank()).toList());
        if (!contact.isBlank()) doc.add(new Paragraph(contact, S));
        if (brand.get("brand.gstin") != null && !brand.get("brand.gstin").isBlank()) doc.add(new Paragraph("GSTIN " + brand.get("brand.gstin"), S));
        doc.add(new Paragraph(" ", S));

        PdfPTable top = new PdfPTable(2);
        top.setWidthPercentage(100);
        top.addCell(cell(kind.toUpperCase() + "   " + number, B, Element.ALIGN_LEFT, false));
        top.addCell(cell(date, N, Element.ALIGN_RIGHT, false));
        Map<String, String> lines = new LinkedHashMap<>();
        meta.fill(lines);
        lines.forEach((k, v) -> { top.addCell(cell(k + ": " + v, N, Element.ALIGN_LEFT, false)); top.addCell(cell("", N, Element.ALIGN_RIGHT, false)); });
        doc.add(top);
        doc.add(new Paragraph(" ", S));

        PdfPTable t = new PdfPTable(widths);
        t.setWidthPercentage(100);
        t.setHeaderRows(1);
        for (int c = 0; c < head.length; c++) {
            PdfPCell h = cell(head[c], B, c == 0 || c == 1 && head.length > 5 ? Element.ALIGN_LEFT : Element.ALIGN_RIGHT, true);
            h.setBackgroundColor(new Color(0xEE, 0xF2, 0xF6));
            t.addCell(h);
        }
        for (String[] r : rows) for (int c = 0; c < r.length; c++) t.addCell(cell(r[c], N, c == 0 || c == 1 && r.length > 5 ? Element.ALIGN_LEFT : Element.ALIGN_RIGHT, true));
        doc.add(t);

        PdfPTable tot = new PdfPTable(new float[]{70, 30});
        tot.setWidthPercentage(55);
        tot.setHorizontalAlignment(Element.ALIGN_RIGHT);
        totals.forEach((k, v) -> {
            Font f = "TOTAL".equals(k) ? B : N;
            tot.addCell(cell("TOTAL".equals(k) ? "Total" : k, f, Element.ALIGN_LEFT, false));
            tot.addCell(cell(v, f, Element.ALIGN_RIGHT, false));
        });
        doc.add(new Paragraph(" ", S));
        doc.add(tot);
        String upi = brand.get("payments.upiId");
        if (upi != null && !upi.isBlank() && due != null && due.signum() > 0) {
            // Scan-to-pay: any UPI app opens with the amount due filled in.
            String payee = java.util.stream.Stream.of(brand.get("payments.upiName"), brand.get("brand.name"), "Clinic").filter(x -> x != null && !x.isBlank()).findFirst().get();
            PdfPTable pay = new PdfPTable(new float[]{28, 72});
            pay.setWidthPercentage(100);
            pay.setSpacingBefore(10);
            try {
                Image qr = Image.getInstance(qrImage(upiLink(upi, payee, due, payNote), 300), null);
                qr.scaleToFit(96, 96);
                PdfPCell q = new PdfPCell(qr, false);
                q.setBorder(Rectangle.NO_BORDER);
                q.setPadding(2);
                pay.addCell(q);
            } catch (Exception e) {
                pay.addCell(cell("", N, Element.ALIGN_LEFT, false));
            }
            PdfPCell txt = new PdfPCell();
            txt.setBorder(Rectangle.NO_BORDER);
            txt.setVerticalAlignment(Element.ALIGN_MIDDLE);
            txt.addElement(new Paragraph("Scan & pay " + rs(due), H));
            txt.addElement(new Paragraph("Open any UPI app (GPay, PhonePe, Paytm, BHIM), scan this code - the amount is filled in.", N));
            txt.addElement(new Paragraph("UPI ID: " + upi + "  ·  " + payee, S));
            pay.addCell(txt);
            doc.add(pay);
        } else if (upi != null && !upi.isBlank()) {
            doc.add(new Paragraph("Pay by UPI: " + upi, B));
        }
        if (footer != null) { doc.add(new Paragraph(" ", S)); doc.add(new Paragraph(footer, S)); }
        doc.close();
        return out.toByteArray();
    }

    /** upi://pay link that every UPI app understands (same as the app's on-screen QR). */
    static String upiLink(String upiId, String name, BigDecimal amount, String note) {
        return "upi://pay?pa=" + enc(upiId) + "&pn=" + enc(name) + "&am=" + amount.setScale(2, RoundingMode.HALF_UP).toPlainString()
                + "&cu=INR&tn=" + enc(note.length() > 50 ? note.substring(0, 50) : note);
    }

    private static String enc(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8).replace("+", "%20");
    }

    /** Black-and-white QR image of the text. */
    static java.awt.image.BufferedImage qrImage(String text, int size) throws Exception {
        BitMatrix m = new QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, size, size, Map.of(EncodeHintType.MARGIN, 1, EncodeHintType.CHARACTER_SET, "UTF-8"));
        java.awt.image.BufferedImage img = new java.awt.image.BufferedImage(size, size, java.awt.image.BufferedImage.TYPE_BYTE_BINARY);
        for (int y = 0; y < size; y++) for (int x = 0; x < size; x++) img.setRGB(x, y, m.get(x, y) ? 0xFF000000 : 0xFFFFFFFF);
        return img;
    }

    private Map<String, String> brand() {
        Map<String, String> m = new LinkedHashMap<>();
        db.sql("select config_key, config_val from config_entry where tenant_id=? and scope='tenant' and (config_key like 'brand.%' or config_key like 'payments.%' or config_key like 'print.%')")
                .param(Tenant.id()).query((rs, i) -> m.put(rs.getString(1), rs.getString(2))).list();
        return m;
    }

    private static PdfPCell cell(String text, Font f, int align, boolean border) {
        PdfPCell c = new PdfPCell(new Phrase(text == null ? "" : text, f));
        c.setHorizontalAlignment(align);
        c.setPadding(4);
        c.setBorder(border ? Rectangle.BOTTOM : Rectangle.NO_BORDER);
        c.setBorderColor(new Color(0xDD, 0xE3, 0xEA));
        return c;
    }

    private static String rs(BigDecimal v) {
        return v == null ? "" : "Rs. " + v.setScale(2, RoundingMode.HALF_UP).toPlainString();
    }

    private static String nz(String s) {
        return s == null ? "" : s;
    }
}
