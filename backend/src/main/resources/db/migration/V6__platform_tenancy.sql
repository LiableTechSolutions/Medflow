-- Customer (tenant) lifecycle for the vendor control center
ALTER TABLE tenant ADD COLUMN slug VARCHAR(60);
ALTER TABLE tenant ADD COLUMN edition VARCHAR(20) DEFAULT 'CLINIC' NOT NULL;
ALTER TABLE tenant ADD COLUMN plan VARCHAR(20) DEFAULT 'CLINIC' NOT NULL;
ALTER TABLE tenant ADD COLUMN status VARCHAR(12) DEFAULT 'ACTIVE' NOT NULL;
ALTER TABLE tenant ADD COLUMN seats INT DEFAULT 1 NOT NULL;
ALTER TABLE tenant ADD COLUMN mrr NUMERIC(12,2) DEFAULT 0 NOT NULL;
ALTER TABLE tenant ADD COLUMN contact_email VARCHAR(200);
ALTER TABLE tenant ADD COLUMN city VARCHAR(100);
ALTER TABLE tenant ADD COLUMN trial_ends DATE;
ALTER TABLE tenant ADD COLUMN notes VARCHAR(1000);

UPDATE tenant SET slug = 'demo', edition = 'CLINIC', plan = 'CLINIC', status = 'ACTIVE', seats = 4, mrr = 3996,
  contact_email = 'admin@medflow.local', city = 'Pune' WHERE id = 'default';

-- Vendor's own workspace (super admins live here; it never holds clinical data)
INSERT INTO tenant (id, name, slug, edition, plan, status, seats, mrr) VALUES
 ('platform', 'MedFlow Platform', 'platform', 'PLATFORM', 'INTERNAL', 'ACTIVE', 0, 0);

-- Sample customers so the console has a realistic book of business
INSERT INTO tenant (id, name, slug, edition, plan, status, seats, mrr, contact_email, city, trial_ends, created_at) VALUES
 ('t-sunrise', 'Sunrise Kids Clinic', 'sunrise-kids', 'SOLO', 'SOLO', 'ACTIVE', 1, 1499, 'owner@sunrisekids.example', 'Nagpur', NULL, CURRENT_TIMESTAMP - INTERVAL '150' DAY),
 ('t-citycare', 'CityCare Multispeciality', 'citycare', 'CLINIC', 'CLINIC', 'ACTIVE', 12, 11988, 'it@citycare.example', 'Mumbai', NULL, CURRENT_TIMESTAMP - INTERVAL '95' DAY),
 ('t-precision', 'Precision Diagnostics', 'precision-labs', 'LAB', 'DIAGNOSTICS', 'TRIAL', 3, 0, 'ops@precisionlabs.example', 'Bengaluru', CURRENT_DATE + INTERVAL '9' DAY, CURRENT_TIMESTAMP - INTERVAL '5' DAY),
 ('t-metro', 'Metro Hospitals Group', 'metro-hospitals', 'HOSPITAL', 'ENTERPRISE', 'ACTIVE', 140, 185000, 'cio@metrohospitals.example', 'Hyderabad', NULL, CURRENT_TIMESTAMP - INTERVAL '40' DAY),
 ('t-wellness', 'Wellness Pharmacy', 'wellness-pharmacy', 'PHARMACY', 'SOLO', 'SUSPENDED', 2, 0, 'accounts@wellnessrx.example', 'Pune', NULL, CURRENT_TIMESTAMP - INTERVAL '210' DAY);

-- Module rows for sample customers, enabled according to their edition
INSERT INTO module_registry (tenant_id, code, name, description, enabled, sort_order)
SELECT t.id, m.code, m.name, m.description,
  CASE
    WHEN t.edition = 'SOLO' AND m.code IN ('PAT','APT','QUE','OPD','BIL','CMS','RPT') THEN TRUE
    WHEN t.edition = 'CLINIC' AND m.code IN ('PAT','APT','QUE','OPD','BIL','PHM','LAB','CMS','RPT','CRM') THEN TRUE
    WHEN t.edition = 'LAB' AND m.code IN ('PAT','QUE','LAB','BIL','CMS','RPT') THEN TRUE
    WHEN t.edition = 'PHARMACY' AND m.code IN ('PAT','PHM','BIL','RPT') THEN TRUE
    WHEN t.edition = 'HOSPITAL' THEN TRUE
    ELSE FALSE
  END,
  m.sort_order
FROM tenant t CROSS JOIN module_registry m
WHERE m.tenant_id = 'default' AND t.id LIKE 't-%';

INSERT INTO config_entry (tenant_id, scope, config_key, config_val)
SELECT t.id, 'tenant', 'brand.name', t.name FROM tenant t WHERE t.id LIKE 't-%';
