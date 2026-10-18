-- Every screen label is now a key in the label service (the English text is the key), so keys can be full sentences.
ALTER TABLE i18n_override ALTER COLUMN msg_key SET DATA TYPE VARCHAR(500);
ALTER TABLE i18n_override ALTER COLUMN msg_value SET DATA TYPE VARCHAR(1000);
