package com.medflow.report;

import com.medflow.platform.Tenant;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Report catalog. Each report is a parameterised SQL over the tenant's data for a date range.
 * Response: columns (key, label, type) + rows; the UI renders table, chart, CSV and print from it.
 */
@RestController
@RequestMapping("/api/v1/reports")
public class ReportController {
    public record Col(String key, String label, String type) {}

    public record Def(String key, String group, String name, String description, String chart, String sql, List<Col> cols) {}

    // Every query takes (tenant, from-timestamp, to-timestamp) in that order.
    static final List<Def> CATALOG = List.of(
            new Def("daily-collections", "Finance", "Daily collections", "Payments received per day by method", "bar", """
                    select cast(p.paid_at as date) as on_date, p.method, count(*) as payments, sum(p.amount) as amount
                    from payment p join invoice i on i.id = p.invoice_id
                    where i.tenant_id = ? and p.paid_at >= ? and p.paid_at < ? group by cast(p.paid_at as date), p.method order by 1, 2""",
                    List.of(new Col("on_date", "Date", "date"), new Col("method", "Method", "text"), new Col("payments", "Payments", "number"), new Col("amount", "Amount", "money"))),
            new Def("revenue-by-service", "Finance", "Revenue by service", "Billed amount per service / line item", "bar", """
                    select it.description as service, sum(it.qty) as qty, sum(it.amount) as amount
                    from invoice_item it join invoice i on i.id = it.invoice_id
                    where i.tenant_id = ? and i.invoice_date >= ? and i.invoice_date < ? group by it.description order by 3 desc""",
                    List.of(new Col("service", "Service", "text"), new Col("qty", "Qty", "number"), new Col("amount", "Amount", "money"))),
            new Def("outstanding", "Finance", "Outstanding dues", "Invoices with a balance due", null, """
                    select i.invoice_no, i.invoice_date, p.full_name as patient, p.phone, i.total, i.paid, i.total - i.paid as balance
                    from invoice i join patient p on p.id = i.patient_id
                    where i.tenant_id = ? and i.invoice_date >= ? and i.invoice_date < ? and i.total > i.paid order by balance desc""",
                    List.of(new Col("invoice_no", "Invoice", "text"), new Col("invoice_date", "Date", "date"), new Col("patient", "Patient", "text"),
                            new Col("phone", "Phone", "text"), new Col("total", "Total", "money"), new Col("paid", "Paid", "money"), new Col("balance", "Balance", "money"))),
            new Def("doctor-performance", "Clinical", "Doctor performance", "Appointments and completion per doctor", "bar", """
                    select d.full_name as doctor, d.specialty, count(a.id) as appointments,
                      sum(case when a.status = 'COMPLETED' then 1 else 0 end) as completed,
                      sum(case when a.status in ('NO_SHOW','CANCELLED') then 1 else 0 end) as missed
                    from doctor d left join appointment a on a.doctor_id = d.id and a.appt_date >= ? and a.appt_date < ?
                    where d.tenant_id = ? group by d.full_name, d.specialty order by 3 desc""",
                    List.of(new Col("doctor", "Doctor", "text"), new Col("specialty", "Specialty", "text"), new Col("appointments", "Appointments", "number"),
                            new Col("completed", "Completed", "number"), new Col("missed", "No-show / cancelled", "number"))),
            new Def("appointment-status", "Clinical", "Appointment status summary", "Bookings by status and source", "bar", """
                    select status, source, count(*) as appointments from appointment
                    where tenant_id = ? and appt_date >= ? and appt_date < ? group by status, source order by 3 desc""",
                    List.of(new Col("status", "Status", "text"), new Col("source", "Source", "text"), new Col("appointments", "Appointments", "number"))),
            new Def("diagnosis", "Clinical", "Diagnosis frequency", "Most common diagnoses from signed notes", "bar", """
                    select diagnosis, count(*) as cases from encounter
                    where tenant_id = ? and visit_at >= ? and visit_at < ? and diagnosis is not null group by diagnosis order by 2 desc""",
                    List.of(new Col("diagnosis", "Diagnosis", "text"), new Col("cases", "Cases", "number"))),
            new Def("registrations", "Patients", "New registrations", "Patients registered per day", "bar", """
                    select cast(created_at as date) as on_date, count(*) as patients from patient
                    where tenant_id = ? and created_at >= ? and created_at < ? group by cast(created_at as date) order by 1""",
                    List.of(new Col("on_date", "Date", "date"), new Col("patients", "New patients", "number"))),
            new Def("lab-volume", "Laboratory", "Test volume & revenue", "Tests performed by test and category", "bar", """
                    select t.name as test, t.category, count(*) as tests, sum(t.price) as amount,
                      sum(case when it.flag in ('HIGH','LOW') then 1 else 0 end) as abnormal
                    from lab_order_item it join lab_order o on o.id = it.order_id join lab_test t on t.id = it.test_id
                    where o.tenant_id = ? and o.ordered_at >= ? and o.ordered_at < ? group by t.name, t.category order by 3 desc""",
                    List.of(new Col("test", "Test", "text"), new Col("category", "Category", "text"), new Col("tests", "Tests", "number"),
                            new Col("amount", "Value", "money"), new Col("abnormal", "Abnormal", "number"))),
            new Def("lab-tat", "Laboratory", "Turnaround time (TAT)", "Order-to-result time per order", null, """
                    select o.order_no, p.full_name as patient, o.priority, o.status, o.ordered_at, o.collected_at, o.resulted_at, o.verified_at
                    from lab_order o join patient p on p.id = o.patient_id
                    where o.tenant_id = ? and o.ordered_at >= ? and o.ordered_at < ? order by o.id desc""",
                    List.of(new Col("order_no", "Order", "text"), new Col("patient", "Patient", "text"), new Col("priority", "Priority", "text"),
                            new Col("status", "Status", "text"), new Col("ordered_at", "Ordered", "datetime"), new Col("collected_at", "Collected", "datetime"),
                            new Col("resulted_at", "Resulted", "datetime"), new Col("verified_at", "Verified", "datetime"))),
            new Def("pharmacy-sales", "Pharmacy", "Pharmacy sales", "Sales per day by payment method", "bar", """
                    select cast(sale_at as date) as on_date, method, count(*) as bills, sum(total) as amount from pharmacy_sale
                    where tenant_id = ? and sale_at >= ? and sale_at < ? group by cast(sale_at as date), method order by 1, 2""",
                    List.of(new Col("on_date", "Date", "date"), new Col("method", "Method", "text"), new Col("bills", "Bills", "number"), new Col("amount", "Amount", "money"))),
            new Def("top-medicines", "Pharmacy", "Top-selling medicines", "Quantity and value sold per item", "bar", """
                    select si.name as item, sum(si.qty) as qty, sum(si.amount) as amount
                    from pharmacy_sale_item si join pharmacy_sale s on s.id = si.sale_id
                    where s.tenant_id = ? and s.sale_at >= ? and s.sale_at < ? group by si.name order by 3 desc""",
                    List.of(new Col("item", "Item", "text"), new Col("qty", "Qty", "number"), new Col("amount", "Amount", "money"))),
            new Def("stock-valuation", "Pharmacy", "Stock valuation & expiry", "Current stock at MRP, nearest expiry first (date range not applied)", null, """
                    select sku, name, category, batch, expiry, qty, reorder_level, qty * mrp / pack_size as stock_value, qty * purchase_rate / pack_size as cost_value from inventory_item
                    where tenant_id = ? and (? is not null or ? is not null) order by expiry nulls last""",
                    List.of(new Col("sku", "SKU", "text"), new Col("name", "Item", "text"), new Col("category", "Category", "text"), new Col("batch", "Batch", "text"),
                            new Col("expiry", "Expiry", "date"), new Col("qty", "Qty", "number"), new Col("reorder_level", "Reorder at", "number"), new Col("stock_value", "Value (MRP)", "money"), new Col("cost_value", "Value (cost)", "money"))),
            new Def("pharmacy-daily-summary", "Pharmacy", "Daily sales summary", "Bills, sales, discount, GST, returns and credit given per day", "bar", """
                    select cast(sale_at as date) as on_date, count(*) as bills, sum(subtotal) as gross, sum(discount) as discount, sum(tax) as gst,
                      sum(returned) as returns, sum(total - returned) as net_sales, sum(due) as credit_outstanding
                    from pharmacy_sale where tenant_id = ? and sale_at >= ? and sale_at < ? group by cast(sale_at as date) order by 1""",
                    List.of(new Col("on_date", "Date", "date"), new Col("bills", "Bills", "number"), new Col("gross", "Gross", "money"),
                            new Col("discount", "Discount", "money"), new Col("gst", "GST", "money"), new Col("returns", "Returns", "money"),
                            new Col("net_sales", "Net sales", "money"), new Col("credit_outstanding", "Credit still due", "money"))),
            new Def("pharmacy-collections", "Pharmacy", "Collections (cash / UPI / card)", "Money actually received per day, including dues collected, less refunds", "bar", """
                    select cast(at as date) as on_date,
                      sum(case when method='CASH' then amount else 0 end) as cash, sum(case when method='UPI' then amount else 0 end) as upi,
                      sum(case when method='CARD' then amount else 0 end) as card, sum(case when kind='COLLECTION' then amount else 0 end) as dues_collected,
                      sum(case when kind='REFUND' then -amount else 0 end) as refunds, sum(amount) as net
                    from pharmacy_payment where tenant_id = ? and at >= ? and at < ? group by cast(at as date) order by 1""",
                    List.of(new Col("on_date", "Date", "date"), new Col("cash", "Cash", "money"), new Col("upi", "UPI", "money"), new Col("card", "Card", "money"),
                            new Col("dues_collected", "Of which dues collected", "money"), new Col("refunds", "Refunds", "money"), new Col("net", "Net received", "money"))),
            new Def("pharmacy-sales-register", "Pharmacy", "Sales register (bill-wise)", "Every bill with customer, items, discount and payment", null, """
                    select s.sale_no, s.sale_at, coalesce(p.full_name, s.customer_name) as customer, p.phone,
                      (select count(*) from pharmacy_sale_item i where i.sale_id = s.id) as items, s.subtotal, s.discount, s.taxable, s.tax, s.total, s.returned, s.paid, s.due, s.method, s.sold_by
                    from pharmacy_sale s left join patient p on p.id = s.patient_id
                    where s.tenant_id = ? and s.sale_at >= ? and s.sale_at < ? order by s.sale_at desc""",
                    List.of(new Col("sale_no", "Bill", "text"), new Col("sale_at", "Date & time", "datetime"), new Col("customer", "Customer", "text"), new Col("phone", "Phone", "text"), new Col("items", "Items", "number"), new Col("subtotal", "Subtotal", "money"), new Col("discount", "Discount", "money"), new Col("taxable", "Taxable", "money"), new Col("tax", "GST", "money"), new Col("total", "Total", "money"), new Col("returned", "Returned", "money"), new Col("paid", "Paid", "money"), new Col("due", "Due", "money"), new Col("method", "Payment", "text"), new Col("sold_by", "Sold by", "text"))),
            new Def("pharmacy-item-sales", "Pharmacy", "Item-wise sales", "Quantity, bills and value per medicine", "bar", """
                    select si.name as item, max(ii.category) as category, count(distinct s.id) as bills, sum(si.qty) as qty, sum(si.amount) as amount
                    from pharmacy_sale_item si join pharmacy_sale s on s.id = si.sale_id left join inventory_item ii on ii.id = si.item_id
                    where s.tenant_id = ? and s.sale_at >= ? and s.sale_at < ? group by si.name order by 5 desc""",
                    List.of(new Col("item", "Medicine", "text"), new Col("category", "Category", "text"), new Col("bills", "Bills", "number"), new Col("qty", "Qty", "number"), new Col("amount", "Amount", "money"))),
            new Def("pharmacy-near-expiry", "Pharmacy", "Near-expiry & expired stock", "Stock expiring within 90 days or already expired (date range not applied)", null, """
                    select case when expiry < current_date then 'Expired' when expiry <= current_date + interval '30' day then 'Within 30 days'
                             when expiry <= current_date + interval '60' day then 'Within 60 days' else 'Within 90 days' end as status,
                      sku, name, batch, expiry, qty, qty * mrp / pack_size as stock_value
                    from inventory_item where tenant_id = ? and qty > 0 and expiry is not null and expiry <= current_date + interval '90' day
                      and (? is not null or ? is not null) order by expiry""",
                    List.of(new Col("status", "Status", "text"), new Col("sku", "SKU", "text"), new Col("name", "Medicine", "text"), new Col("batch", "Batch", "text"), new Col("expiry", "Expiry", "date"), new Col("qty", "Qty", "number"), new Col("stock_value", "Value (MRP)", "money"))),
            new Def("pharmacy-low-stock", "Pharmacy", "Low stock / reorder list", "Items at or below their reorder level, with a suggested order quantity (date range not applied)", null, """
                    select sku, max(name) as name, max(category) as category, sum(qty) as qty, max(reorder_level) as reorder_level,
                      max(reorder_level) * 2 - sum(qty) as suggested_order, max(mrp) as mrp
                    from inventory_item where tenant_id = ? and active = true and (? is not null or ? is not null)
                    group by sku having sum(qty) <= max(reorder_level) order by 4, 2""",
                    List.of(new Col("sku", "SKU", "text"), new Col("name", "Medicine", "text"), new Col("category", "Category", "text"), new Col("qty", "In stock", "number"), new Col("reorder_level", "Reorder at", "number"), new Col("suggested_order", "Suggested order", "number"), new Col("mrp", "MRP", "money"))),
            new Def("pharmacy-dead-stock", "Pharmacy", "Slow & dead stock", "Items in stock that did not sell at all in the period", null, """
                    select i.sku, i.name, i.category, i.batch, i.expiry, i.qty, i.qty * i.mrp / i.pack_size as stock_value
                    from inventory_item i where i.tenant_id = ? and i.qty > 0 and not exists (
                      select 1 from pharmacy_sale_item si join pharmacy_sale s on s.id = si.sale_id
                      where si.item_id = i.id and s.sale_at >= ? and s.sale_at < ?) order by 7 desc""",
                    List.of(new Col("sku", "SKU", "text"), new Col("name", "Medicine", "text"), new Col("category", "Category", "text"), new Col("batch", "Batch", "text"), new Col("expiry", "Expiry", "date"), new Col("qty", "Qty", "number"), new Col("stock_value", "Value (MRP)", "money"))),
            new Def("pharmacy-stock-movement", "Pharmacy", "Stock movement", "Every stock in / out / adjustment with reference and user", null, """
                    select t.at, i.name, i.batch, t.txn_type, t.qty, t.ref, t.user_name
                    from stock_txn t join inventory_item i on i.id = t.item_id
                    where t.tenant_id = ? and t.at >= ? and t.at < ? order by t.at desc""",
                    List.of(new Col("at", "Date & time", "datetime"), new Col("name", "Medicine", "text"), new Col("batch", "Batch", "text"), new Col("txn_type", "Type", "text"), new Col("qty", "Qty", "number"), new Col("ref", "Reference", "text"), new Col("user_name", "By", "text"))),
            new Def("pharmacy-cashier", "Pharmacy", "Collections by cashier", "Money received per staff member and payment mode", "bar", """
                    select coalesce(by_user, '-') as cashier, count(distinct sale_id) as bills,
                      sum(case when method='CASH' then amount else 0 end) as cash, sum(case when method='UPI' then amount else 0 end) as upi,
                      sum(case when method='CARD' then amount else 0 end) as card, sum(amount) as total
                    from pharmacy_payment where tenant_id = ? and at >= ? and at < ? group by coalesce(by_user, '-') order by 6 desc""",
                    List.of(new Col("cashier", "Cashier", "text"), new Col("bills", "Bills", "number"), new Col("cash", "Cash", "money"), new Col("upi", "UPI", "money"),
                            new Col("card", "Card", "money"), new Col("total", "Total", "money"))),
            new Def("pharmacy-purchases", "Pharmacy", "Purchase register", "Purchase orders by supplier, with status and value", "bar", """
                    select po.po_no, s.name as supplier, po.order_date, po.status, po.received_at, po.total
                    from purchase_order po join supplier s on s.id = po.supplier_id
                    where po.tenant_id = ? and po.order_date >= ? and po.order_date < ? order by po.order_date desc""",
                    List.of(new Col("po_no", "PO", "text"), new Col("supplier", "Supplier", "text"), new Col("order_date", "Ordered", "date"), new Col("status", "Status", "text"), new Col("received_at", "Received", "datetime"), new Col("total", "Value", "money"))),
            new Def("pharmacy-gst-sales", "Pharmacy", "GST sales (rate-wise)", "Taxable value and CGST / SGST per GST rate (returns are in the returns register)", "bar", """
                    select si.gst_pct, count(distinct s.id) as bills, sum(si.taxable) as taxable, sum(si.tax) / 2 as cgst, sum(si.tax) / 2 as sgst,
                      sum(si.tax) as total_tax, sum(si.amount) as invoice_value
                    from pharmacy_sale_item si join pharmacy_sale s on s.id = si.sale_id
                    where s.tenant_id = ? and s.sale_at >= ? and s.sale_at < ? group by si.gst_pct order by 1""",
                    List.of(new Col("gst_pct", "GST %", "number"), new Col("bills", "Bills", "number"), new Col("taxable", "Taxable value", "money"), new Col("cgst", "CGST", "money"), new Col("sgst", "SGST", "money"), new Col("total_tax", "Total GST", "money"), new Col("invoice_value", "Invoice value", "money"))),
            new Def("pharmacy-gst-hsn", "Pharmacy", "GST sales by HSN (for GSTR-1)", "HSN-wise summary: quantity, taxable value and tax", null, """
                    select coalesce(si.hsn, '-') as hsn, si.gst_pct, sum(si.qty - si.returned_qty) as qty, sum(si.taxable) as taxable, sum(si.tax) / 2 as cgst,
                      sum(si.tax) / 2 as sgst, sum(si.amount) as total_value
                    from pharmacy_sale_item si join pharmacy_sale s on s.id = si.sale_id
                    where s.tenant_id = ? and s.sale_at >= ? and s.sale_at < ? group by coalesce(si.hsn, '-'), si.gst_pct order by 1, 2""",
                    List.of(new Col("hsn", "HSN", "text"), new Col("gst_pct", "GST %", "number"), new Col("qty", "Qty", "number"), new Col("taxable", "Taxable value", "money"), new Col("cgst", "CGST", "money"), new Col("sgst", "SGST", "money"), new Col("total_value", "Total value", "money"))),
            new Def("pharmacy-gst-purchases", "Pharmacy", "GST purchases (input tax)", "Taxable value and GST paid on supplier bills, per rate", "bar", """
                    select bi.gst_pct, count(distinct b.id) as bills, sum(bi.taxable) as taxable, sum(bi.tax) / 2 as cgst, sum(bi.tax) / 2 as sgst, sum(bi.tax) as total_tax,
                      sum(bi.amount) as bill_value
                    from purchase_invoice_item bi join purchase_invoice b on b.id = bi.invoice_id
                    where b.tenant_id = ? and b.bill_date >= ? and b.bill_date < ? group by bi.gst_pct order by 1""",
                    List.of(new Col("gst_pct", "GST %", "number"), new Col("bills", "Bills", "number"), new Col("taxable", "Taxable value", "money"), new Col("cgst", "CGST", "money"), new Col("sgst", "SGST", "money"), new Col("total_tax", "Total GST", "money"), new Col("bill_value", "Bill value", "money"))),
            new Def("pharmacy-profit-items", "Pharmacy", "Profit by medicine", "Sales (before GST) minus purchase cost, per medicine", "bar", """
                    select si.name, sum(si.qty) as qty, sum(si.taxable) as sales_ex_gst, sum(si.cost) as cost, sum(si.taxable) - sum(si.cost) as profit,
                      case when sum(si.taxable) = 0 then 0 else round((sum(si.taxable) - sum(si.cost)) * 100 / sum(si.taxable), 1) end as margin_pct
                    from pharmacy_sale_item si join pharmacy_sale s on s.id = si.sale_id
                    where s.tenant_id = ? and s.sale_at >= ? and s.sale_at < ? group by si.name order by 5 desc""",
                    List.of(new Col("name", "Medicine", "text"), new Col("qty", "Qty", "number"), new Col("sales_ex_gst", "Sales (ex GST)", "money"), new Col("cost", "Cost", "money"), new Col("profit", "Profit", "money"), new Col("margin_pct", "Margin %", "number"))),
            new Def("pharmacy-profit-bills", "Pharmacy", "Profit by bill", "Each bill's sales (before GST), cost and profit", null, """
                    select s.sale_no, s.sale_at, coalesce(p.full_name, s.customer_name) as customer, sum(si.taxable) as sales_ex_gst, sum(si.cost) as cost,
                      sum(si.taxable) - sum(si.cost) as profit
                    from pharmacy_sale s join pharmacy_sale_item si on si.sale_id = s.id left join patient p on p.id = s.patient_id
                    where s.tenant_id = ? and s.sale_at >= ? and s.sale_at < ? group by s.id, s.sale_no, s.sale_at, p.full_name, s.customer_name order by s.sale_at desc""",
                    List.of(new Col("sale_no", "Bill", "text"), new Col("sale_at", "Date & time", "datetime"), new Col("customer", "Customer", "text"), new Col("sales_ex_gst", "Sales (ex GST)", "money"), new Col("cost", "Cost", "money"), new Col("profit", "Profit", "money"))),
            new Def("pharmacy-supplier-bills", "Pharmacy", "Supplier bills (purchase register)", "Every supplier bill entered, with GST, paid and due", null, """
                    select b.entry_no, b.bill_no, b.bill_date, s.name as supplier, s.gstin, b.taxable, b.tax, b.total, b.paid, b.total - b.paid as due
                    from purchase_invoice b join supplier s on s.id = b.supplier_id
                    where b.tenant_id = ? and b.bill_date >= ? and b.bill_date < ? order by b.bill_date desc""",
                    List.of(new Col("entry_no", "Entry", "text"), new Col("bill_no", "Supplier bill", "text"), new Col("bill_date", "Bill date", "date"), new Col("supplier", "Supplier", "text"), new Col("gstin", "GSTIN", "text"), new Col("taxable", "Taxable", "money"), new Col("tax", "GST", "money"), new Col("total", "Total", "money"), new Col("paid", "Paid", "money"), new Col("due", "Due", "money"))),
            new Def("pharmacy-supplier-dues", "Pharmacy", "Supplier dues", "What we owe each supplier: bills − payments − returns (date range not applied)", null, """
                    select s.name as supplier, s.phone,
                      coalesce((select sum(total) from purchase_invoice b where b.supplier_id = s.id), 0) as billed,
                      coalesce((select sum(amount) from supplier_payment p where p.supplier_id = s.id), 0) as paid,
                      coalesce((select sum(total) from pharmacy_return r where r.supplier_id = s.id and r.kind = 'SUPPLIER'), 0) as returned,
                      coalesce((select sum(total) from purchase_invoice b where b.supplier_id = s.id), 0)
                        - coalesce((select sum(amount) from supplier_payment p where p.supplier_id = s.id), 0)
                        - coalesce((select sum(total) from pharmacy_return r where r.supplier_id = s.id and r.kind = 'SUPPLIER'), 0) as due
                    from supplier s where s.tenant_id = ? and (? is not null or ? is not null) order by 6 desc""",
                    List.of(new Col("supplier", "Supplier", "text"), new Col("phone", "Phone", "text"), new Col("billed", "Billed", "money"), new Col("paid", "Paid", "money"), new Col("returned", "Returned", "money"), new Col("due", "Due", "money"))),
            new Def("pharmacy-customer-dues", "Pharmacy", "Customer dues (credit)", "Customers who still owe money, oldest bill first (date range not applied)", null, """
                    select p.full_name as customer, p.phone, count(*) as bills, sum(s.due) as due, min(s.sale_at) as oldest_bill
                    from pharmacy_sale s join patient p on p.id = s.patient_id
                    where s.tenant_id = ? and s.due > 0 and (? is not null or ? is not null) group by p.id, p.full_name, p.phone order by 5""",
                    List.of(new Col("customer", "Customer", "text"), new Col("phone", "Phone", "text"), new Col("bills", "Bills due", "number"), new Col("due", "Due", "money"), new Col("oldest_bill", "Oldest bill", "datetime"))),
            new Def("pharmacy-returns", "Pharmacy", "Returns & write-offs", "Customer returns, returns to suppliers and expiry write-offs", "bar", """
                    select r.return_no, r.at, case r.kind when 'SALE' then 'Customer return' when 'SUPPLIER' then 'Return to supplier' else 'Expiry / damage write-off' end as type,
                      coalesce(p.full_name, s.customer_name, sp.name, '-') as party, ps.sale_no as bill, r.total, r.tax, r.refund_method, r.reason, r.by_user
                    from pharmacy_return r left join pharmacy_sale ps on ps.id = r.sale_id left join patient p on p.id = r.patient_id
                      left join pharmacy_sale s on s.id = r.sale_id left join supplier sp on sp.id = r.supplier_id
                    where r.tenant_id = ? and r.at >= ? and r.at < ? order by r.at desc""",
                    List.of(new Col("return_no", "Return", "text"), new Col("at", "Date & time", "datetime"), new Col("type", "Type", "text"), new Col("party", "Customer / supplier", "text"), new Col("bill", "Bill", "text"), new Col("total", "Value", "money"), new Col("tax", "GST", "money"), new Col("refund_method", "Refund", "text"), new Col("reason", "Reason", "text"), new Col("by_user", "By", "text"))),
            new Def("pharmacy-h1-register", "Pharmacy", "Schedule H1 / X register", "Every Schedule H1 and X medicine sold: patient, doctor, prescription, batch and quantity", null, """
                    select s.sale_at, s.sale_no, coalesce(p.full_name, s.customer_name) as patient, coalesce(p.phone, s.customer_phone) as phone, s.doctor_name, s.rx_ref,
                      si.name, si.schedule, si.batch, si.qty
                    from pharmacy_sale_item si join pharmacy_sale s on s.id = si.sale_id left join patient p on p.id = s.patient_id
                    where s.tenant_id = ? and s.sale_at >= ? and s.sale_at < ? and si.schedule in ('H1', 'X') order by s.sale_at""",
                    List.of(new Col("sale_at", "Date & time", "datetime"), new Col("sale_no", "Bill", "text"), new Col("patient", "Patient", "text"), new Col("phone", "Phone", "text"), new Col("doctor_name", "Prescribing doctor", "text"), new Col("rx_ref", "Prescription ref", "text"), new Col("name", "Medicine", "text"), new Col("schedule", "Schedule", "text"), new Col("batch", "Batch", "text"), new Col("qty", "Qty", "number"))));

    private final JdbcClient db;

    public ReportController(JdbcClient db) {
        this.db = db;
    }

    /** Pharmacy-edition workspaces see only pharmacy reports. */
    private boolean visible(Def d) {
        String edition = db.sql("select edition from tenant where id=?").param(Tenant.id()).query(String.class).optional().orElse("");
        return !"PHARMACY".equals(edition) || "Pharmacy".equals(d.group());
    }

    @GetMapping
    public List<Map<String, Object>> catalog() {
        return CATALOG.stream().filter(this::visible).map(d -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("key", d.key());
            m.put("group", d.group());
            m.put("name", d.name());
            m.put("description", d.description());
            return m;
        }).toList();
    }

    @GetMapping("/{key}")
    public Map<String, Object> run(@PathVariable String key, @RequestParam(required = false) LocalDate from,
                                   @RequestParam(required = false) LocalDate to) {
        Def d = CATALOG.stream().filter(x -> x.key().equals(key)).findFirst()
                .filter(this::visible)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown report"));
        LocalDate f = from == null ? LocalDate.now().minusDays(30) : from;
        LocalDate t = (to == null ? LocalDate.now() : to).plusDays(1);
        // doctor-performance joins on dates before the tenant filter
        Object[] params = "doctor-performance".equals(key)
                ? new Object[]{f, t, Tenant.id()}
                : new Object[]{Tenant.id(), f.atStartOfDay(), t.atStartOfDay()};
        List<Map<String, Object>> rows = db.sql(d.sql()).params(params).query().listOfRows();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("key", d.key());
        out.put("name", d.name());
        out.put("description", d.description());
        out.put("chart", d.chart());
        out.put("columns", d.cols());
        out.put("rows", rows);
        out.put("from", f);
        out.put("to", t.minusDays(1));
        return out;
    }
}
