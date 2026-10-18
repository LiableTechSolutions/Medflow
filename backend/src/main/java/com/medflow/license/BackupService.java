package com.medflow.license;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.Comparator;
import java.util.List;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;

/** Installed copies: a full database backup every day (and two minutes after start), keeping the last 14. */
@Configuration
@EnableScheduling
public class BackupService {
    private static final Logger log = LoggerFactory.getLogger(BackupService.class);
    private static final int KEEP = 14;
    private final JdbcClient db;
    private final LicenseService license;
    private final Path dir;

    public BackupService(JdbcClient db, LicenseService license, @Value("${medflow.data-dir:./data}") String dataDir) {
        this.db = db;
        this.license = license;
        this.dir = Path.of(dataDir).resolve("backups");
    }

    @Scheduled(initialDelay = 120_000, fixedDelay = 6 * 60 * 60 * 1000)
    public void backupIfDue() {
        if (!license.isClient()) return;
        Path target = dir.resolve("medflow-" + LocalDate.now() + ".zip");
        if (Files.exists(target)) return;
        try {
            Files.createDirectories(dir);
            db.sql("BACKUP TO '" + target.toAbsolutePath().toString().replace("'", "''") + "'").update();
            log.info("Backup written: {}", target);
            prune();
        } catch (Exception e) {
            log.warn("Backup failed: {}", e.getMessage());
        }
    }

    private void prune() throws IOException {
        try (Stream<Path> s = Files.list(dir)) {
            List<Path> old = s.filter(p -> p.getFileName().toString().matches("medflow-\\d{4}-\\d{2}-\\d{2}\\.zip"))
                    .sorted(Comparator.reverseOrder()).skip(KEEP).toList();
            for (Path p : old) Files.deleteIfExists(p);
        }
    }
}
