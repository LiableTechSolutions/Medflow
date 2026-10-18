-- Demo history so dashboards have a week of data on a fresh install
INSERT INTO invoice (tenant_id, invoice_no, patient_id, invoice_date, subtotal, discount, tax, total, paid, status) VALUES
 ('default','INV-00004',3,CURRENT_DATE - INTERVAL '6' DAY,2600,0,0,2600,2600,'PAID'),
 ('default','INV-00005',5,CURRENT_DATE - INTERVAL '5' DAY,4100,200,0,3900,3900,'PAID'),
 ('default','INV-00006',7,CURRENT_DATE - INTERVAL '4' DAY,1850,0,0,1850,1850,'PAID'),
 ('default','INV-00007',8,CURRENT_DATE - INTERVAL '3' DAY,5200,0,0,5200,5200,'PAID'),
 ('default','INV-00008',4,CURRENT_DATE - INTERVAL '2' DAY,3150,150,0,3000,3000,'PAID'),
 ('default','INV-00009',2,CURRENT_DATE - INTERVAL '1' DAY,4600,0,0,4600,4600,'PAID');

INSERT INTO invoice_item (invoice_id, description, qty, unit_price, tax_pct, amount)
SELECT i.id, v.description, v.qty, v.unit_price, 0, v.qty * v.unit_price
FROM (VALUES
 ('INV-00004','Specialist consultation',1,1000),('INV-00004','Ultrasound abdomen',1,1600),
 ('INV-00005','Executive health check',1,3999),('INV-00005','Wound dressing',1,101),
 ('INV-00006','General consultation',1,600),('INV-00006','X-Ray chest',1,700),('INV-00006','ECG',1,550),
 ('INV-00007','Specialist consultation',4,1000),('INV-00007','X-Ray chest',1,1200),
 ('INV-00008','Paediatric consultation',3,700),('INV-00008','Vaccination administration',7,150),
 ('INV-00009','Specialist consultation',3,1200),('INV-00009','ECG',2,500)
) AS v(invoice_no, description, qty, unit_price)
JOIN invoice i ON i.invoice_no = v.invoice_no AND i.tenant_id = 'default';

INSERT INTO payment (invoice_id, amount, method, paid_at)
SELECT i.id, i.total, v.method, CURRENT_TIMESTAMP - (v.days * INTERVAL '1' DAY)
FROM (VALUES ('INV-00004','UPI',6),('INV-00005','CARD',5),('INV-00006','CASH',4),
             ('INV-00007','UPI',3),('INV-00008','INSURANCE',2),('INV-00009','UPI',1)) AS v(invoice_no, method, days)
JOIN invoice i ON i.invoice_no = v.invoice_no AND i.tenant_id = 'default';
