package com.medflow.license;

import java.awt.AWTException;
import java.awt.Color;
import java.awt.Font;
import java.awt.Graphics2D;
import java.awt.MenuItem;
import java.awt.PopupMenu;
import java.awt.RenderingHints;
import java.awt.SystemTray;
import java.awt.TrayIcon;
import java.awt.image.BufferedImage;
import java.net.HttpURLConnection;
import java.net.URI;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * Desktop behaviour of the installed copy (started with -Dmedflow.desktop=true by the Windows launcher):
 * opens the browser when the server is ready, shows a tray icon (Open MedFlow / Stop MedFlow), and a second launch
 * just opens the browser instead of starting another server.
 */
@Component
public class DesktopLauncher {
    private static final Logger log = LoggerFactory.getLogger(DesktopLauncher.class);
    private final ConfigurableApplicationContext ctx;
    private final int port;
    private final boolean openBrowser;

    public DesktopLauncher(ConfigurableApplicationContext ctx, @Value("${server.port:8780}") int port,
                           @Value("${medflow.open-browser:true}") boolean openBrowser) {
        this.ctx = ctx;
        this.port = port;
        this.openBrowser = openBrowser;
    }

    public static boolean enabled() {
        return Boolean.getBoolean("medflow.desktop");
    }

    static final int DEFAULT_PORT = 8780;

    /** Port: --server.port=, -Dserver.port, PORT, server.port in medflow.properties next to the data folder, else 8780. */
    static int configuredPort(String[] args) {
        String p = null;
        for (String a : args) if (a.startsWith("--server.port=")) p = a.substring("--server.port=".length());
        if (p == null) p = System.getProperty("server.port");
        if (p == null) p = System.getenv("PORT");
        if (p == null) {
            java.nio.file.Path f = java.nio.file.Path.of(System.getProperty("medflow.data-dir", "./data")).resolve("../medflow.properties").normalize();
            for (String a : args) if (a.startsWith("--medflow.data-dir=")) f = java.nio.file.Path.of(a.substring(19)).resolve("../medflow.properties").normalize();
            if (java.nio.file.Files.exists(f)) {
                java.util.Properties props = new java.util.Properties();
                try (var in = java.nio.file.Files.newInputStream(f)) {
                    props.load(in);
                    p = props.getProperty("server.port");
                } catch (Exception ignored) { /* use default */ }
            }
        }
        try {
            return p == null ? DEFAULT_PORT : Integer.parseInt(p.trim());
        } catch (NumberFormatException e) {
            return DEFAULT_PORT;
        }
    }

    /** True when another program already listens on the port (checked before starting, to give a clear message). */
    public static boolean portBusy(String[] args) {
        try (java.net.ServerSocket s = new java.net.ServerSocket()) {
            s.setReuseAddress(false);
            s.bind(new java.net.InetSocketAddress(configuredPort(args)));
            return false;
        } catch (java.io.IOException e) {
            return true;
        }
    }

    /** A plain Windows message box (the app has no console window). */
    public static void message(String title, String text) {
        try {
            javax.swing.JOptionPane.showMessageDialog(null, text, title, javax.swing.JOptionPane.ERROR_MESSAGE);
        } catch (Throwable t) {
            System.err.println(title + ": " + text);
        }
    }

    public static String portBusyText(String[] args) {
        int port = configuredPort(args);
        return "MedFlow could not start because another program is already using port " + port + ".\n\n"
                + "Either close that program, or give MedFlow another port: create the file\n"
                + "C:\\ProgramData\\MedFlow\\medflow.properties with the line\n\n    server.port=8790\n\n"
                + "and start MedFlow again. Other computers then open http://<this-pc-name>:8790/";
    }

    /** True if a MedFlow server already answers on this PC (then the browser is opened and this launch ends). */
    public static boolean openIfRunning(String[] args) {
        int port = configuredPort(args);
        try {
            HttpURLConnection c = (HttpURLConnection) URI.create("http://localhost:" + port + "/api/v1/public/license/status").toURL().openConnection();
            c.setConnectTimeout(800);
            c.setReadTimeout(1500);
            // Only an installed MedFlow counts (not another program, nor a cloud/dev server, on the same port).
            if (c.getResponseCode() == 200 && new String(c.getInputStream().readAllBytes()).contains("\"mode\":\"client\"")) {
                openBrowser(port);
                return true;
            }
        } catch (Exception ignored) { /* not running */ }
        return false;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void ready() {
        if (!enabled()) return;
        log.info("MedFlow is running at http://localhost:{}/ (other PCs on the network: http://<this-pc-name>:{}/)", port, port);
        tray();
        if (openBrowser) openBrowser(port);
    }

    static void openBrowser(int port) {
        try {
            new ProcessBuilder("rundll32", "url.dll,FileProtocolHandler", "http://localhost:" + port + "/").start();
        } catch (Exception e) {
            log.warn("Could not open the browser: {}", e.getMessage());
        }
    }

    private void tray() {
        if (!SystemTray.isSupported()) return;
        PopupMenu menu = new PopupMenu();
        MenuItem open = new MenuItem("Open MedFlow");
        open.addActionListener(e -> openBrowser(port));
        MenuItem stop = new MenuItem("Stop MedFlow");
        stop.addActionListener(e -> new Thread(() -> System.exit(SpringApplication.exit(ctx, () -> 0))).start());
        menu.add(open);
        menu.addSeparator();
        menu.add(stop);
        TrayIcon icon = new TrayIcon(iconImage(), "MedFlow — running on port " + port, menu);
        icon.setImageAutoSize(true);
        icon.addActionListener(e -> openBrowser(port));
        try {
            SystemTray.getSystemTray().add(icon);
        } catch (AWTException e) {
            log.warn("No tray icon: {}", e.getMessage());
        }
    }

    private static BufferedImage iconImage() {
        BufferedImage img = new BufferedImage(32, 32, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = img.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
        g.setColor(new Color(0x0f766e));
        g.fillRoundRect(0, 0, 32, 32, 9, 9);
        g.setColor(Color.WHITE);
        g.setFont(new Font("SansSerif", Font.BOLD, 22));
        g.drawString("M", 6, 24);
        g.dispose();
        return img;
    }
}
