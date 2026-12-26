/**
 * Agendamento público avulso (página /p/:slug) — somente no Worker.
 *
 * Antes, o navegador inseria direto em `agendamentos` via PostgREST como
 * anon: o Turnstile era verificado num endpoint separado (oracle) sem
 * amarrar o token ao insert, e a pausa do SaaS só escondia a UI. Quem
 * chamasse a API do Supabase direto agendava sem captcha e com a página
 * "pausada". Agora a criação passa por aqui:
 *
 *   POST /api/booking/create
 *     1. mesma origem + validações de contato/janela (espelho da policy
 *        pública antiga e do formulário);
 *     2. Turnstile verificado na MESMA requisição (token de uso único);
 *     3. pausa do SaaS (`saasAccess().publicPageActive`, espelho de
 *        `saas_access_allowed` no banco) — sem assinatura = pausado;
 *     4. tenant/preço/duração vindos do banco (serviços/produtos ativos do
 *        estabelecimento do slug; o cliente nunca informa preço nem
 *        professional_id);
 *     5. janela de funcionamento/bloqueios (mesma regra que a UI usa para
 *        montar os slots: horário do funcionário substitui o do negócio
 *        quando definido);
 *     6. INSERT via service_role. Sobreposição, rate limit por telefone e
 *        vínculo de cliente (auto_link) continuam nos triggers do banco.
 *
 * Os helpers `assertCaptcha`, `assertSaasPublicPageActive` e
 * `assertScheduleAvailable` são reusados pelo booking com benefício de
 * assinatura, pelo sinal/depósito e pelo checkout de plano, para nenhum
 * caminho público de criação ficar sem captcha/pausa.
 *
 * Nunca importar de rota/componente: usa service_role e o secret do
 * Turnstile. A site key (pública) continua vindo de /api/site-config.
 */

import { normalizeBRNumber } from "./phone";
import { saasAccess } from "./saas-entitlement";
import { verifyTurnstile } from "./turnstile";

export class PublicBookingError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Mensagem neutra da página pausada (a mesma que a UI já mostra). */
export const PUBLIC_PAGE_PAUSED_MESSAGE =
  "Os agendamentos online estão temporariamente indisponíveis. Tente novamente mais tarde ou fale direto com o estabelecimento.";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const MAX_ITEMS = 20;
const MAX_ADVANCE_MS = 120 * 24 * 60 * 60 * 1000;

function env(name: string): string | undefined {
  return typeof process === "undefined" ? undefined : process.env[name];
}

function requireEnv(name: string): string {
  const value = env(name);
  if (!value) throw new PublicBookingError(500, `Configuração ${name} não foi fornecida.`);
  return value;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

// ---------------------------------------------------------------------------
// REST service_role (mesmo padrão de stripe-billing.server.ts)
// ---------------------------------------------------------------------------

async function restRaw(
  table: string,
  params: Record<string, string> = {},
  init: { method?: string; body?: unknown; prefer?: string } = {},
): Promise<{ ok: boolean; status: number; text: string }> {
  const key = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  const url = new URL(`${requireEnv("SUPABASE_URL").replace(/\/$/, "")}/rest/v1/${table}`);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  const headers: Record<string, string> = { apikey: key, "content-type": "application/json" };
  // sb_secret_* são opacos: não devem virar Bearer <redacted>
  if (!key.startsWith("sb_secret_") && !key.startsWith("sb_publishable_")) {
    headers.authorization = `Bearer ${key}`;
  }
  if (init.prefer) headers.prefer = init.prefer;
  const response = await fetch(url, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  return { ok: response.ok, status: response.status, text: await response.text().catch(() => "") };
}

async function restList<T>(table: string, params: Record<string, string> = {}): Promise<T[]> {
  const { ok, status, text } = await restRaw(table, params);
  if (!ok) throw new Error(`Supabase REST ${table} falhou (${status}).`);
  const rows = text ? (JSON.parse(text) as unknown) : [];
  return Array.isArray(rows) ? (rows as T[]) : [];
}

async function restOne<T>(table: string, params: Record<string, string> = {}): Promise<T | null> {
  const rows = await restList<T>(table, { ...params, limit: "1" });
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Guards compartilhados (captcha, pausa do SaaS, janela de funcionamento)
// ---------------------------------------------------------------------------

/**
 * Turnstile na mesma requisição que cria o agendamento/checkout. Em produção
 * é obrigatório e fail-closed (sem secret = indisponível, nunca libera).
 * Em dev segue opcional, como já era na UI e no booking com benefício.
 */
export async function assertCaptcha(request: Request, token: unknown): Promise<void> {
  const required = import.meta.env.PROD || env("NODE_ENV") === "production";
  const value = typeof token === "string" ? token : "";
  if (!value) {
    if (required) {
      throw new PublicBookingError(400, "Conclua a verificação de segurança antes de continuar.");
    }
    return;
  }
  const url = new URL(request.url);
  const configured = env("APP_SITE_URL");
  // APP_SITE_URL velho (domínio anterior) não pode derrubar a
  // verificação: o token precisa ter sido emitido para o host que
  // está servindo a página agora. Configurado igual ao request
  // continua valendo como está.
  const configuredHost = configured ? new URL(configured).hostname : null;
  const expectedHost = configuredHost === url.hostname ? configuredHost : url.hostname;
  const result = await verifyTurnstile(value, env("TURNSTILE_SECRET_KEY"), expectedHost);
  if (!result.ok) {
    if (result.reason === "unconfigured") {
      throw new PublicBookingError(
        503,
        "Verificação de segurança indisponível. Contate o estabelecimento.",
      );
    }
    if (result.reason === "bad_hostname") {
      throw new PublicBookingError(
        400,
        "Verificação de segurança recusada neste domínio. Recarregue a página e tente novamente.",
      );
    }
    throw new PublicBookingError(400, "Verificação de segurança expirada. Tente novamente.");
  }
}

/**
 * Pausa do SaaS no servidor: estabelecimento sem assinatura, com trial
 * vencido, atraso além da carência ou cancelado fora do período pago não
 * recebe agendamento/checkout público — nem pela UI, nem chamando a API.
 * Espelha `saas_access_allowed` (SQL) via `saasAccess` (TS); sem linha de
 * assinatura = pausado nos dois. O trial nasce no cadastro/status do dono,
 * nunca numa rota pública.
 */
export async function assertSaasPublicPageActive(professionalId: string): Promise<void> {
  const sub = await restOne<{
    status: string;
    trial_ends_at: string | null;
    current_period_end: string | null;
    past_due_since: string | null;
    cancel_at: string | null;
  }>("saas_subscriptions", {
    select: "status,trial_ends_at,current_period_end,past_due_since,cancel_at",
    professional_id: `eq.${professionalId}`,
  });
  if (!saasAccess(sub).publicPageActive) {
    throw new PublicBookingError(403, PUBLIC_PAGE_PAUSED_MESSAGE);
  }
}

type AvailabilityRow = { weekday: number; start_time: string; end_time: string };

function timeToMinutes(value: string): number {
  const [h, m] = value.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/** Dia da semana e minutos do dia de um instante no fuso do estabelecimento. */
function localParts(
  instant: Date,
  timeZone: string,
): { weekday: number; minutes: number; dateKey: string } {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Sao_Paulo",
      weekday: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  }
  const parts = Object.fromEntries(
    formatter.formatToParts(instant).map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  return {
    weekday: WEEKDAY_INDEX[parts.weekday] ?? 0,
    minutes: Number(parts.hour) * 60 + Number(parts.minute) + Number(parts.second) / 60,
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

/**
 * Janela de funcionamento + bloqueios, com a mesma regra da UI
 * (computeSlots): se o funcionário tem disponibilidade própria, ela
 * substitui a do negócio; bloqueios do negócio e do funcionário valem
 * sempre. Sem isso, um POST direto agendava fora do horário/bloqueio.
 */
export async function assertScheduleAvailable(params: {
  professionalId: string;
  timezone?: string | null;
  employeeId: string | null;
  startsAt: Date;
  endsAt: Date;
}): Promise<void> {
  const { professionalId, employeeId, startsAt, endsAt } = params;
  const unavailable = () =>
    new PublicBookingError(
      409,
      "Esse horário está fora do funcionamento ou bloqueado. Escolha outro.",
    );

  const [proAvail, empAvail, proBlocks, empBlocks] = await Promise.all([
    restList<AvailabilityRow>("horarios", {
      select: "weekday,start_time,end_time",
      professional_id: `eq.${professionalId}`,
    }),
    employeeId
      ? restList<AvailabilityRow>("disponibilidade_funcionario", {
          select: "weekday,start_time,end_time",
          employee_id: `eq.${employeeId}`,
        })
      : Promise.resolve([] as AvailabilityRow[]),
    restList<{ id: string }>("bloqueios", {
      select: "id",
      professional_id: `eq.${professionalId}`,
      starts_at: `lt.${endsAt.toISOString()}`,
      ends_at: `gt.${startsAt.toISOString()}`,
      limit: "1",
    }),
    employeeId
      ? restList<{ id: string }>("bloqueios_funcionario", {
          select: "id",
          employee_id: `eq.${employeeId}`,
          starts_at: `lt.${endsAt.toISOString()}`,
          ends_at: `gt.${startsAt.toISOString()}`,
          limit: "1",
        })
      : Promise.resolve([] as { id: string }[]),
  ]);

  if (proBlocks.length > 0 || empBlocks.length > 0) throw unavailable();

  const rows = employeeId && empAvail.length > 0 ? empAvail : proAvail;
  const fetchedTz =
    params.timezone === undefined
      ? await restOne<{ timezone: string | null }>("profissionais", {
          select: "timezone",
          id: `eq.${professionalId}`,
        })
          .then((row) => row?.timezone ?? null)
          .catch(() => null)
      : params.timezone;
  const tz = fetchedTz?.trim() || "America/Sao_Paulo";
  const start = localParts(startsAt, tz);
  const end = localParts(endsAt, tz);
  // Término exatamente à meia-noite local conta como 24:00 do dia inicial.
  const endMinutes = end.dateKey !== start.dateKey && end.minutes === 0 ? 24 * 60 : end.minutes;
  if (end.dateKey !== start.dateKey && endMinutes !== 24 * 60) throw unavailable();

  const fits = rows.some(
    (row) =>
      row.weekday === start.weekday &&
      timeToMinutes(row.start_time) <= start.minutes &&
      endMinutes <= timeToMinutes(row.end_time),
  );
  if (!fits) throw unavailable();
}

// ---------------------------------------------------------------------------
// POST /api/booking/create — agendamento avulso
// ---------------------------------------------------------------------------

type ProfessionalRow = {
  id: string;
  slug: string;
  business_name: string;
  timezone: string | null;
};
type CatalogRow = { id: string; name: string; price_cents: number; duration_minutes?: number };

/** Mesma correção de grafia que a página pública já exibia no snapshot. */
function displayName(name: string): string {
  return name.replace(/sombrancelhas?/gi, (match) => {
    const fixed = match.toLowerCase().endsWith("s") ? "sobrancelhas" : "sobrancelha";
    if (match === match.toUpperCase()) return fixed.toUpperCase();
    return match.charAt(0) === match.charAt(0).toUpperCase()
      ? fixed.charAt(0).toUpperCase() + fixed.slice(1)
      : fixed;
  });
}

function sixDigitCode(): string {
  const bytes = crypto.getRandomValues(new Uint32Array(1));
  return String(bytes[0] % 1_000_000).padStart(6, "0");
}

function uuidList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((v): v is string => typeof v === "string" && UUID_RE.test(v)))];
}

/** Traduz erro do INSERT sem repassar detalhe interno do banco. */
function insertError(detail: string): PublicBookingError {
  if (
    detail.includes("no_conflito_agendamentos") ||
    detail.includes("no_overlap_confirmed") ||
    detail.includes("exclusion") ||
    detail.includes("23P01")
  ) {
    return new PublicBookingError(409, "Esse horário acabou de ser reservado. Escolha outro.");
  }
  // Rate limit por telefone (trigger prevent_booking_abuse): mensagens já
  // são pt-BR e seguras para o cliente; devolve a fixa correspondente.
  if (detail.includes("Muitos agendamentos criados por este telefone")) {
    return new PublicBookingError(
      429,
      "Muitos agendamentos criados por este telefone. Tente novamente mais tarde.",
    );
  }
  if (detail.includes("Você já reservou um horário recentemente")) {
    return new PublicBookingError(
      429,
      "Você já reservou um horário recentemente com este profissional. Escolha outro horário.",
    );
  }
  if (detail.includes("Este telefone já possui agendamentos futuros")) {
    return new PublicBookingError(
      429,
      "Este telefone já possui agendamentos futuros com este profissional.",
    );
  }
  if (detail.includes("Plano da Zodyn pausado") || detail.includes("Plano do Agendaí pausado")) {
    return new PublicBookingError(403, PUBLIC_PAGE_PAUSED_MESSAGE);
  }
  return new PublicBookingError(500, "Não foi possível confirmar o agendamento. Tente novamente.");
}

export async function handlePublicBooking(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== "POST") {
    throw new PublicBookingError(405, "Método não permitido.");
  }
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) {
    throw new PublicBookingError(403, "Origem da requisição não permitida.");
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) throw new PublicBookingError(400, "Requisição inválida.");

  const slug = typeof body.slug === "string" ? body.slug.trim() : "";
  const serviceIds = uuidList(body.service_ids);
  const productIds = uuidList(body.product_ids);
  const employeeId =
    typeof body.employee_id === "string" && UUID_RE.test(body.employee_id)
      ? body.employee_id
      : null;
  const startsAt = typeof body.starts_at === "string" ? new Date(body.starts_at) : null;
  const endsAt = typeof body.ends_at === "string" ? new Date(body.ends_at) : null;
  const clientName = typeof body.client_name === "string" ? body.client_name.trim() : "";
  const clientPhone =
    typeof body.client_phone === "string" ? normalizeBRNumber(body.client_phone) : "";
  const clientEmail =
    typeof body.client_email === "string" ? body.client_email.trim().toLowerCase() : "";
  const notes = typeof body.notes === "string" ? body.notes.trim() : "";
  // Idempotência da tentativa (a UI gera uma vez e reaproveita em retries):
  // se a resposta se perder, o retry reconhece a própria linha em vez de
  // duplicar ou colidir com o próprio horário.
  const attemptId =
    typeof body.attempt_id === "string" && UUID_RE.test(body.attempt_id)
      ? body.attempt_id
      : crypto.randomUUID();
  const accessCode =
    typeof body.access_code === "string" && /^\d{6}$/.test(body.access_code)
      ? body.access_code
      : sixDigitCode();

  if (!slug) throw new PublicBookingError(400, "Estabelecimento inválido.");
  if (serviceIds.length === 0 || serviceIds.length > MAX_ITEMS || productIds.length > MAX_ITEMS) {
    throw new PublicBookingError(400, "Selecione pelo menos um serviço.");
  }
  if (
    !startsAt ||
    !endsAt ||
    Number.isNaN(startsAt.getTime()) ||
    Number.isNaN(endsAt.getTime()) ||
    endsAt <= startsAt ||
    endsAt.getTime() - startsAt.getTime() > 24 * 60 * 60 * 1000
  ) {
    throw new PublicBookingError(400, "Horário inválido.");
  }
  if (startsAt.getTime() <= Date.now() || startsAt.getTime() > Date.now() + MAX_ADVANCE_MS) {
    throw new PublicBookingError(400, "Horário inválido.");
  }
  if (clientName.length < 2 || clientName.length > 200) {
    throw new PublicBookingError(400, "Informe seu nome completo (pelo menos 2 letras).");
  }
  if (!/^[0-9]{10,11}$/.test(clientPhone)) {
    throw new PublicBookingError(400, "Informe um WhatsApp válido no formato (XX) XXXXX-XXXX.");
  }
  if (clientEmail && !EMAIL_RE.test(clientEmail)) {
    throw new PublicBookingError(400, "Informe um e-mail válido ou deixe em branco.");
  }
  if (notes.length > 500) {
    throw new PublicBookingError(400, "Observações muito longas (máximo 500 caracteres).");
  }

  // `timezone` existe no banco remoto (a RPC de benefício já lê), mas fora
  // das migrações do repo: se a coluna faltar, segue com o fuso padrão.
  const pro = await restOne<ProfessionalRow>("profissionais", {
    select: "id,slug,business_name,timezone",
    slug: `eq.${slug}`,
  }).catch(() =>
    restOne<ProfessionalRow>("profissionais", {
      select: "id,slug,business_name",
      slug: `eq.${slug}`,
    }).then((row) => (row ? { ...row, timezone: null } : null)),
  );
  if (!pro) throw new PublicBookingError(404, "Estabelecimento não encontrado.");

  // Captcha antes de qualquer escrita (e antes das consultas de catálogo):
  // spam automatizado para aqui, não no insert.
  await assertCaptcha(request, body.captchaToken);
  await assertSaasPublicPageActive(pro.id);

  // Retry de uma tentativa já gravada (resposta perdida): só reconhece a
  // linha se estabelecimento + telefone + código baterem com o pedido.
  const existing = await restOne<{
    id: string;
    professional_id: string;
    client_phone: string;
    access_code: string | null;
  }>("agendamentos", {
    select: "id,professional_id,client_phone,access_code",
    id: `eq.${attemptId}`,
  });
  if (existing) {
    if (
      existing.professional_id === pro.id &&
      normalizeBRNumber(existing.client_phone) === clientPhone &&
      existing.access_code === accessCode
    ) {
      return jsonResponse({ id: existing.id, accessCode });
    }
    throw new PublicBookingError(409, "Não foi possível confirmar o agendamento. Tente novamente.");
  }

  if (employeeId) {
    const employee = await restOne<{ id: string }>("funcionarios", {
      select: "id",
      id: `eq.${employeeId}`,
      professional_id: `eq.${pro.id}`,
      is_active: "eq.true",
    });
    if (!employee) {
      throw new PublicBookingError(400, "Selecione um profissional disponível para este serviço.");
    }
  }

  // Serviços/produtos do banco: tenant, ativo, preço e duração nunca são
  // confiados ao cliente (antes o snapshot de preço vinha do navegador).
  const services = await restList<CatalogRow>("servicos", {
    select: "id,name,price_cents,duration_minutes",
    professional_id: `eq.${pro.id}`,
    is_active: "eq.true",
    id: `in.(${serviceIds.join(",")})`,
  });
  if (services.length !== serviceIds.length) {
    throw new PublicBookingError(400, "Serviço inválido.");
  }
  const orderedServices = serviceIds.map((id) => services.find((s) => s.id === id)!);

  const products =
    productIds.length > 0
      ? await restList<CatalogRow>("produtos", {
          select: "id,name,price_cents",
          professional_id: `eq.${pro.id}`,
          is_active: "eq.true",
          id: `in.(${productIds.join(",")})`,
        })
      : [];
  if (products.length !== productIds.length) {
    throw new PublicBookingError(400, "Produto inválido.");
  }
  const orderedProducts = productIds.map((id) => products.find((p) => p.id === id)!);

  const expectedMinutes = orderedServices.reduce((a, s) => a + (s.duration_minutes ?? 0), 0);
  const actualMinutes = Math.round((endsAt.getTime() - startsAt.getTime()) / 60_000);
  if (expectedMinutes <= 0 || actualMinutes !== expectedMinutes) {
    throw new PublicBookingError(400, "Horário inválido para os serviços selecionados.");
  }

  await assertScheduleAvailable({
    professionalId: pro.id,
    timezone: pro.timezone,
    employeeId,
    startsAt,
    endsAt,
  });

  const totalCents =
    orderedServices.reduce((a, s) => a + s.price_cents, 0) +
    orderedProducts.reduce((a, p) => a + p.price_cents, 0);

  // Cashback: servidor confere saldo; trigger debita e valida de novo.
  let cashbackUsedCents = 0;
  if (body.use_cashback === true) {
    const movements = await restList<{ tipo: string; valor_cents: number }>("cashback_movimentos", {
      select: "tipo,valor_cents",
      professional_id: `eq.${pro.id}`,
      cliente_telefone: `eq.${clientPhone}`,
      limit: "1000",
    }).catch(() => []);
    const balance = movements.reduce(
      (acc, m) => acc + (m.tipo === "credito" ? m.valor_cents : -m.valor_cents),
      0,
    );
    cashbackUsedCents = Math.max(0, Math.min(balance, totalCents));
  }

  const { ok, text } = await restRaw(
    "agendamentos",
    {},
    {
      method: "POST",
      prefer: "return=minimal",
      body: {
        id: attemptId,
        professional_id: pro.id,
        service_id: orderedServices[0].id,
        employee_id: employeeId,
        starts_at: startsAt.toISOString(),
        ends_at: endsAt.toISOString(),
        client_name: clientName,
        client_phone: clientPhone,
        client_email: clientEmail || null,
        notes: notes || null,
        status: "confirmed",
        service_snapshot_name: orderedServices
          .map((s) => displayName(s.name))
          .join(" + ")
          .slice(0, 200),
        service_snapshot_price_cents: totalCents,
        itens_snapshot: [
          ...orderedServices.slice(1).map((s) => ({
            tipo: "servico",
            id: s.id,
            nome: displayName(s.name),
            preco_cents: s.price_cents,
          })),
          ...orderedProducts.map((p) => ({
            tipo: "produto",
            id: p.id,
            nome: displayName(p.name),
            preco_cents: p.price_cents,
          })),
        ],
        access_code: accessCode,
        ...(cashbackUsedCents > 0 ? { cashback_used_cents: cashbackUsedCents } : {}),
      },
    },
  );
  if (!ok) throw insertError(text.slice(0, 1000));

  return jsonResponse({ id: attemptId, accessCode, cashbackUsedCents });
}
