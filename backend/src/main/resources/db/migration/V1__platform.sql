-- Platform core: tenant, module registry, layered configuration
CREATE TABLE tenant (
    id          VARCHAR(40) PRIMARY KEY,
    name        VARCHAR(200) NOT NULL,
    created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE module_registry (
    tenant_id   VARCHAR(40) NOT NULL REFERENCES tenant(id),
    code        VARCHAR(30) NOT NULL,
    name        VARCHAR(100) NOT NULL,
    description VARCHAR(400),
    enabled     BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order  INT NOT NULL DEFAULT 0,
    PRIMARY KEY (tenant_id, code)
);

CREATE TABLE config_entry (
    tenant_id   VARCHAR(40) NOT NULL REFERENCES tenant(id),
    scope       VARCHAR(40) NOT NULL DEFAULT 'tenant',
    config_key  VARCHAR(100) NOT NULL,
    config_val  TEXT NOT NULL,
    PRIMARY KEY (tenant_id, scope, config_key)
);

INSERT INTO tenant (id, name) VALUES ('default', 'Demo Clinic');

INSERT INTO module_registry (tenant_id, code, name, description, enabled, sort_order) VALUES
 ('default','PAT','Patients','Patient master and registration',TRUE,1),
 ('default','QUE','Queue','Token and waiting queue management',TRUE,2),
 ('default','APT','Appointments','Scheduling and bookings',TRUE,3),
 ('default','CMS','Content & Site','Pages, landing pages and website',TRUE,4),
 ('default','OPD','OPD / EMR','Consultation and prescriptions',FALSE,5),
 ('default','BIL','Billing','Invoices, packages and payments',FALSE,6),
 ('default','PHM','Pharmacy','Pharmacy POS and stock',FALSE,7),
 ('default','LAB','Laboratory','Tests, samples and reports',FALSE,8),
 ('default','IPD','IPD / ADT','Admissions, beds and discharge',FALSE,9),
 ('default','AIX','AI Services','Scribe, summaries, forecasting',FALSE,10);

INSERT INTO config_entry (tenant_id, scope, config_key, config_val) VALUES
 ('default','tenant','theme.primary','#0f766e'),
 ('default','tenant','theme.accent','#f59e0b'),
 ('default','tenant','theme.mode','light'),
 ('default','tenant','theme.radius','10'),
 ('default','tenant','brand.name','MedFlow'),
 ('default','tenant','brand.tagline','One platform for every care setting');
