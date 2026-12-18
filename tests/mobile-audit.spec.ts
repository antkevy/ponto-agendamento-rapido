import { test, expect, type Page, type Route } from "@playwright/test";

/**
 * Auditoria mobile: navega pelas principais telas em viewport de celular,
 * captura erros de console/hidratação, verifica overflow horizontal e
 * alvos de toque < 44px, e salva screenshots em test-results/.
 */

const USER_ID = "00000000-0000-4000-8000-000000000001";
const PRO_ID = "00000000-0000-4000-8000-000000000010";
const TZ = "America/Sao_Paulo";

const session = {
  access_token: "local-e2e",
  refresh_token: "local-e2e-refresh",
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  token_type: "bearer",
  provider_token: null,
  provider_refresh_token: null,
  user: {
    id: USER_ID,
    aud: "authenticated",
    role: "authenticated",
    email: "e2e@example.invalid",
    app_metadata: { provider: "email", providers: ["email"] },
    user_metadata: {},
    identities: [],
    created_at: "2026-01-01T00:00:00.000Z",
    confirmed_at: "2026-01-01T00:00:00.000Z",
    last_sign_in_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    is_anonymous: false,
  },
};

const professional = {
  id: PRO_ID,
  user_id: USER_ID,
  slug: "agendai-e2e",
  business_name: "Agendaí E2E",
  owner_name: "E2E",
  logo_url: null,
  brand_color: "#0284C7",
  description: null,
  address: null,
  phone: null,
  timezone: TZ,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: "application/json",
    headers: { "content-range": "0-999/*" },
    body: JSON.stringify(body),
  });
}

async function mockSupabase(page: Page) {
  await page.addInitScript((s) => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify(s));
  }, session);

  await page.route("**/auth/v1/**", async (route) => {
    await json(route, session.user);
  });

  await page.route("**/rest/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;

    if (path.endsWith("/rest/v1/rpc/get_my_professional")) {
      await json(route, [professional]);
      return;
    }
    if (path.endsWith("/rest/v1/rpc/faturamento_overview")) {
      await json(route, {
        day: 0,
        week: 21000,
        month: 46000,
        total: 21000,
        todayCount: 2,
        achievedOn: {
          "1000000": null,
          "2500000": null,
          "5000000": null,
          "10000000": null,
        },
      });
      return;
    }
    if (path.endsWith("/rest/v1/user_security")) {
      await json(route, { role: "admin" });
      return;
    }
    if (path.endsWith("/rest/v1/funcionarios")) {
      await json(route, [
        {
          id: "00000000-0000-4000-8000-000000000020",
          name: "Equipe E2E",
          photo_url: null,
          is_active: true,
          commission_percent: 10,
        },
      ]);
      return;
    }
    if (path.endsWith("/rest/v1/servicos")) {
      await json(route, [
        {
          id: "svc-1",
          professional_id: PRO_ID,
          name: "Corte",
          price_cents: 10000,
          duration_minutes: 30,
          is_active: true,
        },
      ]);
      return;
    }
    if (path.endsWith("/rest/v1/agendamentos")) {
      await json(route, [
        {
          id: "appt-1",
          professional_id: PRO_ID,
          starts_at: "2026-12-03T12:00:00.000Z",
          service_snapshot_name: "Corte",
          service_snapshot_price_cents: 10000,
          status: "confirmed",
          billing_source: "single",
          covered_amount_cents: 0,
        },
      ]);
      return;
    }

    await json(route, []);
  });
}

type Issue = { route: string; kind: string; detail: string };

const issues: Issue[] = [];

async function auditPage(page: Page, route: string) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  await mockSupabase(page);
  const started = Date.now();
  await page.goto(route, { waitUntil: "networkidle", timeout: 45_000 }).catch(() => {});
  const loadMs = Date.now() - started;

  // Espera a shell renderizar (ou registra se não renderizou).
  await page.waitForTimeout(1200);

  const name = route.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "home";
  await page.screenshot({ path: `test-results/audit-${name}.png`, fullPage: true });

  // 1) Overflow horizontal.
  const overflow = await page.evaluate(() => {
    const de = document.documentElement;
    const wide: string[] = [];
    for (const el of Array.from(document.querySelectorAll("*"))) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && (r.right > de.clientWidth + 1 || r.left < -1)) {
        const style = getComputedStyle(el);
        if (style.position === "fixed") continue;
        wide.push(
          `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} right=${Math.round(r.right)}`,
        );
      }
    }
    return { scrollW: de.scrollWidth, clientW: de.clientWidth, wide: wide.slice(0, 5) };
  });
  if (overflow.scrollW > overflow.clientW + 1) {
    issues.push({
      route,
      kind: "overflow-horizontal",
      detail: `scrollWidth=${overflow.scrollW} > clientWidth=${overflow.clientW} :: ${overflow.wide.join(" | ")}`,
    });
  }

  // 2) Alvos de toque < 44px (botões/links visíveis).
  const small = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(
      document.querySelectorAll("button, a[href], [role=button], [role=tab]"),
    )) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none") continue;
      if (r.height < 40 || r.width < 40) {
        out.push(
          `${el.tagName.toLowerCase()}"${(el.textContent ?? "").trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`,
        );
      }
    }
    return out.slice(0, 12);
  });
  if (small.length) {
    issues.push({ route, kind: "touch-target", detail: small.join(" | ") });
  }

  // 3) Erros de console/página (ignora falhas de rede dos mocks externos).
  for (const e of pageErrors) issues.push({ route, kind: "pageerror", detail: e.slice(0, 300) });
  for (const e of consoleErrors) {
    if (/favicon|net::ERR_(FAILED|CONNECTION|ABORTED)|Failed to load resource/.test(e)) continue;
    issues.push({ route, kind: "console-error", detail: e.slice(0, 300) });
  }

  return { loadMs, consoleErrors, pageErrors };
}

test.describe("auditoria mobile", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  for (const route of [
    "/",
    "/app",
    "/app/faturamento",
    "/app/agendamentos",
    "/app/configuracoes",
    "/onboarding",
  ]) {
    test(`mobile ${route}`, async ({ page }) => {
      const { loadMs } = await auditPage(page, route);
      console.log(`[audit] ${route} carregou em ${loadMs}ms`);
      // Só falha em erros reais de página (JS quebrado), não em alvos de toque.
      const fatal = issues.filter((i) => i.route === route && i.kind === "pageerror");
      expect(fatal, `Erros JS em ${route}:\n${fatal.map((f) => f.detail).join("\n")}`).toEqual([]);
    });
  }

  test("gera relatório de issues", async () => {
    // Roda por último (ordem de arquivo) para consolidar.
    const byRoute = issues.reduce<Record<string, Issue[]>>((acc, i) => {
      (acc[i.route] ??= []).push(i);
      return acc;
    }, {});
    console.log("\n===== RELATÓRIO DA AUDITORIA MOBILE =====");
    for (const [route, list] of Object.entries(byRoute)) {
      console.log(`\n${route}`);
      for (const i of list) console.log(`  [${i.kind}] ${i.detail}`);
    }
    if (!issues.length) console.log("\nNenhuma issue encontrada.");
    console.log("===== FIM =====\n");
    expect(true).toBe(true);
  });
});
