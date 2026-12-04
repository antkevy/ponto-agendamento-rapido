import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Testes de segurança/assinatura SEM banco real e SEM Stripe real.
 * - `rest()` do Worker usa `fetch` global: mockado por teste.
 * - Nenhuma chamada de rede sai deste processo.
 *
 * Cobertura:
 *   §2 proteção financeira de agendamentos (estático na migração)
 *   §3 binding de estabelecimento no lookup_client_subscriptions (estático)
 *   §4 endurecimento do Customer Portal (comportamental + estático)
 *   §5 intervalFor não mapeia "custom" para "month"
 *   §7 benefícios (travas, grants, snapshot) — estático
 *   §8 webhook (assinatura antes do claim, idempotência) — estático
 */

process.env.SUPABASE_URL ??= "http://127.0.0.1:54321";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "e2e-test-service-role-key";

const migrationsDir = join(process.cwd(), "supabase", "migrations");
const readMigration = (name: string) => readFileSync(join(migrationsDir, `${name}.sql`), "utf8");
const readSrc = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

const FIVE_NEW = [
  "20261201000000_allowance_map_validator",
  "20261202000000_subscription_tables_additive",
  "20261202500000_booking_billing_dependencies",
  "20261203000000_book_subscription_additive",
  "20261204000000_lookup_client_subscriptions",
];

const SUBSCRIPTION_UUID = "11111111-2222-4333-8444-555555555555";
const CLIENT_UUID = "99999999-8888-4777-8666-555555555555";

type PortalBody = { subscription_id: string; code: string; contact: string };

function portalRequest(body: Partial<PortalBody>, ip: string): Request {
  return new Request("http://127.0.0.1:5173/api/stripe/portal", {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": ip },
    body: JSON.stringify(body),
  });
}

/** Mock do fetch global: roteia por tabela REST e devolve JSON. */
function mockRest(tables: Record<string, unknown>) {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const table = url.pathname.split("/rest/v1/")[1] ?? "";
    const payload = tables[table] ?? [];
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

test.describe("§5 intervalFor — periodicidade nunca mapeada em silêncio", () => {
  test("mensal e anual continuam iguais", async () => {
    const { intervalFor } = await import("../src/lib/stripe-billing.server");
    expect(intervalFor("monthly")).toBe("month");
    expect(intervalFor(null)).toBe("month");
    expect(intervalFor(undefined as unknown as string)).toBe("month");
    expect(intervalFor("annually")).toBe("year");
    expect(intervalFor("yearly")).toBe("year");
  });

  test('"custom" e valores desconhecidos retornam null (bloqueio, não "month")', async () => {
    const { intervalFor } = await import("../src/lib/stripe-billing.server");
    expect(intervalFor("custom")).toBeNull();
    expect(intervalFor("quarterly")).toBeNull();
    expect(intervalFor("")).toBeNull();
    expect(intervalFor("custom")).not.toBe("month");
  });
});

test.describe("§4 portal do cliente — validações", () => {
  test("formatos inválidos recebem 400 antes de tocar em qualquer dado", async () => {
    const { handleStripePortalSession, StripeBillingError } =
      await import("../src/lib/stripe-billing.server");
    const cases: PortalBody[] = [
      { subscription_id: "not-a-uuid", code: "123456", contact: "11999998888" },
      { subscription_id: SUBSCRIPTION_UUID, code: "abc", contact: "11999998888" },
      { subscription_id: SUBSCRIPTION_UUID, code: "123456", contact: "12" },
    ];
    for (const body of cases) {
      const error = await handleStripePortalSession(portalRequest(body, "10.1.0.1")).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(StripeBillingError);
      expect((error as InstanceType<typeof StripeBillingError>).status).toBe(400);
    }
  });

  test("assinatura inexistente e código errado devolvem o MESMO erro genérico (403)", async () => {
    const { handleStripePortalSession, StripeBillingError } =
      await import("../src/lib/stripe-billing.server");

    // a) assinatura não existe → customer_subscriptions vazio
    const restoreA = mockRest({ customer_subscriptions: [] });
    const a = await handleStripePortalSession(
      portalRequest(
        { subscription_id: SUBSCRIPTION_UUID, code: "123456", contact: "11999998888" },
        "10.1.1.1",
      ),
    ).then(
      () => null,
      (e: unknown) => e,
    );
    restoreA();
    expect(a).toBeInstanceOf(StripeBillingError);
    expect((a as InstanceType<typeof StripeBillingError>).status).toBe(403);

    // b) assinatura existe, código errado → clientes vazio
    const restoreB = mockRest({
      customer_subscriptions: [
        {
          id: SUBSCRIPTION_UUID,
          professional_id: "33333333-4444-4555-8666-777777777777",
          client_id: CLIENT_UUID,
          plan_id: "44444444-5555-4666-8777-888888888888",
          stripe_customer_account_id: "cus_ABC",
          status: "active",
        },
      ],
      clientes: [],
    });
    const b = await handleStripePortalSession(
      portalRequest(
        { subscription_id: SUBSCRIPTION_UUID, code: "000000", contact: "11999998888" },
        "10.1.1.2",
      ),
    ).then(
      () => null,
      (e: unknown) => e,
    );
    restoreB();
    expect(b).toBeInstanceOf(StripeBillingError);
    expect((b as InstanceType<typeof StripeBillingError>).status).toBe(403);
    // Mesma mensagem nos dois casos: não revela se a assinatura existe.
    expect((b as Error).message).toBe((a as Error).message);
  });

  test("contato diferente do cadastro cai no mesmo erro genérico", async () => {
    const { handleStripePortalSession, StripeBillingError } =
      await import("../src/lib/stripe-billing.server");
    const restore = mockRest({
      customer_subscriptions: [
        {
          id: SUBSCRIPTION_UUID,
          professional_id: "33333333-4444-4555-8666-777777777777",
          client_id: CLIENT_UUID,
          plan_id: "44444444-5555-4666-8777-888888888888",
          stripe_customer_account_id: "cus_ABC",
          status: "active",
        },
      ],
      clientes: [
        {
          id: CLIENT_UUID,
          professional_id: "33333333-4444-4555-8666-777777777777",
          access_code: "123456",
          name: "Cliente",
          phone: "11999998888",
          email: null,
        },
      ],
    });
    const error = await handleStripePortalSession(
      portalRequest(
        { subscription_id: SUBSCRIPTION_UUID, code: "123456", contact: "11888887777" },
        "10.1.2.1",
      ),
    ).then(
      () => null,
      (e: unknown) => e,
    );
    restore();
    expect(error).toBeInstanceOf(StripeBillingError);
    expect((error as InstanceType<typeof StripeBillingError>).status).toBe(403);
    expect((error as Error).message).toContain("Não foi possível verificar seus dados");
  });

  test("credenciais corretas seguem o fluxo normal (param no Connect), sem erro de credencial", async () => {
    const { handleStripePortalSession, StripeBillingError } =
      await import("../src/lib/stripe-billing.server");
    const restore = mockRest({
      customer_subscriptions: [
        {
          id: SUBSCRIPTION_UUID,
          professional_id: "33333333-4444-4555-8666-777777777777",
          client_id: CLIENT_UUID,
          plan_id: "44444444-5555-4666-8777-888888888888",
          stripe_customer_account_id: "cus_ABC",
          status: "active",
        },
      ],
      clientes: [
        {
          id: CLIENT_UUID,
          professional_id: "33333333-4444-4555-8666-777777777777",
          access_code: "123456",
          name: "Cliente",
          // Telefone formatado no cadastro: normalização server-side compara dígitos.
          phone: "(11) 99999-8888",
          email: null,
        },
      ],
      // Sem conta Connect: falha DEPOIS da credencial, com mensagem própria.
      stripe_accounts: [],
    });
    const error = await handleStripePortalSession(
      portalRequest(
        { subscription_id: SUBSCRIPTION_UUID, code: "123456", contact: "5511999998888" },
        "10.1.3.1",
      ),
    ).then(
      () => null,
      (e: unknown) => e,
    );
    restore();
    expect(error).toBeInstanceOf(StripeBillingError);
    expect((error as InstanceType<typeof StripeBillingError>).status).toBe(403);
    // Mensagem de Connect, não a genérica de credencial: credencial foi aceita.
    expect((error as Error).message).toContain("Stripe Connect");
    expect((error as Error).message).not.toContain("Não foi possível verificar seus dados");
  });

  test("rate limit: 11ª tentativa do mesmo IP responde 429", async () => {
    const { handleStripePortalSession, StripeBillingError } =
      await import("../src/lib/stripe-billing.server");
    const restore = mockRest({ customer_subscriptions: [] });
    const body: PortalBody = {
      subscription_id: SUBSCRIPTION_UUID,
      code: "123456",
      contact: "11999998888",
    };
    for (let i = 0; i < 10; i += 1) {
      await handleStripePortalSession(portalRequest(body, "10.2.0.9")).catch(() => undefined);
    }
    const last = await handleStripePortalSession(portalRequest(body, "10.2.0.9")).then(
      () => null,
      (e: unknown) => e,
    );
    restore();
    expect(last).toBeInstanceOf(StripeBillingError);
    expect((last as InstanceType<typeof StripeBillingError>).status).toBe(429);
  });

  test("normalizePortalContact remove formatação e DDI 55", async () => {
    const { normalizePortalContact } = await import("../src/lib/stripe-billing.server");
    expect(normalizePortalContact("+55 (11) 99999-8888")).toBe("11999998888");
    expect(normalizePortalContact("(11) 99999-8888")).toBe("11999998888");
    expect(normalizePortalContact("  USER@Exemplo.COM ")).toBe("user@exemplo.com");
  });
});

test.describe("§2 proteção dos campos financeiros de agendamentos (migração)", () => {
  const sql = readMigration("20261202500000_booking_billing_dependencies");

  test("trigger cobre INSERT e UPDATE", () => {
    expect(sql).toContain("BEFORE INSERT OR UPDATE ON public.agendamentos");
    expect(sql).toContain("TG_OP = 'UPDATE'");
  });

  test("UPDATE sem o marcador confiável não altera billing_source/covered/list_price", () => {
    expect(sql).toMatch(/NEW\.billing_source IS DISTINCT FROM OLD\.billing_source/);
    expect(sql).toMatch(/NEW\.covered_amount_cents[\s\S]{0,80}OLD\.covered_amount_cents/);
    expect(sql).toMatch(
      /NEW\.service_list_price_cents IS DISTINCT FROM OLD\.service_list_price_cents/,
    );
    expect(sql).toContain("agendai.subscription_booking");
  });

  test("customer_subscription_id: só valor→NULL (FK SET NULL) fora do caminho confiável", () => {
    expect(sql).toMatch(
      /OLD\.customer_subscription_id IS NOT NULL\s+AND NEW\.customer_subscription_id IS NULL/,
    );
  });
});

test.describe("§3 lookup_client_subscriptions — estabelecimento obrigatório (migração)", () => {
  const sql = readMigration("20261204000000_lookup_client_subscriptions");

  test("assinatura legada de 2 argumentos é removida (sem ambiguidade PGRST203/42725)", () => {
    expect(sql).toContain(
      "DROP FUNCTION IF EXISTS public.lookup_client_subscriptions(TEXT, TEXT);",
    );
    // Nenhuma versão paralela: uma única função, sem CREATE OR REPLACE.
    expect(sql.match(/CREATE OR REPLACE FUNCTION/g) ?? []).toEqual([]);
    expect(sql.match(/CREATE FUNCTION public\.lookup_client_subscriptions/g)?.length).toBe(1);
    // Chamada antiga de 2 chaves resolve na única função e cai no guard de NULL.
    expect(sql).toContain("_professional_id UUID DEFAULT NULL");
    expect(sql).toContain("IF _professional_id IS NULL THEN");
    // Sem grants/revoke sobre a assinatura legada (não existe mais).
    expect(sql).not.toMatch(/lookup_client_subscriptions\(TEXT, TEXT\)\s+TO/);
    expect(sql).not.toMatch(/ON FUNCTION public\.lookup_client_subscriptions\(TEXT, TEXT\)\s+FROM/);
  });

  test("versão nova exige estabelecimento e não varre o banco", () => {
    expect(sql).toContain("_professional_id UUID DEFAULT NULL");
    expect(sql).toContain("IF _professional_id IS NULL THEN");
    expect(sql).toContain("c.professional_id = _professional_id");
    expect(sql).toContain("cs.professional_id = c.professional_id");
    expect(sql).toContain("pl.professional_id = cs.professional_id");
    expect(sql).toContain("FROM public.profissionais p");
  });

  test("EXECUTE revogado de PUBLIC e concedido só a anon/authenticated", () => {
    const revokes = sql.match(/REVOKE ALL ON FUNCTION[\s\S]{0,120}FROM[^;]+;/g) ?? [];
    expect(revokes.length).toBeGreaterThanOrEqual(1);
    for (const revoke of revokes) {
      expect(revoke).toContain("PUBLIC");
      expect(revoke).not.toMatch(/service_role/);
    }
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.lookup_client_subscriptions\(TEXT, TEXT, UUID\)\s+TO anon, authenticated;/,
    );
    // Nenhuma permissão residual sobre a assinatura legada removida.
    expect(sql).not.toMatch(
      /GRANT EXECUTE ON FUNCTION public\.lookup_client_subscriptions\(TEXT, TEXT\)/,
    );
  });
});

test.describe("§7 benefícios (migração book_subscription_additive)", () => {
  const sql = readMigration("20261203000000_book_subscription_additive");

  test("travas advisory de assinatura + agenda antes do consumo", () => {
    const book = sql.slice(sql.indexOf("CREATE FUNCTION public.book_with_subscription"));
    expect(book).toContain("pg_advisory_xact_lock");
    expect(book.match(/pg_advisory_xact_lock/g)?.length).toBeGreaterThanOrEqual(2);
    // Leitura do saldo acontece DEPOIS das travas.
    expect(book.indexOf("pg_advisory_xact_lock")).toBeLessThan(
      book.indexOf("FROM public.subscription_usage su"),
    );
    // Titularidade validada ANTES das travas (não segurar lock de terceiros)…
    expect(book.indexOf("cs.client_id = v_client.id")).toBeLessThan(
      book.indexOf("pg_advisory_xact_lock"),
    );
    // …e rate limit antes das travas (não segurar lock durante DELETE de expirados).
    expect(book.indexOf("check_contact_rate_limit")).toBeLessThan(
      book.indexOf("pg_advisory_xact_lock"),
    );
  });

  test("RPCs expostas somente a service_role (não a anon/authenticated)", () => {
    expect(sql).toContain(
      "GRANT EXECUTE ON FUNCTION public.get_subscription_benefits(UUID, TEXT, TEXT) TO service_role;",
    );
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.book_with_subscription(");
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.book_with_subscription\([\s\S]{0,200}FROM PUBLIC, anon, authenticated;/,
    );
  });

  test("consumo usa snapshot do período e periódico de INSERT é idempotente", () => {
    expect(sql).toContain("ON CONFLICT (subscription_id, period_start) DO NOTHING");
    expect(sql).toContain("contracted_allowances");
  });
});

test.describe("§8 webhooks — assinatura e idempotência (código)", () => {
  const code = readSrc(join("src", "lib", "stripe-billing.server.ts"));

  test("assinatura verificada ANTES de claimEvent/processamento", () => {
    expect(code).toContain("stripe-signature");
    expect(code.indexOf("constructEventAsync")).toBeGreaterThan(-1);
    expect(code.indexOf("parseEventNotificationAsync")).toBeGreaterThan(-1);
    expect(code.indexOf("constructEventAsync")).toBeLessThan(code.indexOf("await claimEvent("));
    expect(code.indexOf("parseEventNotificationAsync")).toBeLessThan(
      code.indexOf("await claimEvent("),
    );
  });

  test("idempotência via INSERT atômico (ignore-duplicates) e eventos duplicados ignorados", () => {
    expect(code).toContain("resolution=ignore-duplicates");
    expect(code).toContain('claimed === "duplicate"');
    expect(code).toContain('claimed === "busy"');
  });

  test("falha de processamento responde 500 para o Stripe repetir e grava 'failed'", () => {
    expect(code).toContain('finishEvent(eventId, "failed"');
    expect(code).toContain("webhook_processing_failed");
  });
});

test.describe("§7/§8 correções da auditoria (código)", () => {
  const code = readSrc(join("src", "lib", "stripe-billing.server.ts"));

  test("checkout bloqueia plano sem snapshot de benefícios (venda sem direito)", () => {
    expect(code).toContain("Este plano ainda não tem serviços configurados para assinatura.");
    const block = code.indexOf("Este plano ainda não tem serviços configurados");
    const session = code.indexOf("stripe.checkout.sessions.create");
    expect(block).toBeGreaterThan(-1);
    expect(block).toBeLessThan(session);
  });

  test("publicação valida periodicidade ANTES de criar Product/Price", () => {
    expect(code.indexOf("unsupportedPeriodicityError(unrepresentable")).toBeLessThan(
      code.indexOf("stripe.products.create"),
    );
  });

  test("webhook: CAS exato no claim, busy→500 e v2 em endpoint errado→400", () => {
    expect(code).toContain("status: `eq.${existing.status}`");
    expect(code).toContain('claimed === "busy"');
    expect(code).toContain('{ error: "webhook_busy" }, 500');
    expect(code).toContain("Evento v2 em endpoint incorreto.");
    // payment_failed não grava mais estado hardcoded (regressão fora de ordem).
    expect(code).not.toContain('status: "past_due",\n        usage_allowed: false');
  });

  test("logs e erros REST não vazam detalhe/PII", () => {
    expect(code).not.toContain("detail.slice(0, 300)");
    expect(code).toContain('console.error("[stripe webhook]", scope, type, message.slice(0, 200))');
    expect(code).not.toContain(
      'console.warn("[stripe] syncPeriod sem snapshot de benefícios para", row.id)',
    );
  });

  test("conecta e publica com idempotência (sem objetos órfãos na Stripe)", () => {
    expect(code).toContain("idempotencyKey: `agendai-connect-${pro.id}`");
    expect(code).toContain(
      "idempotencyKey: `agendai-price-${plan.id}-${plan.price_cents}-${interval}`",
    );
  });
});

test.describe("§11 estornos e disputas (código)", () => {
  const code = readSrc(join("src", "lib", "stripe-billing.server.ts"));

  test("eventos de estorno/disputa estão na allowlist do endpoint conectado", () => {
    for (const type of [
      "refund.created",
      "refund.updated",
      "charge.refunded",
      "charge.dispute.created",
      "charge.dispute.updated",
      "charge.dispute.closed",
    ]) {
      expect(code).toContain(`"${type}"`);
    }
  });

  test("estorno é idempotente pelo id do Stripe e só conclui com estado confirmado", () => {
    expect(code).toContain("stripe_refund_id: refund.id");
    expect(code).toContain("resolution=ignore-duplicates");
    expect(code).toContain("{ stripe_refund_id: `eq.${refund.id}` }");
    // status vem do mapa do Stripe, não de "requested"
    expect(code).toContain('const status = REFUND_STATUS[refund.status ?? ""] ?? "pending";');
  });

  test("estorno integral atualiza o pagamento; parcial não reescreve histórico", () => {
    expect(code).toContain("if (charge.refunded) {");
    expect(code).toContain('body: { status: "refunded" }');
  });

  test("nunca apaga utilizações/histórico ao tratar estorno ou disputa", () => {
    const refundBlock = code.slice(
      code.indexOf("async function recordRefund"),
      code.indexOf("async function recordDispute"),
    );
    const disputeBlock = code.slice(
      code.indexOf("async function recordDispute"),
      code.indexOf("async function claimEvent"),
    );
    for (const block of [refundBlock, disputeBlock]) {
      expect(block).not.toMatch(/subscription_usage/);
      expect(block).not.toMatch(/method:\s*"DELETE"/);
      expect(block).not.toMatch(/DELETE FROM/i);
    }
  });

  test("disputa aberta sinaliza revisão e segura novas utilizações", () => {
    expect(code).toContain("billing_review_required: true");
    expect(code).toContain("usage_allowed: false");
  });
});

test.describe("§10 troca de plano controlada (código)", () => {
  const code = readSrc(join("src", "lib", "stripe-billing.server.ts"));

  test("portal não permite mais trocar o preço", () => {
    expect(code).toContain("subscription_update: { enabled: false }");
    expect(code).not.toContain('default_allowed_updates: ["price"]');
  });

  test("Stripe é atualizado ANTES do banco local, sem cobrança imediata", () => {
    const fn = code.slice(code.indexOf("export async function handleStripePlanChange"));
    const stripeIdx = fn.indexOf("stripe.subscriptions.update(");
    const localIdx = fn.indexOf('updateRow("customer_subscriptions"');
    expect(stripeIdx).toBeGreaterThan(-1);
    expect(localIdx).toBeGreaterThan(stripeIdx);
    expect(fn).toContain('proration_behavior: "none"');
    expect(fn).toContain("pending_plan_id");
  });

  test("troca pendente só aplica no novo ciclo e com o preço vivo conferido", () => {
    const sync = code.slice(code.indexOf("async function syncPeriod"));
    const checkIdx = sync.indexOf("target?.stripe_price_id === livePrice");
    const insertIdx = sync.indexOf('"subscription_periods"');
    expect(checkIdx).toBeGreaterThan(-1);
    expect(checkIdx).toBeLessThan(insertIdx);
    expect(sync).toContain("pending_plan_effective_at");
  });
});

test.describe("§6 migrações novas — sem operações destrutivas", () => {
  /** Remove comentários de linha para não confundir "sem DROP" em texto. */
  const stripComments = (sql: string) => sql.replace(/--[^\n]*/g, "");

  test("nenhuma das cinco tem DROP TABLE/DATABASE, TRUNCATE ou DELETE FROM", () => {
    for (const name of FIVE_NEW) {
      const sql = stripComments(readMigration(name));
      expect(sql, name).not.toMatch(/\bDROP\s+(TABLE|DATABASE|SCHEMA|INDEX)\b/i);
      expect(sql, name).not.toMatch(/\bTRUNCATE\b/i);
      expect(sql, name).not.toMatch(/\bDELETE\s+FROM\b/i);
    }
  });

  test("nenhuma CREATE OR REPLACE; DROP FUNCTION restrito ao lookup legado", () => {
    for (const name of FIVE_NEW) {
      const sql = stripComments(readMigration(name));
      expect(sql, name).not.toMatch(/CREATE OR REPLACE FUNCTION/);
      const drops = sql.match(/\bDROP\s+FUNCTION\b/gi) ?? [];
      if (name === "20261204000000_lookup_client_subscriptions") {
        // Único DROP permitido: a assinatura legada (2 args) desta mesma RPC.
        expect(drops.length).toBe(1);
        expect(sql).toContain(
          "DROP FUNCTION IF EXISTS public.lookup_client_subscriptions(TEXT, TEXT);",
        );
      } else {
        expect(drops.length, name).toBe(0);
      }
    }
  });

  test("cada migração abre e fecha uma transação única", () => {
    for (const name of FIVE_NEW) {
      const sql = readMigration(name);
      expect(sql.match(/^\s*BEGIN;\s*$/gm)?.length, name).toBe(1);
      expect(sql.match(/^\s*COMMIT;\s*$/gm)?.length, name).toBe(1);
    }
  });
});
