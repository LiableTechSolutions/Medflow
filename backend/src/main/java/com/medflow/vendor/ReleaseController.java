package com.medflow.vendor;

import com.medflow.license.LicenseToken;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.Signature;
import java.time.LocalDate;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

/**
 * Vendor side of automatic updates and cloud backup.
 *
 * Releases: upload a new version of the installed app (the zip from build-installer.ps1); it is signed with the licence
 * private key so installed copies only accept updates made by you. Installed copies ask /public/updates/latest.
 *
 * Cloud backup: installed copies upload their (already encrypted) daily backup here, authenticated by their licence key;
 * the last 14 per licence are kept. Backups can be listed and downloaded by any valid key of the same customer
 * (so a new PC of the same hospital can restore). The vendor can't read them — they're encrypted with the hospital's password.
 */
@RestController
public class ReleaseController {
    private static final int KEEP_BACKUPS = 14;
    private static final long MAX_BACKUP = 2L * 1024 * 1024 * 1024;
    private final JdbcClient db;
    private final LicenseIssuer issuer;
    private final Path releases, backups;
    private final java.security.PublicKey publicKey;

    public ReleaseController(JdbcClient db, LicenseIssuer issuer, @Value("${medflow.releases-dir:./releases}") String releases,
                             @Value("${medflow.cloud-backups-dir:./cloud-backups}") String backups) throws IOException {
        this.db = db;
        this.issuer = issuer;
        this.releases = Path.of(releases);
        this.backups = Path.of(backups);
        try (var in = new org.springframework.core.io.ClassPathResource("license/public-key.pem").getInputStream()) {
            this.publicKey = LicenseToken.publicKey(new String(in.readAllBytes(), StandardCharsets.US_ASCII));
        }
    }

    // ---- releases (vendor console)

    @GetMapping("/api/v1/platform/releases")
    public List<Map<String, Object>> releases() {
        return db.sql("select id, version, notes, file_name, size_bytes, sha256, published, created_at from app_release order by id desc").query().listOfRows();
    }

    @PostMapping(value = "/api/v1/platform/releases", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public List<Map<String, Object>> upload(@RequestParam String version, @RequestParam(required = false) String notes, @RequestParam("file") MultipartFile file) throws Exception {
        if (!version.matches("\\d+\\.\\d+\\.\\d+")) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Version must look like 1.4.0");
        if (file.isEmpty() || !String.valueOf(file.getOriginalFilename()).toLowerCase().endsWith(".zip")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Upload the .zip made by build-installer.ps1");
        }
        if (db.sql("select count(*) from app_release where version=?").param(version).query(Long.class).single() > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Version " + version + " is already published");
        }
        Files.createDirectories(releases);
        String name = "MedFlow-" + version + "-windows.zip";
        Path target = releases.resolve(name);
        try (InputStream in = file.getInputStream()) {
            Files.copy(in, target, StandardCopyOption.REPLACE_EXISTING);
        }
        String sha = sha256(target);
        Signature s = Signature.getInstance("Ed25519");
        s.initSign(issuer.privateKey());
        s.update(("medflow-release|" + version + "|" + sha).getBytes(StandardCharsets.UTF_8));
        String sig = Base64.getUrlEncoder().withoutPadding().encodeToString(s.sign());
        db.sql("insert into app_release (version, notes, file_name, size_bytes, sha256, signature) values (?,?,?,?,?,?)")
                .params(version, notes, name, Files.size(target), sha, sig).update();
        return releases();
    }

    @PutMapping("/api/v1/platform/releases/{id}")
    public List<Map<String, Object>> publish(@PathVariable long id, @RequestBody Map<String, Boolean> b) {
        db.sql("update app_release set published=? where id=?").params(Boolean.TRUE.equals(b.get("published")), id).update();
        return releases();
    }

    // ---- releases (installed copies)

    @GetMapping("/api/v1/public/updates/latest")
    public Map<String, Object> latest() {
        var rows = db.sql("select version, notes, file_name, size_bytes, sha256, signature, created_at from app_release where published=true").query().listOfRows();
        Map<String, Object> best = null;
        for (var r : rows) if (best == null || compare((String) r.get("version"), (String) best.get("version")) > 0) best = r;
        if (best == null) return Map.of("version", "");
        Map<String, Object> out = new LinkedHashMap<>(best);
        out.put("url", "/api/v1/public/updates/file/" + best.get("version"));
        return out;
    }

    @GetMapping("/api/v1/public/updates/file/{version}")
    public ResponseEntity<Resource> file(@PathVariable String version) {
        String name = db.sql("select file_name from app_release where version=? and published=true").param(version).query(String.class).optional()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "No such version"));
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_OCTET_STREAM)
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(name).build().toString())
                .body(new FileSystemResource(releases.resolve(name)));
    }

    // ---- cloud backup (installed copies, authenticated by their licence key)

    @PostMapping(value = "/api/v1/public/cloud-backup", consumes = MediaType.APPLICATION_OCTET_STREAM_VALUE)
    public Map<String, Object> backup(@RequestHeader("X-License") String token, @RequestHeader("X-Installation") String installation,
                                      jakarta.servlet.http.HttpServletRequest req) throws IOException {
        LicenseToken t = licence(token, installation);
        Path dir = backups.resolve(t.lid().replaceAll("[^A-Za-z0-9-]", "_"));
        Files.createDirectories(dir);
        String name = java.time.LocalDateTime.now().toString().replace(':', '-') + ".mfb";
        Path target = dir.resolve(name);
        long size;
        try (InputStream in = req.getInputStream(); var out = Files.newOutputStream(target)) {
            size = in.transferTo(new java.io.FilterOutputStream(out) {
                long n;

                @Override
                public void write(byte[] b, int off, int len) throws IOException {
                    n += len;
                    if (n > MAX_BACKUP) throw new IOException("Backup too large");
                    out.write(b, off, len);
                }
            });
        }
        db.sql("insert into cloud_backup (lid, installation_id, customer, file_name, size_bytes) values (?,?,?,?,?)")
                .params(t.lid(), installation, t.customer(), name, size).update();
        // Keep the latest 14 per licence.
        var old = db.sql("select id, file_name from cloud_backup where lid=? order by id desc").param(t.lid()).query().listOfRows();
        for (int i = KEEP_BACKUPS; i < old.size(); i++) {
            Files.deleteIfExists(dir.resolve((String) old.get(i).get("file_name")));
            db.sql("delete from cloud_backup where id=?").param(old.get(i).get("id")).update();
        }
        return Map.of("ok", true, "size", size, "name", name);
    }

    @GetMapping("/api/v1/public/cloud-backup")
    public List<Map<String, Object>> backups(@RequestHeader("X-License") String token, @RequestHeader("X-Installation") String installation) {
        LicenseToken t = licence(token, installation);
        return db.sql("select id, installation_id, file_name, size_bytes, created_at from cloud_backup where customer=? order by id desc limit 50")
                .param(t.customer()).query().listOfRows();
    }

    @GetMapping("/api/v1/public/cloud-backup/{id}")
    public ResponseEntity<Resource> download(@PathVariable long id, @RequestHeader("X-License") String token, @RequestHeader("X-Installation") String installation) {
        LicenseToken t = licence(token, installation);
        var b = db.sql("select lid, file_name from cloud_backup where id=? and customer=?").params(id, t.customer()).query().listOfRows().stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Backup not found"));
        Path p = backups.resolve(((String) b.get("lid")).replaceAll("[^A-Za-z0-9-]", "_")).resolve((String) b.get("file_name"));
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_OCTET_STREAM).body(new FileSystemResource(p));
    }

    /** A real, unexpired (grace counts) licence for that installation. */
    private LicenseToken licence(String token, String installation) {
        LicenseToken t;
        try {
            t = LicenseToken.verify(token, publicKey);
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Licence key not valid");
        }
        if (!"*".equals(t.installationId()) && !t.installationId().equalsIgnoreCase(installation)) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Licence is for another installation");
        if (LocalDate.now().isAfter(t.validUntil().plusDays(t.graceDays()))) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Licence expired — renew to use cloud backup");
        return t;
    }

    static String sha256(Path p) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = Files.newInputStream(p)) {
            byte[] buf = new byte[1 << 16];
            for (int n; (n = in.read(buf)) > 0; ) md.update(buf, 0, n);
        }
        return HexFormat.of().formatHex(md.digest());
    }

    /** 1.10.0 > 1.9.3 */
    static int compare(String a, String b) {
        String[] x = a.split("\\."), y = b.split("\\.");
        for (int i = 0; i < Math.max(x.length, y.length); i++) {
            int c = Integer.compare(i < x.length ? Integer.parseInt(x[i]) : 0, i < y.length ? Integer.parseInt(y[i]) : 0);
            if (c != 0) return c;
        }
        return 0;
    }
}
