package com.medflow.license;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.HexFormat;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Identity of this installation. The ID mixes a random secret created at first start (kept in the data folder) with this
 * computer's Windows machine ID, so copying the data folder or database to another PC produces a different ID and the
 * licenses issued for this installation stop working there.
 */
@Component
public class Installation {
    private static final String ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private final Path dir;
    private volatile String id;
    private volatile byte[] secret;

    public Installation(@Value("${medflow.data-dir:./data}") String dataDir) {
        this.dir = Path.of(dataDir);
    }

    /** e.g. "K7QM-2XPA-9TRW-4HCN" */
    public String id() {
        if (id == null) {
            byte[] h = sha256(concat(secret(), machineId().getBytes(StandardCharsets.UTF_8)));
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < 16; i++) {
                if (i > 0 && i % 4 == 0) sb.append('-');
                sb.append(ALPHABET.charAt((h[i] & 0xff) % ALPHABET.length()));
            }
            id = sb.toString();
        }
        return id;
    }

    /** Key for local tamper checks (bound to this machine as well). */
    byte[] localKey() {
        return sha256(concat(secret(), ("medflow-local|" + machineId()).getBytes(StandardCharsets.UTF_8)));
    }

    private synchronized byte[] secret() {
        if (secret != null) return secret;
        Path f = dir.resolve("installation.key");
        try {
            if (Files.exists(f)) {
                secret = HexFormat.of().parseHex(Files.readString(f).trim());
            } else {
                Files.createDirectories(dir);
                byte[] s = new byte[32];
                new SecureRandom().nextBytes(s);
                Files.writeString(f, HexFormat.of().formatHex(s));
                secret = s;
            }
        } catch (IOException | IllegalArgumentException e) {
            throw new IllegalStateException("Cannot read or create " + f, e);
        }
        return secret;
    }

    /** Windows MachineGuid (stable for the life of the Windows installation); host name elsewhere. */
    static String machineId() {
        if (System.getProperty("os.name", "").toLowerCase().contains("win")) {
            try {
                Process p = new ProcessBuilder("reg", "query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid").redirectErrorStream(true).start();
                String out = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
                p.waitFor();
                for (String line : out.split("\\R")) {
                    if (line.contains("MachineGuid")) return line.trim().replaceAll(".*\\s(\\S+)$", "$1");
                }
            } catch (Exception ignored) { /* fall through */ }
        }
        try {
            return java.net.InetAddress.getLocalHost().getHostName();
        } catch (Exception e) {
            return "unknown-host";
        }
    }

    static byte[] sha256(byte[] b) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(b);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private static byte[] concat(byte[] a, byte[] b) {
        byte[] out = new byte[a.length + b.length];
        System.arraycopy(a, 0, out, 0, a.length);
        System.arraycopy(b, 0, out, a.length, b.length);
        return out;
    }
}
