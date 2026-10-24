package com.medflow.patient;

/**
 * Mobile numbers are stored as digits only. Indian numbers are kept without the +91 / 0 prefix (10 digits), so lookups
 * match; numbers from other countries are kept with "+" and their country code (e.g. "+971501234567").
 */
public final class Phones {
    private Phones() {}

    /** Returns the normalised number, or null when blank or not a plausible phone number. */
    public static String normalize(String raw) {
        if (raw == null) return null;
        String t = raw.trim();
        String d = t.replaceAll("[^0-9]", "");
        if (d.isEmpty()) return null;
        boolean international = t.startsWith("+") || t.startsWith("00");
        if (t.startsWith("00")) d = d.substring(2);
        if (international) {
            if (d.length() == 12 && d.startsWith("91")) return d.substring(2);
            return d.length() >= 8 && d.length() <= 15 ? "+" + d : null;
        }
        if (d.length() == 12 && d.startsWith("91")) d = d.substring(2);
        else if (d.length() == 11 && d.startsWith("0")) d = d.substring(1);
        return d.length() >= 6 && d.length() <= 15 ? d : null;
    }

    /** Digits with country code for WhatsApp / SMS: "+971 50…" stays as is; a 10-digit number gets the default code. */
    public static String international(String phone, String defaultCode) {
        if (phone == null) return "";
        String t = phone.trim();
        String d = t.replaceAll("\\D", "");
        if (t.startsWith("+")) return d;
        if (d.startsWith("00")) return d.substring(2);
        if (d.length() == 11 && d.startsWith("0")) d = d.substring(1);
        if (d.length() == 10) d = (defaultCode == null || defaultCode.isBlank() ? "91" : defaultCode) + d;
        return d;
    }
}
