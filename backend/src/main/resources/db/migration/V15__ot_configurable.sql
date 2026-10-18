-- Operation theatre: everything a hospital needs to set up its own way.
-- Checklist, consent wording, lists, note fields and case numbering live in config_entry (keys ot.*); defaults come from OtSettings.

-- Billing per procedure: assistant-surgeon fee, tax % and extra charge lines (JSON: [{"name": "...", "amount": 0}]).
ALTER TABLE ot_procedure ADD COLUMN assistant_fee NUMERIC(12,2) DEFAULT 0 NOT NULL;
ALTER TABLE ot_procedure ADD COLUMN tax_pct NUMERIC(5,2) DEFAULT 0 NOT NULL;
ALTER TABLE ot_procedure ADD COLUMN extras VARCHAR(2000);

-- Working hours per theatre, used for the usage %.
ALTER TABLE ot_theatre ADD COLUMN day_start VARCHAR(5) DEFAULT '08:00' NOT NULL;
ALTER TABLE ot_theatre ADD COLUMN day_end VARCHAR(5) DEFAULT '18:00' NOT NULL;

-- Values of the hospital's own OT note fields (JSON object keyed by field key).
ALTER TABLE ot_case ADD COLUMN custom_fields VARCHAR(4000);

-- Demo: typical extras and assistant fees.
UPDATE ot_procedure SET assistant_fee = 5000, extras = '[{"name":"OT gases & monitoring","amount":2500},{"name":"Laparoscopy equipment","amount":4000}]'
WHERE tenant_id = 'default' AND code IN ('GS-LAPCHOLE', 'GS-APPX');
UPDATE ot_procedure SET assistant_fee = 8000, extras = '[{"name":"OT gases & monitoring","amount":3000},{"name":"C-arm imaging","amount":3500}]'
WHERE tenant_id = 'default' AND code IN ('OR-TKR', 'OR-ORIF');
UPDATE ot_procedure SET extras = '[{"name":"Arthroscopy equipment","amount":3500}]' WHERE tenant_id = 'default' AND code = 'OR-KNEEARTH';
