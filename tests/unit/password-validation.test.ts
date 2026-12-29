import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { isStrongPassword, passwordStrengthHint } from "../../src/lib/password.ts";

describe("validação de senha ao digitar (cadastro/reset)", () => {
  test("requisitos na ordem: tamanho, maiúscula, minúscula, número, especial", () => {
    assert.equal(passwordStrengthHint(""), null);
    assert.match(passwordStrengthHint("abc")!, /pelo menos 8/);
    assert.match(passwordStrengthHint("abcdefgh")!, /maiúscula/);
    assert.match(passwordStrengthHint("ABCDEFGH")!, /minúscula/);
    assert.match(passwordStrengthHint("Abcdefgh")!, /número/);
    assert.match(passwordStrengthHint("Abcdefg1")!, /especial/);
    assert.equal(passwordStrengthHint("Abcdef1!"), null);
  });

  test("isStrongPassword exige as 4 classes e 8+ caracteres", () => {
    assert.equal(isStrongPassword("Abcdef1!"), true);
    assert.equal(isStrongPassword("abcdef1!"), false);
    assert.equal(isStrongPassword("Ab1!"), false);
  });
});
