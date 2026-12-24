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

// ---------------------------------------------------------------------------
// Prefill do onboarding: o dono já cadastrou tudo no Agendaí; a Stripe
// recebe pronto e ele só confere, informa documento e conta bancária.
// Só preenche campo vazio na conta — nunca sobrescreve o que ele já
// editou no onboarding. Aplicado via accounts.update best-effort.
// ---------------------------------------------------------------------------

export type ConnectPrefillInput = {
  businessName: string;
  publicPageUrl: string;
  entityType: ConnectEntityType;
  /** MCC explícito (configurável); sem ele, deduz da categoria. */
  mcc?: string;
  category?: string | null;
  description?: string | null;
  website?: string | null;
  ownerName?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  city?: string | null;
};

type ExistingAccountLike = {
  business_profile?: {
    name?: string | null;
    url?: string | null;
    mcc?: string | null;
    product_description?: string | null;
    support_email?: string | null;
    support_phone?: string | null;
  } | null;
  individual?: {
    first_name?: string | null;
    last_name?: string | null;
    email?: string | null;
    phone?: string | null;
    address?: { line1?: string | null; city?: string | null } | null;
  } | null;
  company?: {
    name?: string | null;
    phone?: string | null;
    address?: { line1?: string | null; city?: string | null } | null;
  } | null;
};

const MCC_BY_CATEGORY: Array<[RegExp, string]> = [
  [/barbearia|barber|cabelo|sal[aã]o|beleza|est[eé]tica|manicure|unha/i, "7230"],
  [/cl[ií]nica|sa[uú]de|odonto|fisio|terapia|psicolog/i, "8099"],
  [/academia|fitness|personal|pilates|yoga/i, "7997"],
  [/pet|veterin/i, "0742"],
  [/tatuagem|tattoo|piercing/i, "7299"],
];

export function connectMcc(category?: string | null, override?: string): string {
  if (override && /^\d{4}$/.test(override)) return override;
  for (const [pattern, mcc] of MCC_BY_CATEGORY) {
    if (category && pattern.test(category)) return mcc;
  }
  // Serviços pessoais (padrão Agendaí).
  return "7299";
}

function clean(value?: string | null): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function e164BrPhone(value?: string | null): string | undefined {
  const digits = value?.replace(/\D/g, "") ?? "";
  if (digits.length === 10 || digits.length === 11) return `+55${digits}`;
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith("55")) {
    return `+${digits}`;
  }
  return undefined;
}

function splitCityState(city?: string | null): { city?: string; state?: string } {
  const raw = clean(city);
  if (!raw) return {};
  const match = raw.match(/^(.*?)[\s,/|-]+([A-Z]{2})$/i);
  if (match) return { city: match[1].trim(), state: match[2].toUpperCase() };
  return { city: raw };
}

export function connectProductDescription(input: ConnectPrefillInput): string {
  const own = clean(input.description);
  const category = clean(input.category)?.toLowerCase() ?? "cuidados pessoais";
  const template =
    `${input.businessName} oferece serviços de ${category} com agendamento online ` +
    `pela página pública. Os clientes conhecem o negócio pelo link de agendamento ` +
    `e pelas redes sociais, e pagam online (Pix ou cartão) ou no local.`;
  return own && own.length >= 40 ? `${own} ${template}` : template;
}

export function buildConnectPrefillParams(
  input: ConnectPrefillInput,
  existing: ExistingAccountLike = {},
) {
  const email = clean(input.email);
  const phone = e164BrPhone(input.phone);
  const addressLine = clean(input.address);
  const { city, state } = splitCityState(input.city);
  const url = clean(input.website) ?? input.publicPageUrl;
  const bp = existing.business_profile ?? {};

  const businessProfile: Record<string, string> = {};
  if (!clean(bp.name)) businessProfile.name = input.businessName;
  if (!clean(bp.url)) businessProfile.url = url;
  if (!clean(bp.mcc)) businessProfile.mcc = connectMcc(input.category, input.mcc);
  if (!clean(bp.product_description)) {
    businessProfile.product_description = connectProductDescription(input);
  }
  if (email && !clean(bp.support_email)) businessProfile.support_email = email;
  if (phone && !clean(bp.support_phone)) businessProfile.support_phone = phone;

  const address =
    addressLine || city
      ? {
          ...(addressLine ? { line1: addressLine } : {}),
          ...(city ? { city } : {}),
          ...(state ? { state } : {}),
          country: "BR",
        }
      : undefined;

  const params: Record<string, unknown> = {};
  if (Object.keys(businessProfile).length > 0) params.business_profile = businessProfile;

  if (input.entityType === "company") {
    const company: Record<string, unknown> = {};
    if (!clean(existing.company?.name)) company.name = input.businessName;
    if (phone && !clean(existing.company?.phone)) company.phone = phone;
    if (address && !clean(existing.company?.address?.line1)) company.address = address;
    if (Object.keys(company).length > 0) params.company = company;
  } else {
    const individual: Record<string, unknown> = {};
    const owner = clean(input.ownerName);
    if (owner && !clean(existing.individual?.first_name)) {
      const [first, ...rest] = owner.split(/\s+/);
      individual.first_name = first;
      if (rest.length > 0 && !clean(existing.individual?.last_name)) {
        individual.last_name = rest.join(" ");
      }
    }
    if (email && !clean(existing.individual?.email)) individual.email = email;
    if (phone && !clean(existing.individual?.phone)) individual.phone = phone;
    if (address && !clean(existing.individual?.address?.line1)) individual.address = address;
    if (Object.keys(individual).length > 0) params.individual = individual;
  }
  return params;
}
