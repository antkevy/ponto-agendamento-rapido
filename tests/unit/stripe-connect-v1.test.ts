import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  buildAccountLinkParams,
  buildConnectAccountParams,
  mapConnectAccountStatus,
} from "../../src/lib/stripe-connect-v1.ts";

describe("Connect v1", () => {
  test("conta Standard BR com Pix, cartão e boleto", () => {
    const p = buildConnectAccountParams({
      businessName: "BarberShop",
      contactEmail: "a@b.com",
      entityType: "individual",
      professionalId: "pro1",
    });
    assert.equal(p.type, "standard");
    assert.equal(p.country, "BR");
    assert.equal(p.default_currency, "brl");
    assert.equal(p.capabilities.pix_payments.requested, true);
    assert.equal(p.capabilities.card_payments.requested, true);
    assert.equal(p.capabilities.boleto_payments.requested, true);
    assert.equal(p.metadata.professional_id, "pro1");
  });
  test("link de onboarding v1", () => {
    const p = buildAccountLinkParams({
      accountId: "acct_1",
      refreshUrl: "https://x/refresh",
      returnUrl: "https://x/return",
    });
    assert.equal(p.type, "account_onboarding");
    assert.equal(p.account, "acct_1");
    assert.equal(p.collection_options.fields, "eventually_due");
  });
  test("status mapeia charges/payouts/details", () => {
    assert.deepEqual(
      mapConnectAccountStatus({
        charges_enabled: true,
        payouts_enabled: false,
        details_submitted: true,
        requirements: { currently_due: [] },
      }),
      {
        status: "active",
        chargesEnabled: true,
        payoutsEnabled: false,
        detailsSubmitted: true,
        requirements: { currently_due: [] },
      },
    );
    assert.equal(mapConnectAccountStatus({}).status, "onboarding");
  });
});
