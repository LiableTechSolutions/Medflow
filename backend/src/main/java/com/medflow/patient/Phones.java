package com.medflow.patient;

/** Mobile numbers are stored as digits only, Indian numbers without the +91 / 0 prefix, so lookups match. */
public final class Phones {
    private Phones() {}

    /** Returns the normalised number, or null when blank or not a plausible phone number. */
    public static String normalize(String raw) {
        if (raw == null) return null;
        String d = raw.replaceAll("[^0-9]", "");
        if (d.isEmpty()) return null;
        if (d.length() == 12 && d.startsWith("91")) d = d.substring(2);
        else if (d.length() == 11 && d.startsWith("0")) d = d.substring(1);
        return d.length() >= 6 && d.length() <= 15 ? d : null;
    }
}
