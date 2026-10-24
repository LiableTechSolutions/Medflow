package com.medflow.license;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.Signature;
import java.time.Duration;
import java.time.LocalDate;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.crypto.Cipher;
import javax.crypto.CipherInputStream;
import javax.crypto.CipherOutputStream;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.SpringApplication;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Installed copy ↔ MedFlow server, used only when this PC is online:
 * - Automatic updates: checks the server for a newer version, downloads it, checks its signature (only updates signed
 *   with the MedFlow key are accepted), then replaces the app files and restarts.
 * - Cloud backup: the daily database backup, encrypted on this PC with the hospital's own backup password (AES-256-GCM),
 *   uploaded to the MedFlow server; restore downloads and decrypts one and puts it in place at the next start.
 * Everything else keeps working offline.
 */
@RestController
@RequestMapping("/api/v1/online")
public class OnlineServices {
    private static final Logger log = LoggerFactory.getLogger(OnlineServices.class);
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(8)).followRedirects(HttpClient.Redirect.NORMAL).build();
    private static final byte[] MAGIC = "MFB1".getBytes(StandardCharsets.US_ASCII);
    private final JdbcClient db;
    private final LicenseService license;
    private final Installation installation;
    private final ConfigurableApplicationContext ctx;
    private final Path dataDir;
    private final String defaultVendor;

    public OnlineServices(JdbcClient db, LicenseService license, Installation installation, ConfigurableApplicationContext ctx,
                          @Value("${medflow.data-dir:./data}") String dataDir, @Value("${medflow.vendor-url:}") String vendor) {
        this.db = db;
        this.license = license;
        this.installation = installation;
        this.ctx = ctx;
        this.dataDir = Path.of(dataDir);
        this.defaultVendor = vendor;
    }

    // ---- settings

    @GetMapping("/settings")
    public Map<String, Object> settings(HttpServletRequest req) {
        admin(req);
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("vendorUrl", vendor());
        m.put("currentVersion", currentVersion());
        m.put("canInstall", appDir() != null);
        m.put("autoCheck", !"false".equals(get("updates.auto")));
        m.put("backupEnabled", "true".equals(get("cloud.enabled")));
        m.put("backupPasswordSet", get("cloud.password") != null);
        m.put("lastBackup", get("cloud.last"));
        m.put("lastBackupError", get("cloud.lastError"));
        m.put("latest", get("updates.latest") == null ? null : read(get("updates.latest")));
        m.put("downloaded", get("updates.downloaded"));
        return m;
    }

    @PutMapping("/settings")
    public Map<String, Object> save(@RequestBody Map<String, Object> b, HttpServletRequest req) {
        admin(req);
        if (b.containsKey("vendorUrl")) {
            String u = String.valueOf(b.get("vendorUrl")).trim().replaceAll("/+$", "");
            if (!u.isEmpty() && !u.matches("https?://[^\\s/]+(:\\d+)?(/.*)?")) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter the server address, e.g. https://medflow.example.com");
            put("vendor.url", u);
        }
        if (b.containsKey("autoCheck")) put("updates.auto", String.valueOf(Boolean.TRUE.equals(b.get("autoCheck"))));
        if (b.containsKey("backupPassword")) {
            String pw = String.valueOf(b.get("backupPassword"));
            if (pw.length() < 8) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "The backup password must be at least 8 characters — keep it safe, it is needed to restore");
            put("cloud.password", sealLocal(pw));
        }
        if (b.containsKey("backupEnabled")) {
            boolean on = Boolean.TRUE.equals(b.get("backupEnabled"));
            if (on && get("cloud.password") == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Set a backup password first");
            put("cloud.enabled", String.valueOf(on));
        }
        return settings(req);
    }

    // ---- updates

    @PostMapping("/updates/check")
    public Map<String, Object> check(HttpServletRequest req) {
        admin(req);
        JsonNode latest = getJson("/api/v1/public/updates/latest");
        put("updates.latest", latest.toString());
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("current", currentVersion());
        out.put("latest", latest.path("version").asText(""));
        out.put("notes", latest.path("notes").asText(""));
        out.put("available", isNewer(latest.path("version").asText("")));
        return out;
    }

    @PostMapping("/updates/download")
    public Map<String, Object> download(HttpServletRequest req) throws Exception {
        admin(req);
        JsonNode latest = getJson("/api/v1/public/updates/latest");
        String version = latest.path("version").asText("");
        if (!isNewer(version)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "You already have the latest version");
        // Only updates signed with the MedFlow key are accepted.
        Signature s = Signature.getInstance("Ed25519");
        s.initVerify(license.publicKey());
        s.update(("medflow-release|" + version + "|" + latest.path("sha256").asText()).getBytes(StandardCharsets.UTF_8));
        if (!s.verify(Base64.getUrlDecoder().decode(latest.path("signature").asText()))) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The update's signature is not valid — not installed");
        }
        Path dir = dataDir.resolve("updates");
        Files.createDirectories(dir);
        Path target = dir.resolve("MedFlow-" + version + ".zip");
        HttpResponse<Path> r = HTTP.send(HttpRequest.newBuilder(URI.create(vendorOrFail() + latest.path("url").asText())).timeout(Duration.ofMinutes(20)).build(),
                HttpResponse.BodyHandlers.ofFile(target));
        if (r.statusCode() != 200) throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Download failed (" + r.statusCode() + ")");
        if (!sha256(target).equalsIgnoreCase(latest.path("sha256").asText())) {
            Files.deleteIfExists(target);
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The download is damaged (checksum mismatch) — try again");
        }
        put("updates.downloaded", version);
        return Map.of("downloaded", version, "canInstall", appDir() != null);
    }

    /** Replaces the app files with the downloaded version and restarts. Data is not touched (it lives in the data folder). */
    @PostMapping("/updates/install")
    public Map<String, Object> install(HttpServletRequest req) throws IOException {
        admin(req);
        String version = get("updates.downloaded");
        Path zip = version == null ? null : dataDir.resolve("updates").resolve("MedFlow-" + version + ".zip");
        if (zip == null || !Files.exists(zip)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Download the update first");
        Path app = appDir();
        if (app == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Updates can only be installed in the Windows app");
        Path script = dataDir.resolve("updates").resolve("apply-update.ps1");
        Files.writeString(script, """
                param([string]$Zip, [string]$AppDir, [int]$AppPid)
                $log = Join-Path (Split-Path $Zip) 'update.log'
                "Updating $AppDir from $Zip" | Out-File $log
                Wait-Process -Id $AppPid -Timeout 90 -ErrorAction SilentlyContinue
                $tmp = Join-Path $env:TEMP ('medflow-update-' + [guid]::NewGuid())
                Expand-Archive -Path $Zip -DestinationPath $tmp -Force
                $src = Join-Path $tmp 'MedFlow'
                robocopy $src $AppDir /MIR /NFL /NDL /NJH /NJS /R:5 /W:2 | Out-File -Append $log
                Remove-Item -Recurse -Force $tmp
                Start-Process (Join-Path $AppDir 'MedFlow.exe')
                "Done" | Out-File -Append $log
                """);
        new ProcessBuilder("powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", script.toString(),
                "-Zip", zip.toString(), "-AppDir", app.toString(), "-AppPid", String.valueOf(ProcessHandle.current().pid())).start();
        put("updates.downloaded", null);
        new Thread(() -> {
            try { Thread.sleep(1500); } catch (InterruptedException ignored) { /* exit anyway */ }
            System.exit(SpringApplication.exit(ctx, () -> 0));
        }).start();
        return Map.of("restarting", true, "version", version);
    }

    @Scheduled(initialDelay = 300_000, fixedDelay = 6 * 3600_000L)
    public void autoCheck() {
        if (!license.isClient() || vendor().isEmpty() || "false".equals(get("updates.auto"))) return;
        try {
            put("updates.latest", getJson("/api/v1/public/updates/latest").toString());
        } catch (Exception e) {
            log.debug("Update check skipped: {}", e.getMessage());
        }
    }

    // ---- cloud backup

    @PostMapping("/backup/now")
    public Map<String, Object> backupNow(HttpServletRequest req) {
        admin(req);
        return cloudBackup();
    }

    @Scheduled(initialDelay = 600_000, fixedDelay = 3600_000L)
    public void dailyBackup() {
        if (!license.isClient() || !"true".equals(get("cloud.enabled"))) return;
        String last = get("cloud.last");
        if (last != null && last.startsWith(LocalDate.now().toString())) return;
        try {
            cloudBackup();
        } catch (Exception e) {
            log.info("Cloud backup not done: {}", e.getMessage());
        }
    }

    synchronized Map<String, Object> cloudBackup() {
        String token = currentToken();
        String pw = openLocal(get("cloud.password"));
        if (pw == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Set a backup password first");
        Path tmp = null, enc = null;
        try {
            tmp = Files.createTempFile("medflow-backup", ".zip");
            Files.deleteIfExists(tmp);
            db.sql("BACKUP TO '" + tmp.toAbsolutePath().toString().replace("'", "''") + "'").update();
            enc = Files.createTempFile("medflow-backup", ".mfb");
            encrypt(tmp, enc, pw);
            HttpResponse<String> r = HTTP.send(HttpRequest.newBuilder(URI.create(vendorOrFail() + "/api/v1/public/cloud-backup")).timeout(Duration.ofMinutes(30))
                    .header("Content-Type", "application/octet-stream").header("X-License", token).header("X-Installation", installation.id())
                    .POST(HttpRequest.BodyPublishers.ofFile(enc)).build(), HttpResponse.BodyHandlers.ofString());
            if (r.statusCode() != 200) throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Upload refused (" + r.statusCode() + "): " + r.body());
            put("cloud.last", java.time.LocalDateTime.now().toString());
            put("cloud.lastError", null);
            return Map.of("ok", true, "size", Files.size(enc));
        } catch (ResponseStatusException e) {
            put("cloud.lastError", e.getReason());
            throw e;
        } catch (IOException e) {
            put("cloud.lastError", "Can't reach the MedFlow server (no internet?)");
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Can't reach the MedFlow server (no internet?)");
        } catch (Exception e) {
            put("cloud.lastError", e.getMessage());
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Backup failed: " + e.getMessage());
        } finally {
            try { if (tmp != null) Files.deleteIfExists(tmp); if (enc != null) Files.deleteIfExists(enc); } catch (IOException ignored) { /* temp files */ }
        }
    }

    @GetMapping("/backup/list")
    public List<Map<String, Object>> list(HttpServletRequest req) throws Exception {
        admin(req);
        HttpResponse<String> r = HTTP.send(HttpRequest.newBuilder(URI.create(vendorOrFail() + "/api/v1/public/cloud-backup")).timeout(Duration.ofSeconds(20))
                .header("X-License", currentToken()).header("X-Installation", installation.id()).GET().build(), HttpResponse.BodyHandlers.ofString());
        if (r.statusCode() != 200) throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "MedFlow server: " + r.statusCode());
        return JSON.readValue(r.body(), JSON.getTypeFactory().constructCollectionType(List.class, Map.class));
    }

    /** Downloads and decrypts a backup; it replaces the database when MedFlow next starts. */
    @PostMapping("/backup/restore/{id}")
    public Map<String, Object> restore(@PathVariable long id, @RequestBody Map<String, String> b, HttpServletRequest req) throws Exception {
        admin(req);
        String pw = b.get("password");
        if (pw == null || pw.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter the backup password");
        Path enc = Files.createTempFile("medflow-restore", ".mfb");
        try {
            HttpResponse<Path> r = HTTP.send(HttpRequest.newBuilder(URI.create(vendorOrFail() + "/api/v1/public/cloud-backup/" + id)).timeout(Duration.ofMinutes(30))
                    .header("X-License", currentToken()).header("X-Installation", installation.id()).GET().build(), HttpResponse.BodyHandlers.ofFile(enc));
            if (r.statusCode() != 200) throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Download refused (" + r.statusCode() + ")");
            Path pending = dataDir.resolve(RestorePending.FILE);
            try {
                decrypt(enc, pending, pw);
            } catch (Exception e) {
                Files.deleteIfExists(pending);
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Wrong backup password (or the backup is damaged)");
            }
            return Map.of("ok", true, "message", "Backup ready. Restart MedFlow (tray → Stop, then open it again) to finish the restore.");
        } finally {
            Files.deleteIfExists(enc);
        }
    }

    // ---- encryption: MFB1 | salt(16) | iv(12) | AES-256-GCM(zip)

    static void encrypt(Path in, Path out, String password) throws Exception {
        byte[] salt = new byte[16], iv = new byte[12];
        SecureRandom r = new SecureRandom();
        r.nextBytes(salt);
        r.nextBytes(iv);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key(password, salt), new GCMParameterSpec(128, iv));
        try (OutputStream o = Files.newOutputStream(out)) {
            o.write(MAGIC);
            o.write(salt);
            o.write(iv);
            try (CipherOutputStream co = new CipherOutputStream(o, c); InputStream i = Files.newInputStream(in)) {
                i.transferTo(co);
            }
        }
    }

    static void decrypt(Path in, Path out, String password) throws Exception {
        try (InputStream i = Files.newInputStream(in)) {
            byte[] magic = i.readNBytes(4), salt = i.readNBytes(16), iv = i.readNBytes(12);
            if (!java.util.Arrays.equals(magic, MAGIC)) throw new IOException("Not a MedFlow backup");
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(password, salt), new GCMParameterSpec(128, iv));
            // GCM checks the tag at the end: a wrong password fails there, before the file is used.
            byte[] plain = c.doFinal(i.readAllBytes());
            Files.write(out, plain);
        }
    }

    private static SecretKeySpec key(String password, byte[] salt) throws Exception {
        byte[] k = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(new PBEKeySpec(password.toCharArray(), salt, 120_000, 256)).getEncoded();
        return new SecretKeySpec(k, "AES");
    }

    /** The backup password, kept on this PC encrypted with the installation's own key. */
    private String sealLocal(String s) {
        try {
            byte[] iv = new byte[12];
            new SecureRandom().nextBytes(iv);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(installation.localKey(), "AES"), new GCMParameterSpec(128, iv));
            byte[] ct = c.doFinal(s.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(iv) + ":" + HexFormat.of().formatHex(ct);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private String openLocal(String sealed) {
        if (sealed == null || !sealed.contains(":")) return null;
        try {
            String[] p = sealed.split(":");
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(installation.localKey(), "AES"), new GCMParameterSpec(128, HexFormat.of().parseHex(p[0])));
            return new String(c.doFinal(HexFormat.of().parseHex(p[1])), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }

    // ---- helpers

    private JsonNode getJson(String path) {
        try {
            HttpResponse<String> r = HTTP.send(HttpRequest.newBuilder(URI.create(vendorOrFail() + path)).timeout(Duration.ofSeconds(20)).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            if (r.statusCode() != 200) throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "MedFlow server: " + r.statusCode());
            return JSON.readTree(r.body());
        } catch (ResponseStatusException e) {
            throw e;
        } catch (IOException e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Can't reach the MedFlow server (no internet?)");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Interrupted");
        }
    }

    private boolean isNewer(String latest) {
        if (latest == null || !latest.matches("\\d+\\.\\d+\\.\\d+")) return false;
        String cur = currentVersion();
        if (!cur.matches("\\d+\\.\\d+\\.\\d+")) return true;
        String[] a = latest.split("\\."), b = cur.split("\\.");
        for (int i = 0; i < 3; i++) {
            int c = Integer.compare(Integer.parseInt(a[i]), Integer.parseInt(b[i]));
            if (c != 0) return c > 0;
        }
        return false;
    }

    static String currentVersion() {
        return System.getProperty("jpackage.app-version", "dev");
    }

    /** The folder holding MedFlow.exe when running as the Windows app, else null. */
    static Path appDir() {
        String exe = System.getProperty("jpackage.app-path");
        return exe == null ? null : Path.of(exe).getParent();
    }

    private String vendor() {
        String v = get("vendor.url");
        return v == null || v.isBlank() ? defaultVendor == null ? "" : defaultVendor : v;
    }

    private String vendorOrFail() {
        String v = vendor();
        if (v.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter the MedFlow server address first (Settings → License → Updates & cloud backup)");
        return v;
    }

    private String currentToken() {
        String t = db.sql("select v from license_store where k='token'").query(String.class).optional().orElse(null);
        if (t == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Activate a licence first");
        return t;
    }

    private String get(String k) {
        return db.sql("select v from license_store where k=?").param(k).query(String.class).optional().orElse(null);
    }

    private void put(String k, String v) {
        if (v == null) { db.sql("delete from license_store where k=?").param(k).update(); return; }
        if (db.sql("update license_store set v=?, updated_at=CURRENT_TIMESTAMP where k=?").params(v, k).update() == 0) {
            db.sql("insert into license_store (k, v) values (?,?)").params(k, v).update();
        }
    }

    private static Object read(String json) {
        try { return JSON.readValue(json, Map.class); } catch (Exception e) { return null; }
    }

    static String sha256(Path p) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = Files.newInputStream(p)) {
            byte[] buf = new byte[1 << 16];
            for (int n; (n = in.read(buf)) > 0; ) md.update(buf, 0, n);
        }
        return HexFormat.of().formatHex(md.digest());
    }

    private void admin(HttpServletRequest req) {
        if (!license.isClient()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Only in the installed app");
        AuthController.User me = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        if (me == null || !me.isAdmin()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only an administrator can do this");
    }
}
