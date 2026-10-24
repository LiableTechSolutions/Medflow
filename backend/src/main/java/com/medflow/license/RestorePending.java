package com.medflow.license;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.LocalDateTime;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Finishes a cloud-backup restore before the database is opened: the decrypted backup (a zip holding medflow.mv.db)
 * replaces the database; the old one is kept beside it as medflow.mv.db.before-restore-<time>.
 */
public final class RestorePending {
    static final String FILE = "restore-pending.zip";

    private RestorePending() {}

    public static void applyIfAny(String[] args) {
        String dir = System.getProperty("medflow.data-dir", System.getenv().getOrDefault("MEDFLOW_DATA", "./data"));
        for (String a : args) if (a.startsWith("--medflow.data-dir=")) dir = a.substring("--medflow.data-dir=".length());
        Path data = Path.of(dir), pending = data.resolve(FILE);
        if (!Files.exists(pending)) return;
        try {
            Path db = data.resolve("medflow.mv.db");
            Path restored = data.resolve("medflow.mv.db.restoring");
            boolean found = false;
            try (ZipInputStream zip = new ZipInputStream(Files.newInputStream(pending))) {
                for (ZipEntry e; (e = zip.getNextEntry()) != null; ) {
                    if (Path.of(e.getName()).getFileName().toString().equals("medflow.mv.db")) {
                        Files.copy((InputStream) zip, restored, StandardCopyOption.REPLACE_EXISTING);
                        found = true;
                    }
                }
            }
            if (!found) throw new IOException("medflow.mv.db not in the backup");
            if (Files.exists(db)) Files.move(db, data.resolve("medflow.mv.db.before-restore-" + LocalDateTime.now().toString().replace(':', '-')));
            Files.move(restored, db);
            Files.delete(pending);
            System.out.println("MedFlow: database restored from the cloud backup.");
        } catch (IOException e) {
            System.err.println("MedFlow: restore failed, keeping the current database: " + e.getMessage());
        }
    }
}
