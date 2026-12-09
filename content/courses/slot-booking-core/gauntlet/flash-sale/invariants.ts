import { defineInvariants } from "@forge/testkit";
import { chargedAtMostOnce, everyChargeHasOneBooking, noOversell, noStuckPayments } from "../_shared/slot-invariants.ts";

export default defineInvariants({
  "no-oversell": noOversell,
  "charged-at-most-once": chargedAtMostOnce,
  "every-charge-has-one-booking": everyChargeHasOneBooking,
  "no-stuck-payments": noStuckPayments,
});
