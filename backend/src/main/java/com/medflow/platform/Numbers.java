package com.medflow.platform;

import org.springframework.jdbc.core.simple.JdbcClient;

/** Human-readable document numbers (INV-00001, LAB-00001 ...). */
public final class Numbers {
    private Numbers() {}

    public static String next(JdbcClient db, String table, String prefix) {
        long n = db.sql("select count(*) + 1 from " + table + " where tenant_id = ?")
                .param(Tenant.id()).query(Long.class).single();
        return prefix + "-" + String.format("%05d", n);
    }
}
