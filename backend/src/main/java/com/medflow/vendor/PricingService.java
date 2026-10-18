package com.medflow.vendor;

import com.medflow.platform.*;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

/** Plans, coupons and the price quote used by sales provisioning, self-signup and plan changes. */
@Service
public class PricingService {
    private static final BigDecimal HUNDRED = BigDecimal.valueOf(100);
    private final JdbcClient db;

    public PricingService(JdbcClient db) {
        this.db = db;
    }

    public record Plan(String code, String name, BigDecimal price, String unit, String description, String features,
                       int trialDays, boolean selfServe, boolean active, int sortOrder) {}

    public record Coupon(Long id, String code, String description, String discountType, BigDecimal discountValue,
                         String duration, Integer durationMonths, String appliesTo, int minSeats, Integer maxRedemptions,
                         int redeemedCount, LocalDate validFrom, LocalDate validTo, boolean newCustomersOnly,
                         boolean active, LocalDateTime createdAt) {}

    /** All amounts are per month. {@code mrr} is the recurring amount after cycle and recurring coupon discounts. */
    public record Quote(String plan, String planName, int seats, String unit, String cycle, BigDecimal listMonthly,
                        BigDecimal cycleDiscount, BigDecimal couponDiscount, BigDecimal firstMonth, BigDecimal mrr,
                        BigDecimal billedPerCycle, String couponCode, boolean couponValid, String couponMessage,
                        String couponSummary, Long couponId, Integer couponMonths) {}

    public List<Plan> plans(boolean activeOnly) {
        return db.sql("select code, name, price, unit, description, features, trial_days, self_serve, active, sort_order from plan"
                        + (activeOnly ? " where active = true" : "") + " order by sort_order, code")
                .query(Plan.class).list();
    }

    public Optional<Plan> plan(String code) {
        return db.sql("select code, name, price, unit, description, features, trial_days, self_serve, active, sort_order from plan where code=?")
                .param(code).query(Plan.class).optional();
    }

    public List<Coupon> coupons() {
        return db.sql(COUPON_SELECT + " order by created_at desc").query(Coupon.class).list();
    }

    public Optional<Coupon> coupon(String code) {
        if (code == null || code.isBlank()) return Optional.empty();
        return db.sql(COUPON_SELECT + " where upper(code) = ?").param(code.trim().toUpperCase()).query(Coupon.class).optional();
    }

    static final String COUPON_SELECT = """
            select id, code, description, discount_type, discount_value, duration, duration_months, applies_to, min_seats,
                   max_redemptions, redeemed_count, valid_from, valid_to, new_customers_only, active, created_at from coupon""";

    BigDecimal yearlyPct() {
        return db.sql("select config_val from config_entry where tenant_id='platform' and config_key='billing.yearlyDiscountPct'")
                .query(String.class).optional().map(BigDecimal::new).orElse(BigDecimal.valueOf(20));
    }

    /** Why a coupon cannot be used, or null if it can. */
    public String couponProblem(Coupon c, String plan, int seats, String tenantId) {
        LocalDate today = LocalDate.now();
        if (!c.active()) return "This coupon is no longer active";
        if (c.validFrom() != null && today.isBefore(c.validFrom())) return "This coupon is not valid yet";
        if (c.validTo() != null && today.isAfter(c.validTo())) return "This coupon has expired";
        if (c.maxRedemptions() != null && c.redeemedCount() >= c.maxRedemptions()) return "This coupon has reached its usage limit";
        if (c.appliesTo() != null && !c.appliesTo().isBlank()
                && Arrays.stream(c.appliesTo().split(",")).map(String::trim).noneMatch(p -> p.equalsIgnoreCase(plan))) {
            return "This coupon does not apply to the selected plan";
        }
        if (seats < c.minSeats()) return "This coupon needs at least " + c.minSeats() + " seats";
        if (tenantId != null) {
            if (c.newCustomersOnly()) return "This coupon is for new customers only";
            long used = db.sql("select count(*) from coupon_redemption where coupon_id=? and tenant_id=?")
                    .params(c.id(), tenantId).query(Long.class).single();
            if (used > 0) return "This customer has already used this coupon";
        }
        return null;
    }

    public static String summary(Coupon c) {
        String amount = "PERCENT".equals(c.discountType()) ? c.discountValue().stripTrailingZeros().toPlainString() + "% off"
                : "₹" + c.discountValue().stripTrailingZeros().toPlainString() + " off";
        return switch (c.duration()) {
            case "FOREVER" -> amount + " every month";
            case "REPEATING" -> amount + " for " + c.durationMonths() + " months";
            default -> amount + " the first month";
        };
    }

    /**
     * @param tenantId existing customer applying a coupon, or null for a new signup
     * @param manualMrr contract value for plans without a list price (Enterprise)
     */
    public Quote quote(String planCode, int seats, String cycle, BigDecimal manualMrr, String couponCode, String tenantId) {
        Plan p = plan(planCode).orElseThrow(() -> new IllegalArgumentException("Unknown plan"));
        int s = Math.max(1, seats);
        String cyc = "YEARLY".equals(cycle) ? "YEARLY" : "MONTHLY";
        BigDecimal list = p.price() == null ? (manualMrr == null ? BigDecimal.ZERO : manualMrr) : p.price().multiply(BigDecimal.valueOf(s));
        BigDecimal cycleDiscount = "YEARLY".equals(cyc) ? pct(list, yearlyPct()) : BigDecimal.ZERO;
        BigDecimal afterCycle = list.subtract(cycleDiscount);

        BigDecimal couponDiscount = BigDecimal.ZERO;
        boolean valid = false;
        String message = null;
        String summary = null;
        Long couponId = null;
        Integer months = null;
        BigDecimal recurringCoupon = BigDecimal.ZERO;
        if (couponCode != null && !couponCode.isBlank()) {
            Optional<Coupon> c = coupon(couponCode);
            if (c.isEmpty()) {
                message = "Coupon code not found";
            } else {
                message = couponProblem(c.get(), p.code(), s, tenantId);
                if (message == null) {
                    Coupon cp = c.get();
                    valid = true;
                    couponId = cp.id();
                    summary = summary(cp);
                    couponDiscount = "PERCENT".equals(cp.discountType()) ? pct(afterCycle, cp.discountValue())
                            : cp.discountValue().min(afterCycle);
                    months = switch (cp.duration()) {
                        case "FOREVER" -> null;
                        case "REPEATING" -> cp.durationMonths();
                        default -> 1;
                    };
                    if (!"ONCE".equals(cp.duration())) recurringCoupon = couponDiscount;
                    message = "Applied: " + summary;
                }
            }
        }
        BigDecimal firstMonth = afterCycle.subtract(couponDiscount).max(BigDecimal.ZERO);
        BigDecimal mrr = afterCycle.subtract(recurringCoupon).max(BigDecimal.ZERO);
        BigDecimal billed = "YEARLY".equals(cyc) ? firstMonth.multiply(BigDecimal.valueOf(12)) : firstMonth;
        return new Quote(p.code(), p.name(), s, p.unit(), cyc, list, cycleDiscount, couponDiscount, firstMonth, mrr, billed,
                couponCode == null ? null : couponCode.trim().toUpperCase(), valid, message, summary, couponId, months);
    }

    public void redeem(Quote q, String tenantId) {
        if (!q.couponValid() || q.couponId() == null) return;
        db.sql("insert into coupon_redemption (coupon_id, tenant_id, discount_amount, months) values (?,?,?,?)")
                .params(q.couponId(), tenantId, q.couponDiscount(), q.couponMonths()).update();
        db.sql("update coupon set redeemed_count = redeemed_count + 1 where id=?").param(q.couponId()).update();
    }

    private static BigDecimal pct(BigDecimal amount, BigDecimal pct) {
        return amount.multiply(pct).divide(HUNDRED, 2, RoundingMode.HALF_UP);
    }
}
