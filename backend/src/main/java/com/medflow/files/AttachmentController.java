package com.medflow.files;

import com.medflow.platform.AccessService;
import com.medflow.platform.AuthController;
import com.medflow.platform.AuthInterceptor;
import com.medflow.platform.Tenant;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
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
 * Files attached to records — ID proofs, outside lab reports, scanned supplier bills, staff documents. Stored on disk
 * under the data folder (one folder per workspace, random file names), up to 10 MB each, common document and image
 * types only. Who may see / add files follows the record's module (e.g. a patient's files need Patients access).
 */
@RestController
@RequestMapping("/api/v1/attachments")
public class AttachmentController {
    /** Record type → module whose rights apply. */
    static final Map<String, String> ENTITIES = Map.of("patient", "PAT", "invoice", "BIL", "pharmacy_sale", "PHM", "purchase_bill", "PHM",
            "supplier", "PHM", "staff", "HRM", "admission", "IPD", "lab_order", "LAB");
    static final Set<String> TYPES = Set.of("application/pdf", "image/png", "image/jpeg", "image/webp", "image/gif", "text/plain", "text/csv",
            "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    static final long MAX = 10L * 1024 * 1024;
    private final JdbcClient db;
    private final AccessService access;
    private final Path root;

    public AttachmentController(JdbcClient db, AccessService access, @Value("${medflow.data-dir:./data}") String dataDir) {
        this.db = db;
        this.access = access;
        this.root = Path.of(dataDir).resolve("attachments");
    }

    public record Attachment(Long id, String entity, Long entityId, String fileName, String mimeType, long sizeBytes, String note,
                             String uploadedBy, java.time.LocalDateTime at) {}

    @GetMapping
    public List<Attachment> list(@RequestParam String entity, @RequestParam long entityId, HttpServletRequest req) {
        check(req, entity, false);
        return db.sql("""
                select id, entity, entity_id, file_name, mime_type, size_bytes, note, uploaded_by, at from attachment
                where tenant_id=? and entity=? and entity_id=? order by id desc""").params(Tenant.id(), entity, entityId).query(Attachment.class).list();
    }

    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public List<Attachment> upload(@RequestParam String entity, @RequestParam long entityId, @RequestParam("file") MultipartFile file,
                                   @RequestParam(required = false) String note, HttpServletRequest req) throws IOException {
        AuthController.User me = check(req, entity, true);
        if (file.isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a file");
        if (file.getSize() > MAX) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Files can be at most 10 MB");
        String type = file.getContentType() == null ? "" : file.getContentType().toLowerCase();
        if (!TYPES.contains(type)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Only PDF, images, Word, Excel, CSV and text files can be attached");
        String name = file.getOriginalFilename() == null ? "file" : Path.of(file.getOriginalFilename()).getFileName().toString();
        if (name.length() > 200) name = name.substring(name.length() - 200);
        String stored = UUID.randomUUID().toString();
        Path dir = root.resolve(safe(Tenant.id()));
        Files.createDirectories(dir);
        file.transferTo(dir.resolve(stored).toAbsolutePath());
        db.sql("insert into attachment (tenant_id, entity, entity_id, file_name, mime_type, size_bytes, stored_as, note, uploaded_by) values (?,?,?,?,?,?,?,?,?)")
                .params(Tenant.id(), entity, entityId, name, type, file.getSize(), stored, note == null || note.isBlank() ? null : note.trim(), me.fullName()).update();
        return list(entity, entityId, req);
    }

    @GetMapping("/{id}/file")
    public ResponseEntity<Resource> download(@PathVariable long id, @RequestParam(defaultValue = "false") boolean inline, HttpServletRequest req) {
        Map<String, Object> a = row(id);
        check(req, (String) a.get("entity"), false);
        Path p = root.resolve(safe(Tenant.id())).resolve((String) a.get("stored_as"));
        if (!Files.exists(p)) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "The file is missing from the data folder");
        return ResponseEntity.ok().contentType(MediaType.parseMediaType((String) a.get("mime_type")))
                .header(HttpHeaders.CONTENT_DISPOSITION, (inline ? ContentDisposition.inline() : ContentDisposition.attachment())
                        .filename((String) a.get("file_name"), java.nio.charset.StandardCharsets.UTF_8).build().toString())
                .header("X-Content-Type-Options", "nosniff")
                .body(new FileSystemResource(p));
    }

    @DeleteMapping("/{id}")
    public Map<String, Object> delete(@PathVariable long id, HttpServletRequest req) throws IOException {
        Map<String, Object> a = row(id);
        AuthController.User me = check(req, (String) a.get("entity"), true);
        if (!me.isAdmin() && !me.fullName().equals(a.get("uploaded_by"))) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only the person who added the file or an administrator can delete it");
        }
        db.sql("delete from attachment where id=?").param(id).update();
        Files.deleteIfExists(root.resolve(safe(Tenant.id())).resolve((String) a.get("stored_as")));
        return Map.of("ok", true);
    }

    private Map<String, Object> row(long id) {
        return db.sql("select * from attachment where tenant_id=? and id=?").params(Tenant.id(), id).query().listOfRows().stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "File not found"));
    }

    private AuthController.User check(HttpServletRequest req, String entity, boolean write) {
        AuthController.User me = (AuthController.User) req.getAttribute(AuthInterceptor.USER_ATTR);
        String module = ENTITIES.get(entity);
        if (module == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Files can't be attached to " + entity);
        var p = access.forUser(me).get(module);
        if (!me.isAdmin() && (p == null || (write ? !p.edit() : !p.view()))) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Your role can't " + (write ? "add" : "see") + " these files");
        }
        return me;
    }

    private static String safe(String s) {
        return s.replaceAll("[^A-Za-z0-9_-]", "_");
    }
}
