import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  createRememberMeStorage,
  parseRememberPreference,
  type AuthStorageLike,
} from "../../src/lib/auth-storage.ts";

function fakeStorage(): AuthStorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

describe("parseRememberPreference", () => {
  test("padrão é lembrar; só '0' desliga", () => {
    assert.equal(parseRememberPreference(null), true);
    assert.equal(parseRememberPreference("1"), true);
    assert.equal(parseRememberPreference("0"), false);
  });
});

describe("createRememberMeStorage", () => {
  test("lembrar: grava no persistente e limpa a aba", async () => {
    const persistent = fakeStorage();
    const session = fakeStorage();
    session.map.set("k", "velho");
    const storage = createRememberMeStorage({ persistent, session, remember: () => true })!;
    await storage.setItem("k", "sessao");
    assert.equal(persistent.map.get("k"), "sessao");
    assert.equal(session.map.has("k"), false);
    assert.equal(await storage.getItem("k"), "sessao");
  });

  test("não lembrar: só na aba e apaga cópia persistente antiga", async () => {
    const persistent = fakeStorage();
    const session = fakeStorage();
    persistent.map.set("k", "login-anterior");
    const storage = createRememberMeStorage({ persistent, session, remember: () => false })!;
    await storage.setItem("k", "sessao");
    assert.equal(session.map.get("k"), "sessao");
    assert.equal(persistent.map.has("k"), false);
    assert.equal(await storage.getItem("k"), "sessao");
  });

  test("não lembrar + aba nova (sem sessionStorage): exige login, não ressuscita", async () => {
    const persistent = fakeStorage();
    persistent.map.set("k", "login-anterior");
    const storage = createRememberMeStorage({
      persistent,
      session: fakeStorage(),
      remember: () => false,
    })!;
    assert.equal(await storage.getItem("k"), null);
    assert.equal(persistent.map.has("k"), false);
  });

  test("removeItem limpa os dois; sem storage nenhum retorna undefined", async () => {
    const persistent = fakeStorage();
    const session = fakeStorage();
    persistent.map.set("k", "a");
    session.map.set("k", "b");
    const storage = createRememberMeStorage({ persistent, session, remember: () => true })!;
    await storage.removeItem("k");
    assert.equal(persistent.map.size + session.map.size, 0);
    assert.equal(
      createRememberMeStorage({ persistent: undefined, session: undefined, remember: () => true }),
      undefined,
    );
  });
});
