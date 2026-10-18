-- WhatsApp becomes its own module (licensed per plan, switchable per workspace), with an outbox for offline sending.

INSERT INTO module_registry (tenant_id, code, name, description, enabled, licensed, sort_order)
SELECT id, 'WAP', 'WhatsApp', 'Messages to patients and customers from your own WhatsApp: any number, templates, bulk lists, message log', TRUE, TRUE, 14
FROM tenant WHERE id <> 'platform';

-- Outbox: messages that couldn't go out (no internet / gateway down) wait as QUEUED and are retried automatically.
ALTER TABLE whatsapp_message ADD COLUMN recipient_name VARCHAR(200);
ALTER TABLE whatsapp_message ADD COLUMN attempts INT DEFAULT 0 NOT NULL;
ALTER TABLE whatsapp_message ADD COLUMN next_try_at TIMESTAMP;
ALTER TABLE whatsapp_message ADD COLUMN sent_at TIMESTAMP;
CREATE INDEX ix_whatsapp_message_queue ON whatsapp_message (status, next_try_at);
