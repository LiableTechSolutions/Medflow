package com.medflow.platform;

/**
 * Request-scoped tenant. Set by {@link AuthInterceptor} from the signed-in user, or by
 * {@link PublicTenantInterceptor} from the X-Tenant header / ?tenant= slug on public endpoints.
 */
public final class Tenant {
    public static final String DEFAULT = "default";
    public static final String PLATFORM = "platform";
    private static final ThreadLocal<String> CURRENT = new ThreadLocal<>();

    private Tenant() {}

    public static String id() {
        String t = CURRENT.get();
        return t == null ? DEFAULT : t;
    }

    static void set(String tenantId) {
        CURRENT.set(tenantId);
    }

    static void clear() {
        CURRENT.remove();
    }
}
