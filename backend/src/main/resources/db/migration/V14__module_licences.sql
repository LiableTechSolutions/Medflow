-- Modules are licensed to a workspace by the product (vendor super admin / plan). The workspace admin can only switch
-- licensed modules on or off; unlicensed modules are not shown to the workspace at all.
ALTER TABLE module_registry ADD COLUMN licensed BOOLEAN DEFAULT FALSE NOT NULL;

-- Existing workspaces keep exactly what they use today.
UPDATE module_registry SET licensed = enabled;

-- The demo workspace showcases the full product.
UPDATE module_registry SET licensed = TRUE WHERE tenant_id = 'default';
