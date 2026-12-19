import { test, expect, type Page, type Route } from "@playwright/test";

const USER_ID = "00000000-0000-4000-8000-000000000001";
const PRO_ID = "00000000-0000-4000-8000-000000000010";
const EMP_ID = "00000000-0000-4000-8000-000000000020";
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

const employees = [
  { id: EMP_ID, name: "Equipe E2E", photo_url: null, is_active: true, commission_percent: 10 },
];

const appointments = [
  {
    id: "appt-1",
    professional_id: PRO_ID,
    starts_at: "2026-12-03T12:00:00.000Z",
    employee_id: EMP_ID,
    service_snapshot_name: "Corte",
    service_snapshot_price_cents: 10000,
    status: "confirmed",
    billing_source: "single",
    covered_amount_cents: 0,
  },
  {
    id: "appt-2",
    professional_id: PRO_ID,
    starts_at: "2026-12-15T12:00:00.000Z",
    employee_id: EMP_ID,
    service_snapshot_name: "Barba",
    service_snapshot_price_cents: 5000,
    status: "confirmed",
    billing_source: "single",
    covered_amount_cents: 0,
  },
];

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: "application/json",
    headers: { "content-range": "0-999/*" },
    body: JSON.stringify(body),
  });
}

async function mockSupabase(page: Page) {
  // Sessão local sintética, sem remoto.
  await page.addInitScript((s) => {
    // supabase-js localStorage key para host 127.0.0.1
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
    if (path.endsWith("/rest/v1/user_security")) {
      await json(route, { role: "admin" });
      return;
    }
    if (path.endsWith("/rest/v1/funcionarios")) {
      await json(route, employees);
      return;
    }
    if (path.endsWith("/rest/v1/agendamentos")) {
      const gte = url.searchParams.get("starts_at") ?? "";
      const lt = url.searchParams.get("starts_at") ?? "";
      const gteValue = /gte\.(.*)/.exec(gte)?.[1] ?? "";
      const ltValue = /lt\.(.*)/.exec(lt)?.[1] ?? "";
      // Nota: PostgREST recebe gte/lt separados; filtramos defensivamente.
      const after = url.searchParams.get("starts_at")?.includes("gte.") ? gteValue : "";
      const before = url.searchParams.get("starts_at")?.includes("lt.") ? ltValue : "";
      // `starts_at` aparece duas vezes; Playwright URL mantém duplicatas.
      const all = url.searchParams.getAll("starts_at");
      const gteParam = all.find((x) => x.startsWith("gte."))?.slice(4) ?? after;
      const ltParam = all.find((x) => x.startsWith("lt."))?.slice(3) ?? before;
      const rows = appointments.filter((a) => {
        const t = new Date(a.starts_at).getTime();
        const lo = gteParam ? new Date(gteParam).getTime() : -Infinity;
        const hi = ltParam ? new Date(ltParam).getTime() : Infinity;
        return t >= lo && t < hi && a.professional_id === PRO_ID;
      });
      await json(route, rows);
      return;
    }

    await json(route, []);
  });
}

test("abre /app/faturamento", async ({ page }) => {
  await mockSupabase(page);
  await page.goto("/app/faturamento");
  // Cold start do Vite na primeira página da suíte pode passar de 5s.
  await expect(page.getByText("Fechamento do período")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("tablist", { name: "Período do faturamento" })).toBeVisible({
    timeout: 20_000,
  });
});

test("filtro Mensal mostra período e entradas", async ({ page }) => {
  await mockSupabase(page);
  await page.goto("/app/faturamento");
  await page.getByRole("tab", { name: "Mensal" }).click();
  await expect(page.getByRole("tab", { name: "Mensal" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Fechamento do período")).toBeVisible();
  // Escopo no card de resultado: um getByText(/R\$/) global resolve para a
  // pill de medalha da topbar mobile (lg:hidden, primeira no DOM), oculta
  // no viewport desktop do teste. Aqui a asserção é sobre o conteúdo do
  // Faturamento: período no rótulo e pill de entradas com valor.
  const resultado = page.getByRole("region", { name: "Resultado líquido do período" });
  await expect(resultado.getByText(/Resultado líquido ·/)).toBeVisible();
  await expect(resultado.getByText(/Entradas R\$/)).toBeVisible();
  await page.screenshot({ path: "test-results/faturamento-mensal.png", fullPage: true });
});

test("Período calendário um dia para outro", async ({ page }) => {
  await mockSupabase(page);
  await page.goto("/app/faturamento");

  await page.getByRole("tab", { name: "Período" }).click();
  await expect(page.getByText("Intervalo personalizado")).toBeVisible();
  await page.getByRole("button", { name: "Limpar" }).click();

  const dayButtons = page.locator("div.grid.grid-cols-7 button:not([disabled])");
  await expect(dayButtons.first()).toBeVisible();

  await dayButtons.first().click();
  await expect(page.getByText("Agora toque na data final do intervalo.")).toBeVisible();

  await dayButtons.nth(1).click();
  await expect(page.getByText("Agora toque na data final do intervalo.")).toHaveCount(0);
  await expect(page.getByText("Fechamento do período")).toBeVisible();
  await expect(page.getByText("Até", { exact: true })).toBeVisible();

  await page.screenshot({
    path: "test-results/faturamento-periodo-dia-para-outro.png",
    fullPage: true,
  });
});
