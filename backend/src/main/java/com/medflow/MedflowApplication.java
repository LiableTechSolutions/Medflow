package com.medflow;

import com.medflow.license.DesktopLauncher;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
public class MedflowApplication {
    public static void main(String[] args) {
        // A cloud-backup restore asked for last time is put in place before the database opens.
        com.medflow.license.RestorePending.applyIfAny(args);
        if (!DesktopLauncher.enabled()) {
            SpringApplication.run(MedflowApplication.class, args);
            return;
        }
        // Installed copy started from the Start menu / desktop icon.
        if (DesktopLauncher.openIfRunning(args)) return; // already running: just open it
        if (DesktopLauncher.portBusy(args)) {
            DesktopLauncher.message("MedFlow", DesktopLauncher.portBusyText(args));
            System.exit(1);
        }
        try {
            SpringApplication app = new SpringApplication(MedflowApplication.class);
            app.setHeadless(false); // tray icon
            app.run(args);
        } catch (Throwable t) {
            DesktopLauncher.message("MedFlow could not start", "MedFlow could not start: " + rootMessage(t)
                    + "\n\nDetails are in C:\\ProgramData\\MedFlow\\data\\logs\\medflow.log");
            System.exit(1);
        }
    }

    private static String rootMessage(Throwable t) {
        Throwable c = t;
        while (c.getCause() != null && c.getCause() != c) c = c.getCause();
        return c.getMessage() == null ? c.getClass().getSimpleName() : c.getMessage();
    }
}
