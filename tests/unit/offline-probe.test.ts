import { test } from "node:test";
import assert from "node:assert/strict";
import { probeNetwork, shouldShowOfflineBanner } from "../../src/lib/offline-probe.ts";

test("suspeita sem confirmação nunca exibe o banner (falso positivo)", () => {
  assert.equal(
    shouldShowOfflineBanner({
      suspectedOffline: true,
      probeConfirmedOffline: false,
      lastProbeOk: false,
    }),
    false,
  );
});

test("queda confirmada por sondagem exibe; sondagem ok sempre esconde", () => {
  assert.equal(
    shouldShowOfflineBanner({
      suspectedOffline: true,
      probeConfirmedOffline: true,
      lastProbeOk: false,
    }),
    true,
  );
  // Rede voltou sem evento online: recheck ok esconde mesmo com suspeita.
  assert.equal(
    shouldShowOfflineBanner({
      suspectedOffline: true,
      probeConfirmedOffline: true,
      lastProbeOk: true,
    }),
    false,
  );
});

test("probeNetwork: qualquer resposta HTTP prova rede; rejeição é offline", async () => {
  assert.equal(await probeNetwork(async () => ({ status: 200 })), true);
  assert.equal(await probeNetwork(async () => ({ status: 500 })), true);
  assert.equal(
    await probeNetwork(async () => {
      throw new TypeError("Failed to fetch");
    }),
    false,
  );
});

test("probeNetwork sonda same-origin leve sem cache", async () => {
  let seenUrl = "";
  let seenInit: RequestInit | undefined;
  await probeNetwork(
    async (input, init) => {
      seenUrl = input;
      seenInit = init;
      return {};
    },
    () => 123,
  );
  assert.equal(seenUrl, "/robots.txt?ping=123");
  assert.equal(seenInit?.cache, "no-store");
  assert.equal(seenInit?.method, "GET");
});
