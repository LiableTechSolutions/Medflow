package com.medflow.platform;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.stereotype.Component;

/**
 * Remembers when each background job (outboxes, webhooks) next has work, so the job only queries the database when
 * something is waiting. A hosted database that sleeps when idle (Neon) can then sleep, instead of being woken every
 * few seconds. Anything queued wakes its job at the next tick; otherwise the job looks once an hour as a safety net.
 */
@Component
public class WorkHint {
    static final long SAFETY_MS = 3_600_000;
    private final Map<String, AtomicLong> next = new ConcurrentHashMap<>();

    private AtomicLong slot(String job) {
        return next.computeIfAbsent(job, k -> new AtomicLong(0)); // 0 = check at the first tick after start
    }

    /** True when the job should look in the database now. */
    public boolean due(String job) {
        return System.currentTimeMillis() >= slot(job).get();
    }

    /** Something was queued: look at the next tick. */
    public void soon(String job) {
        slot(job).set(0);
    }

    /** After a run: look again when the earliest waiting item is due (null = nothing waiting), at most an hour away. */
    public void after(String job, LocalDateTime earliest) {
        long now = System.currentTimeMillis();
        long at = earliest == null ? now + SAFETY_MS : earliest.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli();
        slot(job).set(Math.min(now + SAFETY_MS, Math.max(at, now + 5_000)));
    }
}
