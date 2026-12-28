import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  buildPanelNotifications,
  freshNotifications,
  unseenNotificationCount,
} from "../../src/lib/notifications.ts";

const appt = (overrides = {}) => ({
  id: "a1",
  client_name: "Maria",
  service_snapshot_name: "Degradê",
  starts_at: "2026-12-27T17:00:00Z",
  status: "confirmed",
  created_at: "2026-12-26T23:00:00Z",
  updated_at: "2026-12-26T23:00:00Z",
  ...overrides,
});

describe("buildPanelNotifications", () => {
  test("novo, cancelado, sinal e pedido pago viram eventos únicos ordenados", () => {
    const list = buildPanelNotifications({
      appointments: [
        appt(),
        appt({
          id: "a2",
          status: "cancelled",
          created_at: "2026-12-26T22:00:00Z",
          updated_at: "2026-12-26T23:30:00Z",
        }),
        appt(), // duplicado da mesma linha: não repete
      ],
      deposits: [
        {
          id: "tx1",
          amount_cents: 3000,
          created_at: "2026-12-26T23:10:00Z",
          metadata: {
            kind: "deposit",
            finalized_at: "2026-12-26T23:11:00Z",
            paid_full: false,
            client_name: "Maria",
            service_snapshot_name: "Degradê",
          },
        },
      ],
      orders: [
        {
          id: "p1",
          client_name: "João",
          total_cents: 3990,
          payment_status: "paid",
          status: "novo",
          created_at: "2026-12-26T23:20:00Z",
        },
        {
          id: "p2",
          client_name: "Ana",
          total_cents: 1000,
          payment_status: "pending",
          status: "novo",
          created_at: "2026-12-26T23:25:00Z",
        },
      ],
    });
    assert.deepEqual(
      list.map((n) => n.key),
      ["agendamento_cancelado:a2", "pedido_pago:p1", "pagamento:tx1", "agendamento_novo:a1"],
    );
    assert.match(list[2].body, /R\$\s?30,00/);
  });

  test("não lidas respeitam marca local e janela inicial de 24h", () => {
    const list = buildPanelNotifications({ appointments: [appt()] });
    const now = new Date("2026-12-26T23:40:00Z");
    assert.equal(unseenNotificationCount(list, null, now), 1);
    assert.equal(unseenNotificationCount(list, "2026-12-26T23:30:00Z", now), 0);
    assert.equal(unseenNotificationCount(list, null, new Date("2026-12-28T23:40:00Z")), 0);
  });

  test("cobrança: trial acabando, carência e pausado entram no sino; ativo não", () => {
    const now = new Date("2026-12-28T12:00:00");
    const trial = buildPanelNotifications(
      { billing: { state: "trial", allowed: true, daysLeft: 2, message: "faltam 2 dias" } },
      now,
    );
    assert.equal(trial[0].kind, "cobranca");
    assert.deepEqual(trial[0].search, { tab: "plano" });
    const grace = buildPanelNotifications(
      {
        billing: {
          state: "atraso_carencia",
          allowed: true,
          daysLeft: 5,
          message: "5 dias de carência",
        },
      },
      now,
    );
    assert.match(grace[0].title, /atraso/);
    const blocked = buildPanelNotifications(
      {
        billing: {
          state: "atraso_bloqueado",
          allowed: false,
          daysLeft: 0,
          message: "além da carência",
        },
      },
      now,
    );
    assert.match(blocked[0].title, /pausado/);
    assert.equal(
      buildPanelNotifications(
        { billing: { state: "ativo", allowed: true, daysLeft: 20, message: "ok" } },
        now,
      ).length,
      0,
    );
    assert.equal(
      buildPanelNotifications(
        { billing: { state: "trial", allowed: true, daysLeft: 10, message: "ok" } },
        now,
      ).length,
      0,
    );
  });

  test("toast só para evento depois da abertura e ainda não mostrado", () => {
    const list = buildPanelNotifications({ appointments: [appt()] });
    const baseline = Date.parse("2026-12-26T22:59:00Z");
    assert.equal(freshNotifications(list, baseline, new Set()).length, 1);
    assert.equal(freshNotifications(list, baseline, new Set(["agendamento_novo:a1"])).length, 0);
    assert.equal(freshNotifications(list, Date.parse("2026-12-26T23:01:00Z"), new Set()).length, 0);
  });
});
