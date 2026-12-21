// Verificação SQL da migração 20261221000000 (sobreposição com
// agendamento sem responsável) em PostgreSQL descartável via PGlite
// (devDependency já presente no package.json).
//
// Rodar com:
//   node --test tests/db/slots-overlap.check.mjs
//
// O schema abaixo é o mínimo que a migração toca, espelhando a main.
// Limite conhecido: o PGlite não tem a extensão btree_gist, então a
// exclusion constraint antiga no_conflito_agendamentos
// (COALESCE(employee_id, professional_id)) não é recriada aqui — ela
// continua existindo em produção como rede de segurança, e a regra do
// trigger é um superconjunto dela. O que este teste trava é o
// comportamento novo: trigger + get_employee_busy_slots incluindo os
// agendamentos sem responsável.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const PRO = "10000000-0000-0000-0000-000000000001";
const PRO2 = "10000000-0000-0000-0000-000000000002";
const JOAO = "20000000-0000-0000-0000-000000000001";
const MARIA = "20000000-0000-0000-0000-000000000002";
const DAY = "2099-01-04"; // segunda-feira; longe para a janela da RPC

let db;
let seq = 0;
const nextId = () => `30000000-0000-0000-0000-${String(++seq).padStart(12, "0")}`;

async function insert({ pro = PRO, employee = null, start, end, status = "confirmed" }) {
  const id = nextId();
  await db.query(
    `INSERT INTO public.agendamentos (id, professional_id, employee_id, starts_at, ends_at, status)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, pro, employee, `${DAY} ${start}:00+00`, `${DAY} ${end}:00+00`, status],
  );
  return id;
}

async function expectConflict(promise, label) {
  await assert.rejects(promise, (err) => {
    assert.equal(err.code, "23P01", `${label}: errcode esperado 23P01, veio ${err.code}`);
    assert.match(err.message, /no_conflito_agendamentos/, `${label}: mensagem sem o marcador`);
    return true;
  });
}

before(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;

    CREATE TABLE public.profissionais (
      id uuid PRIMARY KEY, slug text, user_id uuid
    );
    CREATE TABLE public.funcionarios (
      id uuid PRIMARY KEY, professional_id uuid NOT NULL, is_active boolean NOT NULL DEFAULT true
    );
    CREATE TABLE public.agendamentos (
      id uuid PRIMARY KEY,
      professional_id uuid NOT NULL,
      employee_id uuid,
      starts_at timestamptz NOT NULL,
      ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
      status text NOT NULL DEFAULT 'confirmed'
    );
    CREATE TABLE public.bloqueios (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      professional_id uuid NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL
    );
    CREATE TABLE public.bloqueios_funcionario (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      employee_id uuid NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL
    );

    INSERT INTO public.profissionais VALUES
      ('${PRO}', 'barbearia', NULL), ('${PRO2}', 'outra', NULL);
    INSERT INTO public.funcionarios VALUES
      ('${JOAO}', '${PRO}', true), ('${MARIA}', '${PRO}', true);
  `);

  // Antes da migração: sem responsável 09:00-09:40 (40 min) e João
  // 09:15-09:55 sobreposto eram aceitos (em produção a exclusion
  // constraint também aceita, pois as chaves COALESCE diferem).
  await insert({ employee: null, start: "09:00", end: "09:40" });
  await insert({ employee: JOAO, start: "09:15", end: "09:55" });
  await db.exec("DELETE FROM public.agendamentos");

  const migration = readFileSync(
    new URL(
      "../../supabase/migrations/20261221000000_agendamentos_sem_sobreposicao_sem_responsavel.sql",
      import.meta.url,
    ),
    "utf8",
  );
  await db.exec(migration);
  // Idempotência: aplicar de novo não pode falhar.
  await db.exec(migration);
});

after(async () => {
  await db.close();
});

test("sem responsável 09:00-09:40 bloqueia funcionário sobreposto (09:15)", async () => {
  await insert({ employee: null, start: "09:00", end: "09:40" });
  await expectConflict(
    insert({ employee: JOAO, start: "09:15", end: "09:55" }),
    "João sobre sem-responsável",
  );
  await expectConflict(
    insert({ employee: MARIA, start: "08:45", end: "09:25" }),
    "Maria cruzando o início do sem-responsável",
  );
  // Depois que termina, libera (encostar não é cruzar).
  await insert({ employee: JOAO, start: "09:40", end: "10:20" });
});

test("busy do funcionário inclui o agendamento sem responsável", async () => {
  const { rows } = await db.query(
    "SELECT starts_at, ends_at FROM public.get_employee_busy_slots($1, $2, $3) ORDER BY starts_at",
    [MARIA, `${DAY} 00:00:00+00`, `${DAY} 23:59:59+00`],
  );
  const windows = rows.map((r) => [
    new Date(r.starts_at).toISOString().slice(11, 16),
    new Date(r.ends_at).toISOString().slice(11, 16),
  ]);
  // Maria não tem agendamento próprio: a janela 09:00-09:40 só pode
  // vir do sem-responsável. 09:40-10:20 é do João e NÃO entra no busy
  // da Maria (funcionários diferentes atendem em paralelo).
  assert.deepEqual(windows, [["09:00", "09:40"]]);
});

test("funcionários diferentes em paralelo; mesmo funcionário não", async () => {
  await insert({ employee: JOAO, start: "11:00", end: "11:40" });
  await insert({ employee: MARIA, start: "11:15", end: "11:55" }); // paralelo: ok
  await expectConflict(
    insert({ employee: JOAO, start: "11:15", end: "11:55" }),
    "João sobre João",
  );
  await expectConflict(
    insert({ employee: null, start: "11:15", end: "11:55" }),
    "sem-responsável sobre funcionário",
  );
});

test("cancelado não ocupa; outro estabelecimento não interfere", async () => {
  await insert({ employee: JOAO, start: "14:00", end: "14:40", status: "cancelled" });
  await insert({ employee: JOAO, start: "14:15", end: "14:55" }); // ok
  await insert({ pro: PRO2, employee: null, start: "09:15", end: "09:55" }); // outro tenant: ok
});

test("reagendamento (UPDATE) para cima de sem-responsável é rejeitado", async () => {
  const id = await insert({ employee: MARIA, start: "16:00", end: "16:40" });
  await expectConflict(
    db.query(
      "UPDATE public.agendamentos SET starts_at = $2, ends_at = $3 WHERE id = $1",
      [id, `${DAY} 09:15:00+00`, `${DAY} 09:55:00+00`],
    ),
    "UPDATE sobre sem-responsável",
  );
  // Concluir/cancelar continua permitido mesmo com vizinhos ocupados.
  await db.query("UPDATE public.agendamentos SET status = 'completed' WHERE id = $1", [id]);
});
