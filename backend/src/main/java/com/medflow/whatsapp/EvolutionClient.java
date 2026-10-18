package com.medflow.whatsapp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;

/**
 * Minimal client for Evolution API v2 (open-source, self-hosted WhatsApp gateway: https://doc.evolution-api.com).
 * The hospital links its own WhatsApp number by scanning a QR code (or entering a pairing code) shown in MedFlow.
 */
class EvolutionClient {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    private final String base;
    private final String apiKey;
    private final String instance;

    EvolutionClient(String baseUrl, String apiKey, String instance) {
        if (baseUrl == null || baseUrl.isBlank() || apiKey == null || apiKey.isBlank() || instance == null || instance.isBlank()) {
            throw new WhatsAppException("WhatsApp server is not set up. Enter the Evolution API address, API key and instance name in Settings → WhatsApp.");
        }
        this.base = baseUrl.trim().replaceAll("/+$", "");
        this.apiKey = apiKey.trim();
        this.instance = instance.trim();
    }

    /** "open" (connected), "connecting", "close", or "missing" when the instance doesn't exist yet. */
    String state() {
        Res r = call("GET", "/instance/connectionState/" + enc(instance), null);
        if (r.status == 404) return "missing";
        r.require();
        return r.json.path("instance").path("state").asText(r.json.path("state").asText("close"));
    }

    /** Creates the instance if needed and returns a QR code (data URL) and/or a pairing code to link the phone. */
    Map<String, Object> connect(String pairPhone) {
        if ("missing".equals(state())) {
            call("POST", "/instance/create", Map.of("instanceName", instance, "qrcode", true, "integration", "WHATSAPP-BAILEYS")).require();
        }
        String path = "/instance/connect/" + enc(instance) + (pairPhone == null || pairPhone.isBlank() ? "" : "?number=" + enc(pairPhone));
        Res r = call("GET", path, null);
        r.require();
        String qr = r.json.path("base64").asText(r.json.path("qrcode").path("base64").asText(""));
        String pairing = r.json.path("pairingCode").asText("");
        String state = r.json.path("instance").path("state").asText("");
        return Map.of("qr", qr, "pairingCode", pairing, "state", state.isEmpty() ? (qr.isEmpty() && pairing.isEmpty() ? "open" : "connecting") : state);
    }

    void logout() {
        Res r = call("DELETE", "/instance/logout/" + enc(instance), null);
        if (r.status != 404) r.require();
    }

    void sendText(String number, String text) {
        call("POST", "/message/sendText/" + enc(instance), Map.of("number", number, "text", text)).require();
    }

    void sendDocument(String number, String caption, String fileName, String mimeType, String base64) {
        call("POST", "/message/sendMedia/" + enc(instance), Map.of("number", number, "mediatype", "document", "mimetype", mimeType,
                "caption", caption == null ? "" : caption, "media", base64, "fileName", fileName)).require();
    }

    private record Res(int status, JsonNode json, String raw) {
        void require() {
            if (status >= 200 && status < 300) return;
            String msg = json.path("response").path("message").toString();
            if (msg.isBlank() || "\"\"".equals(msg) || "null".equals(msg) || "[]".equals(msg)) msg = json.path("message").asText(raw);
            if (status == 401 || status == 403) throw new WhatsAppException("The WhatsApp server refused the API key. Check it in Settings → WhatsApp.");
            throw new WhatsAppException("WhatsApp server error " + status + ": " + abbreviate(msg), status >= 500 || status == 429);
        }
    }

    private Res call(String method, String path, Object body) {
        try {
            HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(base + path)).timeout(Duration.ofSeconds(20))
                    .header("apikey", apiKey).header("Content-Type", "application/json");
            b.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body)));
            HttpResponse<String> r = HTTP.send(b.build(), HttpResponse.BodyHandlers.ofString());
            JsonNode j;
            try {
                j = r.body() == null || r.body().isBlank() ? JSON.createObjectNode() : JSON.readTree(r.body());
            } catch (Exception e) {
                j = JSON.createObjectNode();
            }
            return new Res(r.statusCode(), j, r.body() == null ? "" : r.body());
        } catch (java.net.ConnectException | java.net.http.HttpConnectTimeoutException e) {
            throw new WhatsAppException("Can't reach the WhatsApp server at " + base + ". Check that it is running and this computer is online.", true);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new WhatsAppException("Interrupted");
        } catch (WhatsAppException e) {
            throw e;
        } catch (Exception e) {
            throw new WhatsAppException("Can't reach the WhatsApp server: " + e.getMessage(), true);
        }
    }

    private static String enc(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8);
    }

    private static String abbreviate(String s) {
        return s == null ? "" : s.length() > 200 ? s.substring(0, 200) + "…" : s;
    }

    /** retryable = the server couldn't be reached or had a temporary problem; the message waits in the outbox. */
    static class WhatsAppException extends RuntimeException {
        final boolean retryable;

        WhatsAppException(String m) {
            this(m, false);
        }

        WhatsAppException(String m, boolean retryable) {
            super(m);
            this.retryable = retryable;
        }
    }
}
