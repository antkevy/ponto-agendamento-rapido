import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, test } from "node:test";
import { formatLongDate, formatTime, zonedMonthBounds } from "../../src/lib/booking.ts";
import { couponPreviewFingerprint } from "../../src/lib/discounts.ts";
import {
  buildSaasPriceCreateParams,
  isUsableSaasPrice,
  saasPriceCentsForPeriod,
} from "../../src/lib/saas-checkout-params.ts";
import { SAAS_PLANS } from "../../src/lib/saas-entitlement.ts";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("preço anual SaaS (latente R$ 0)", () => {
  test("planos não oferecem anual: null, nunca 0", () => {
    for (const plan of SAAS_PLANS) assert.equal(plan.annualPriceCents, null);
  });
  test("checkout anual sem preço lança (fail-closed)", () => {
    assert.throws(
      () => saasPriceCentsForPeriod({ monthlyPriceCents: 2790, annualPriceCents: null }, "annual"),
      /não definido/,
    );
    assert.throws(
      () => saasPriceCentsForPeriod({ monthlyPriceCents: 2790, annualPriceCents: 0 }, "annual"),
      /não definido/,
    );
    assert.equal(
      saasPriceCentsForPeriod({ monthlyPriceCents: 2790, annualPriceCents: 27900 }, "annual"),
      27900,
    );
  });
  test("Price mensal de R$ 0 não é criado nem reusado", () => {
    assert.throws(
      () =>
        buildSaasPriceCreateParams({
          plan: { slug: "essencial", monthly_price_cents: 0 },
          productId: "prod_x",
          transferLookupKey: false,
        }),
      /não definido/,
    );
    assert.equal(
      isUsableSaasPrice(
        {
          active: true,
          unit_amount: 0,
          currency: "brl",
          recurring: { interval: "month" },
        } as never,
        { slug: "essencial", monthly_price_cents: 0 },
      ),
      false,
    );
  });
});

describe("cupom obsoleto no checkout", () => {
  const base = {
    items: [{ productId: "p1", quantity: 2 }],
    clientPhone: "88999998888",
    clientEmail: "a@b.com",
  };
  test("mesmo contexto = mesma impressão (ordem/formato não importam)", () => {
    assert.equal(
      couponPreviewFingerprint(base),
      couponPreviewFingerprint({
        items: [
          { productId: "p2", quantity: 0 },
          { productId: "p1", quantity: 2 },
        ],
        clientPhone: "(88) 99999-8888",
        clientEmail: " A@B.COM ",
      }),
    );
  });
  test("mudar quantidade, telefone ou e-mail invalida a prévia", () => {
    const fp = couponPreviewFingerprint(base);
    assert.notEqual(
      couponPreviewFingerprint({ ...base, items: [{ productId: "p1", quantity: 1 }] }),
      fp,
    );
    assert.notEqual(couponPreviewFingerprint({ ...base, clientPhone: "88777776666" }), fp);
    assert.notEqual(couponPreviewFingerprint({ ...base, clientEmail: "" }), fp);
  });
});

describe("timezone do estabelecimento", () => {
  test("hora/data formatadas no fuso da loja, não no do aparelho", () => {
    // 2026-12-28T01:30Z = 27/12 22:30 em Fortaleza (UTC-3).
    const when = new Date("2026-12-28T01:30:00Z");
    assert.equal(formatTime(when, "America/Fortaleza"), "22:30");
    assert.match(formatLongDate(when, "America/Fortaleza"), /27 de dezembro/);
    assert.equal(formatTime(when, "UTC"), "01:30");
  });
  test("mês civil BR não vira 3h antes (admin no Worker UTC)", () => {
    const bounds = zonedMonthBounds(2027, 1, "America/Sao_Paulo");
    assert.equal(bounds.start.toISOString(), "2027-01-01T03:00:00.000Z");
  });
  test("WhatsApp e modal recebem o fuso (sem toLocale* do aparelho)", () => {
    const whatsapp = read("src/components/appointments/whatsapp.ts");
    assert.match(whatsapp, /formatLongDate\(startsAt, timeZone\)/);
    assert.doesNotMatch(whatsapp, /toLocale(Date|Time)String/);
    const modal = read("src/components/appointments/appt-detail-modal.tsx");
    assert.match(modal, /formatLongDate\(start, timeZone\)/);
    assert.match(modal, /formatTime\(start, timeZone\)/);
  });
});

describe("legado tmp/new removido", () => {
  test("styles.css.tmp/.new não existem e estão no .gitignore", () => {
    assert.equal(existsSync(new URL("../../src/styles.css.tmp", import.meta.url)), false);
    assert.equal(existsSync(new URL("../../src/styles.css.new", import.meta.url)), false);
    assert.match(read(".gitignore"), /^\*\.tmp$/m);
  });
});

describe("CI: permissions, unit e audit", () => {
  test("workflow declara menor privilégio e roda unit + audit", () => {
    const ci = read(".github/workflows/ci.yml");
    assert.match(ci, /^permissions:\n {2}contents: read$/m);
    assert.match(ci, /npm run test:unit/);
    assert.match(ci, /npm audit --omit=dev --audit-level=high/);
  });
});

describe("lockfiles sincronizados (dependências diretas)", () => {
  test("bun.lock e package-lock.json resolvem as mesmas versões diretas", () => {
    const pkg = JSON.parse(read("package.json"));
    const direct = { ...pkg.dependencies, ...pkg.devDependencies };
    const bun = JSON.parse(read("bun.lock").replace(/,(\s*[}\]])/g, "$1"));
    const npm = JSON.parse(read("package-lock.json"));
    const bunRanges = { ...bun.workspaces[""].dependencies, ...bun.workspaces[""].devDependencies };
    const npmRanges = { ...npm.packages[""].dependencies, ...npm.packages[""].devDependencies };
    for (const [name, range] of Object.entries(direct)) {
      assert.equal(bunRanges[name], range, `range bun ${name}`);
      assert.equal(npmRanges[name], range, `range npm ${name}`);
      const bunVersion = bun.packages[name]?.[0]?.slice(name.length + 1);
      const npmVersion = npm.packages[`node_modules/${name}`]?.version;
      assert.equal(bunVersion, npmVersion, `versão ${name}: bun=${bunVersion} npm=${npmVersion}`);
    }
  });
});

describe("drift schema x types.ts", () => {
  // Nomes em inglês anteriores ao rename p/ português (migrações antigas).
  const renamedLegacy = new Set([
    "professionals",
    "services",
    "availability",
    "blocks",
    "appointments",
    "employees",
    "employee_services",
    "employee_availability",
    "employee_blocks",
  ]);
  test("toda tabela/coluna das migrações existe no types.ts", () => {
    const dir = new URL("../../supabase/migrations/", import.meta.url);
    const tables = new Map<string, Set<string>>();
    for (const file of readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort()) {
      const sql = readFileSync(new URL(file, dir), "utf8").replace(/--.*/g, "");
      for (const m of sql.matchAll(
        /create table (?:if not exists )?public\.(\w+)\s*\(([\s\S]*?)\n\);/gi,
      )) {
        const cols = tables.get(m[1]) ?? new Set<string>();
        for (const line of m[2].split("\n")) {
          const cm = line
            .trim()
            .match(
              /^"?(\w+)"?\s+(uuid|text|int|integer|bigint|smallint|boolean|bool|timestamptz|timestamp|date|numeric|jsonb|json|real|double|character|varchar|time\b|interval|bytea|inet|serial|bigserial)/i,
            );
          if (cm) cols.add(cm[1]);
        }
        tables.set(m[1], cols);
      }
      for (const m of sql.matchAll(
        /alter table (?:if exists )?(?:only )?public\.(\w+)([\s\S]*?);/gi,
      )) {
        const rename = m[2].match(/rename to (\w+)/i);
        if (rename && tables.has(m[1])) {
          tables.set(rename[1], tables.get(m[1])!);
          tables.delete(m[1]);
          continue;
        }
        const cols = tables.get(m[1]) ?? new Set<string>();
        for (const am of m[2].matchAll(/add column (?:if not exists )?"?(\w+)"?/gi))
          cols.add(am[1]);
        for (const dm of m[2].matchAll(/drop column (?:if exists )?"?(\w+)"?/gi))
          cols.delete(dm[1]);
        tables.set(m[1], cols);
      }
    }
    const types = read("src/integrations/supabase/types.ts");
    const typeTables = new Map<string, Set<string>>();
    for (const m of types.matchAll(/^ {6}(\w+): \{\n {8}Row: \{([\s\S]*?)\n {8}\}/gm)) {
      typeTables.set(m[1], new Set([...m[2].matchAll(/^ {10}(\w+):/gm)].map((x) => x[1])));
    }
    for (const [table, cols] of tables) {
      if (renamedLegacy.has(table)) continue;
      assert.ok(typeTables.has(table), `tabela ${table} fora do types.ts`);
      for (const col of cols) {
        assert.ok(typeTables.get(table)!.has(col), `coluna ${table}.${col} fora do types.ts`);
      }
    }
  });
  test("realtime: migração publica as tabelas que o painel assina", () => {
    const migration = read("supabase/migrations/20261228010000_audit_bugs_medios.sql");
    for (const table of ["agendamentos", "pedidos", "payment_transactions"]) {
      assert.ok(migration.includes(`'${table}'`), table);
    }
    assert.match(migration, /ALTER PUBLICATION supabase_realtime ADD TABLE/);
    assert.match(migration, /REPLICA IDENTITY FULL/);
    assert.match(migration, /NULLS NOT DISTINCT/);
  });
});
