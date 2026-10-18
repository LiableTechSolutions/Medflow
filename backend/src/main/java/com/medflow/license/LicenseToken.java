package com.medflow.license;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.time.LocalDate;
import java.util.Base64;
import java.util.List;

/**
 * A license: a JSON payload signed with the vendor's Ed25519 private key. Format: base64url(payload).base64url(signature),
 * shown to people with a "MF1." prefix. Only the vendor portal holds the private key; installed copies carry the public
 * key, so they can check a license but never create or alter one.
 *
 * installationId binds the license to one installation; "*" is allowed only for short starter keys (see LicenseService).
 */
public record LicenseToken(String lid, String customer, String edition, List<String> modules, int seats, String installationId,
                           LocalDate issuedOn, LocalDate validUntil, int graceDays, String type) {

    private static final ObjectMapper JSON = new ObjectMapper().findAndRegisterModules()
            .disable(com.fasterxml.jackson.databind.SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
            .disable(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);
    private static final String PREFIX = "MF1.";

    public static String sign(LicenseToken t, PrivateKey key) {
        return signPayload(t, PREFIX, key);
    }

    /** Returns the license if the signature is valid, otherwise throws IllegalArgumentException. */
    public static LicenseToken verify(String token, PublicKey key) {
        byte[] payload = verifyPayload(token, PREFIX, key);
        try {
            // Other signed documents (e.g. recovery keys) carry a "purpose"; they are never accepted as a license.
            var tree = JSON.readTree(payload);
            if (tree.has("purpose") || !tree.hasNonNull("lid") || !tree.hasNonNull("validUntil") || !tree.hasNonNull("issuedOn")) {
                throw new IllegalArgumentException("This is not a MedFlow license token");
            }
            return JSON.treeToValue(tree, LicenseToken.class);
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalArgumentException("This license token is damaged or incomplete");
        }
    }

    /** Signs any JSON document with the vendor key: prefix + base64url(json) + "." + base64url(signature). */
    public static String signPayload(Object doc, String prefix, PrivateKey key) {
        try {
            byte[] payload = JSON.writeValueAsBytes(doc);
            Signature s = Signature.getInstance("Ed25519");
            s.initSign(key);
            s.update(payload);
            Base64.Encoder b = Base64.getUrlEncoder().withoutPadding();
            return prefix + b.encodeToString(payload) + "." + b.encodeToString(s.sign());
        } catch (Exception e) {
            throw new IllegalStateException("Could not sign", e);
        }
    }

    /** Checks the vendor signature and returns the signed JSON bytes; IllegalArgumentException if anything is wrong. */
    public static byte[] verifyPayload(String token, String prefix, PublicKey key) {
        String raw = token == null ? "" : token.replaceAll("\\s+", "");
        if (raw.startsWith(prefix)) raw = raw.substring(prefix.length());
        String[] parts = raw.split("\\.");
        if (parts.length != 2) throw new IllegalArgumentException("This is not a MedFlow license token");
        try {
            byte[] payload = Base64.getUrlDecoder().decode(parts[0]);
            Signature s = Signature.getInstance("Ed25519");
            s.initVerify(key);
            s.update(payload);
            if (!s.verify(Base64.getUrlDecoder().decode(parts[1]))) throw new IllegalArgumentException("The license signature is not valid");
            return payload;
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalArgumentException("This license token is damaged or incomplete");
        }
    }

    static <T> T read(byte[] json, Class<T> type) {
        try {
            return JSON.readValue(json, type);
        } catch (Exception e) {
            throw new IllegalArgumentException("This key is damaged or incomplete");
        }
    }

    public static PublicKey publicKey(String pem) {
        try {
            return KeyFactory.getInstance("Ed25519").generatePublic(new X509EncodedKeySpec(der(pem)));
        } catch (Exception e) {
            throw new IllegalStateException("Bad license public key", e);
        }
    }

    public static PrivateKey privateKey(String pem) {
        try {
            return KeyFactory.getInstance("Ed25519").generatePrivate(new PKCS8EncodedKeySpec(der(pem)));
        } catch (Exception e) {
            throw new IllegalStateException("Bad license private key", e);
        }
    }

    private static byte[] der(String pem) {
        return Base64.getMimeDecoder().decode(pem.replaceAll("-----[A-Z ]+-----", "").getBytes(StandardCharsets.US_ASCII));
    }
}
