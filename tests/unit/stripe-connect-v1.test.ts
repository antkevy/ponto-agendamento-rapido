import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  buildAccountLinkParams,
  buildConnectAccountParams,
  buildConnectCapabilitiesParams,
  buildConnectPrefillParams,
  connectMcc,
  mapConnectAccountStatus,
} from "../../src/lib/stripe-connect-v1.ts";

type PrefillParams = {
  business_profile: { url?: string; mcc?: string; product_description?: string };
  individual: {
    first_name?: string;
    last_name?: string;
    phone?: string;
    address: { city?: string; state?: string };
  };
};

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
    assert.equal("capabilities" in p, false);
    const c = buildConnectCapabilitiesParams();
    assert.equal(c.capabilities.pix_payments.requested, true);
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
  test("prefill onboarding com dados do cadastro", () => {
    const p = buildConnectPrefillParams({
      businessName: "BarberShop - Morro Dourado",
      publicPageUrl: "https://agendai-br.lovable.app/p/barbershopmd",
      entityType: "individual",
      category: "Barbearia",
      ownerName: "Antony Kevy Silva",
      email: "teste1@gmail.com",
      phone: "(88) 99999-0000",
      address: "Rua Exemplo, 123",
      city: "Brejo Santo - CE",
    }) as unknown as PrefillParams;
    assert.equal(p.business_profile.url, "https://agendai-br.lovable.app/p/barbershopmd");
    assert.equal(p.business_profile.mcc, "7230");
    assert.match(p.business_profile.product_description, /agendamento online/);
    assert.equal(p.individual.first_name, "Antony");
    assert.equal(p.individual.last_name, "Kevy Silva");
    assert.equal(p.individual.phone, "+5588999990000");
    assert.equal(p.individual.address.city, "Brejo Santo");
    assert.equal(p.individual.address.state, "CE");
  });
  test("prefill não sobrescreve campo já preenchido e MCC configurável", () => {
    const p = buildConnectPrefillParams(
      {
        businessName: "X",
        publicPageUrl: "https://x/p/x",
        entityType: "individual",
        mcc: "7299",
      },
      { business_profile: { url: "https://site.proprio", mcc: "7230" } },
    ) as unknown as PrefillParams;
    assert.equal(p.business_profile.url, undefined);
    assert.equal(p.business_profile.mcc, undefined);
    assert.equal(connectMcc("Barbearia", "7299"), "7299");
    assert.equal(connectMcc(null), "7299");
  });
});
