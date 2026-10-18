-- A user keeps a primary role (app_user.role, used for their default dashboard) and may hold extra roles.
-- Access is the union of all their roles.
CREATE TABLE user_role (
    user_id     BIGINT NOT NULL REFERENCES app_user(id),
    role        VARCHAR(30) NOT NULL,
    PRIMARY KEY (user_id, role)
);

-- Workspace-defined roles (Nurse in-charge, OT technician, ...) in addition to the built-in ones.
CREATE TABLE role_def (
    tenant_id   VARCHAR(40) NOT NULL,
    code        VARCHAR(30) NOT NULL,
    name        VARCHAR(100) NOT NULL,
    created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
    PRIMARY KEY (tenant_id, code)
);

-- Link a login to a doctor profile (own OPD list, signs as that doctor, OT surgeon).
ALTER TABLE app_user ADD COLUMN doctor_id BIGINT;
