#!/usr/bin/env node
// Runner dos testes de banco REAIS (PostgreSQL descartável).
//
// Uso:
//   TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres node tests/db/run.mjs
//
// Requer `psql` no PATH (ou defina PSQL=/caminho/psql). O runner RECRIA os
// schemas public/auth/storage do banco alvo: por segurança, só aceita host
// local (localhost/127.0.0.1/::1) a menos que ALLOW_REMOTE_DB=1 seja definido.

import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error("Defina TEST_DATABASE_URL (banco descartável PostgreSQL 17+).");
  process.exit(1);
}
const host = new URL(url).hostname;
if (!["localhost", "127.0.0.1", "::1"].includes(host) && process.env.ALLOW_REMOTE_DB !== "1") {
  console.error(`Recusado: ${host} não é local. Testes de banco apagam os schemas do banco alvo.`);
  process.exit(1);
}

const psql = process.env.PSQL ?? "psql";

function run(args, label) {
  const r = spawnSync(psql, [url, "-v", "ON_ERROR_STOP=1", "-q", ...args], { stdio: "inherit" });
  if (r.error) {
    console.error(`Falha ao executar psql (${label}): ${r.error.message}`);
    process.exit(1);
  }
  if (r.status !== 0) {
    console.error(`FALHOU: ${label}`);
    process.exit(1);
  }
}

const sql = (query) => run(["-c", query], query.slice(0, 60));

console.log("== recriando schemas no banco descartável ==");
sql(
  "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; " +
    "DROP SCHEMA IF EXISTS auth CASCADE; DROP SCHEMA IF EXISTS storage CASCADE;",
);

console.log("== stubs do Supabase (auth/storage/roles) ==");
run(["-f", join("tests", "db", "stubs.sql")], "stubs.sql");

const migrations = readdirSync(join("supabase", "migrations"))
  .filter((f) => f.endsWith(".sql"))
  .filter((f) => !f.startsWith("20261126020000_stripe_billing_bootstrap"))
  .sort();
console.log(`== aplicando ${migrations.length} migrações (bootstrap destrutivo fica de fora) ==`);
for (const m of migrations) {
  run(["-f", join("supabase", "migrations", m)], m);
}

console.log("== fixture ==");
run(["-f", join("tests", "db", "fixture.sql")], "fixture.sql");

console.log("== asserções comportamentais ==");
run(["-f", join("tests", "db", "assertions.sql")], "assertions.sql");

console.log("\nDB TESTS OK");
