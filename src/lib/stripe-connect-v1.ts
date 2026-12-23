/**
 * Connect via API v1: a chave restrita live não oferece Escrita no
 * recurso "Accounts v2", mas oferece Accounts/Account Links (v1) em
 * Escrita. O equivalente v1 da conta v2 anterior (dashboard full,
 * fees/losses com a Stripe) é a conta Standard.
 */
export type ConnectEntityType = "individual" | "company";

export function buildConnectAccountParams(input: {
  businessName: string;
  contactEmail?: string;
  entityType: ConnectEntityType;
  professionalId: string;
}) {
  return {
    type: "standard" as const,
    country: "BR",
    email: input.contactEmail,
    // Criação mínima: Standard recebe capabilities automáticas pelo país.
    // Pedir capabilities (ex.: pix_payments) na criação retorna 400
    // invalid_request para conta BR; são pedidas depois, best-effort.
    metadata: { professional_id: input.professionalId, business_name: input.businessName },
  };
}

export function buildAccountLinkParams(input: {
  accountId: string;
  refreshUrl: string;
  returnUrl: string;
}) {
  return {
    account: input.accountId,
    refresh_url: input.refreshUrl,
    return_url: input.returnUrl,
    type: "account_onboarding" as const,
    collection_options: { fields: "eventually_due" as const },
  };
}

export type ConnectAccountStatus = {
  status: "active" | "onboarding";
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  requirements: unknown;
};

export function mapConnectAccountStatus(account: {
  charges_enabled?: boolean | null;
  payouts_enabled?: boolean | null;
  details_submitted?: boolean | null;
  requirements?: unknown;
}): ConnectAccountStatus {
  const chargesEnabled = Boolean(account.charges_enabled);
  return {
    status: chargesEnabled ? "active" : "onboarding",
    chargesEnabled,
    payoutsEnabled: Boolean(account.payouts_enabled),
    detailsSubmitted: Boolean(account.details_submitted),
    requirements: account.requirements ?? {},
  };
}

export function buildConnectCapabilitiesParams() {
  return {
    capabilities: {
      card_payments: { requested: true },
      boleto_payments: { requested: true },
      pix_payments: { requested: true },
    },
  };
}
