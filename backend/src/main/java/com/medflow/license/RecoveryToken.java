package com.medflow.license;

import java.security.PrivateKey;
import java.security.PublicKey;
import java.time.Instant;

/**
 * A one-time key that lets an installed copy's administrator set a new password. Signed by the vendor like a license,
 * bound to one installation and to the request code that installation showed, valid for 24 hours.
 * "purpose" keeps it from ever being accepted as a license (and a license from being accepted as this).
 */
public record RecoveryToken(String purpose, String rid, String installationId, String requestCode, Instant issuedAt, Instant validUntil) {
    public static final String PURPOSE = "ADMIN_RECOVERY";
    static final String PREFIX = "MFR1.";

    public static String sign(RecoveryToken t, PrivateKey key) {
        return LicenseToken.signPayload(t, PREFIX, key);
    }

    public static RecoveryToken verify(String token, PublicKey key) {
        String raw = token == null ? "" : token.trim();
        if (!raw.startsWith(PREFIX)) throw new IllegalArgumentException("This is not a MedFlow recovery key (it should start with MFR1.)");
        RecoveryToken t = LicenseToken.read(LicenseToken.verifyPayload(raw, PREFIX, key), RecoveryToken.class);
        if (!PURPOSE.equals(t.purpose()) || t.installationId() == null || t.requestCode() == null || t.validUntil() == null) {
            throw new IllegalArgumentException("This is not a MedFlow recovery key");
        }
        return t;
    }
}
