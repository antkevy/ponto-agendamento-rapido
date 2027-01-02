import { test } from "node:test";
import assert from "node:assert/strict";
import { friendlyPublicError } from "../../src/lib/public-error.ts";

const FALLBACK = "Não foi possível concluir agora. Confira os dados e tente de novo.";

test("mensagem humana em pt-BR passa como está", () => {
  assert.equal(
    friendlyPublicError(new Error("Esse horário não está mais disponível.")),
    "Esse horário não está mais disponível.",
  );
  assert.equal(
    friendlyPublicError(new Error("Informe um WhatsApp válido no formato (XX) XXXXX-XXXX.")),
    "Informe um WhatsApp válido no formato (XX) XXXXX-XXXX.",
  );
});

test("texto técnico nunca vaza para o cliente", () => {
  for (const raw of [
    "Supabase REST agendamentos falhou (500).",
    "permission denied for function tenant_id_from_row",
    "store_config_unavailable",
    'duplicate key value violates unique constraint "clientes_pkey"',
    "Failed to fetch",
    '{"code":"23505","message":"..."}',
    "",
  ]) {
    assert.equal(friendlyPublicError(new Error(raw)), FALLBACK, raw);
  }
  assert.equal(friendlyPublicError(null), FALLBACK);
  assert.equal(friendlyPublicError(undefined, "Tente de novo."), "Tente de novo.");
});

test("causas conhecidas viram orientação acionável", () => {
  assert.match(friendlyPublicError(new Error("no_overlap_confirmed")), /acabou de ser reservado/);
  assert.match(friendlyPublicError(new Error("Turnstile token expired")), /verificação/);
  assert.match(friendlyPublicError(new Error("Produto esgotado no estoque")), /estoque/);
});
