/**
 * Notificações dentro do painel (sino/badge/toast ao vivo).
 *
 * Sem tabela nova: os eventos são derivados das linhas reais que o dono
 * já pode ler (RLS por professional_id) — agendamentos criados/
 * cancelados, sinal/total antecipado confirmado (payment_transactions,
 * via deposit-receipts) e pedido de produto pago. Cada evento tem chave
 * estável (`tipo:id`) para nunca duplicar toast/badge entre polls,
 * realtime e recargas. "Visto" é local neste aparelho, igual ao badge
 * de sinais que já existia.
 */

import { parseDepositReceipts, type DepositReceiptRow } from "./deposit-receipts.ts";
import { displayServiceName } from "./display-name.ts";

export type NotificationKind =
  "agendamento_novo" | "agendamento_cancelado" | "pagamento" | "pedido_pago" | "cobranca";

export type PanelNotification = {
  /** Chave estável de deduplicação: `tipo:id-da-linha`. */
  key: string;
  kind: NotificationKind;
  title: string;
  body: string;
  /** Quando o evento aconteceu (ISO). */
  at: string;
  /** Rota do painel que o toque abre. */
  to: string;
  /** Busca da rota (ex.: aba Plano em Configurações), quando houver. */
  search?: Record<string, string>;
};

export type BillingNotificationInput = {
  state: string;
  allowed: boolean;
  daysLeft: number | null;
  message: string;
};

export type AppointmentNotificationRow = {
  id: string;
  client_name: string | null;
  service_snapshot_name: string | null;
  starts_at: string | null;
  status: string | null;
  created_at: string | null;
  updated_at: string | null;
};

export type OrderNotificationRow = {
  id: string;
  client_name: string | null;
  total_cents: number | null;
  payment_status: string | null;
  status: string | null;
  created_at: string | null;
};

function validIso(value: string | null | undefined): string | null {
  return value && !Number.isNaN(Date.parse(value)) ? value : null;
}

function brl(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function whenLabel(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  const day = date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  const time = date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return ` · ${day} às ${time}`;
}

/**
 * Monta a lista única de notificações (mais recente primeiro, sem
 * duplicar chave). Cancelamento usa updated_at; se o agendamento já
 * nasceu cancelado, só o cancelamento aparece (não "novo" + "cancelado").
 */
export function buildPanelNotifications(
  input: {
    appointments?: readonly AppointmentNotificationRow[] | null;
    deposits?: readonly DepositReceiptRow[] | null;
    orders?: readonly OrderNotificationRow[] | null;
    billing?: BillingNotificationInput | null;
    limit?: number;
  },
  now: Date = new Date(),
): PanelNotification[] {
  const byKey = new Map<string, PanelNotification>();
  const add = (notification: PanelNotification) => {
    if (!byKey.has(notification.key)) byKey.set(notification.key, notification);
  };

  for (const row of input.appointments ?? []) {
    const client = row.client_name?.trim() || "Cliente";
    const service = displayServiceName(row.service_snapshot_name?.trim() || "Atendimento");
    const createdAt = validIso(row.created_at);
    const updatedAt = validIso(row.updated_at);
    if (row.status === "cancelled") {
      const at = updatedAt ?? createdAt;
      if (at) {
        add({
          key: `agendamento_cancelado:${row.id}`,
          kind: "agendamento_cancelado",
          title: "Agendamento cancelado",
          body: `${client} · ${service}${whenLabel(validIso(row.starts_at))}`,
          at,
          to: "/app/agendamentos",
        });
      }
    } else if (row.status === "confirmed" && createdAt) {
      add({
        key: `agendamento_novo:${row.id}`,
        kind: "agendamento_novo",
        title: "Novo agendamento",
        body: `${client} · ${service}${whenLabel(validIso(row.starts_at))}`,
        at: createdAt,
        to: "/app/agendamentos",
      });
    }
  }

  for (const receipt of parseDepositReceipts(input.deposits ?? [])) {
    add({
      key: `pagamento:${receipt.id}`,
      kind: "pagamento",
      title: receipt.paidFull ? "Pagamento antecipado recebido" : "Sinal recebido",
      body: `${receipt.clientName} · ${displayServiceName(receipt.serviceName)} · ${brl(receipt.amountCents)}`,
      at: receipt.finalizedAt,
      to: "/app/faturamento",
    });
  }

  for (const row of input.orders ?? []) {
    const at = validIso(row.created_at);
    if (!at || row.payment_status !== "paid" || row.status === "cancelado") continue;
    const client = row.client_name?.trim() || "Cliente";
    const total =
      typeof row.total_cents === "number" && row.total_cents > 0
        ? ` · ${brl(row.total_cents)}`
        : "";
    add({
      key: `pedido_pago:${row.id}`,
      kind: "pedido_pago",
      title: "Pedido pago",
      body: `${client}${total}`,
      at,
      to: "/app/pedidos",
    });
  }

  // Cobrança do plano da Zodyn no sino: trial acabando (<=3 dias),
  // atraso na carência e acesso pausado. Chave por estado+dias e data
  // do dia (meia-noite local): badge volta a acender no dia seguinte
  // enquanto não regularizar, sem duplicar a cada poll de 15s.
  const billing = input.billing;
  if (
    billing &&
    (!billing.allowed ||
      billing.state === "atraso_carencia" ||
      (billing.state === "trial" && billing.daysLeft !== null && billing.daysLeft <= 3))
  ) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    add({
      key: `cobranca:${billing.state}:${billing.daysLeft ?? "x"}:${day.toISOString().slice(0, 10)}`,
      kind: "cobranca",
      title: !billing.allowed
        ? "Plano pausado — regularize o pagamento"
        : billing.state === "atraso_carencia"
          ? "Pagamento do plano em atraso"
          : "Período grátis acabando",
      body: billing.message,
      at: day.toISOString(),
      to: "/app/configuracoes",
      search: { tab: "plano" },
    });
  }

  return [...byKey.values()]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, input.limit ?? 30);
}

/** Chave do "já vi" do sino, por estabelecimento, neste aparelho. */
export function notificationsSeenKey(professionalId: string): string {
  return `zodyn:notificacoes-vistas:${professionalId}`;
}

/**
 * Não lidas: eventos depois da marca local. Sem marca (primeira vez),
 * conta todas as listadas: badge precisa aparecer; abrir o sino marca
 * como vistas e zera.
 */
export function unseenNotificationCount(
  notifications: readonly PanelNotification[],
  lastSeenIso: string | null | undefined,
  now: Date = new Date(),
): number {
  const lastSeen = validIso(lastSeenIso);
  // Sem marca local (primeiro acesso), só as últimas 24h contam como
  // não lidas — senão o badge nasce com todo o histórico do painel.
  const since = lastSeen ? Date.parse(lastSeen) : now.getTime() - 24 * 60 * 60 * 1000;
  return notifications.filter((n) => Date.parse(n.at) > since).length;
}

/**
 * Eventos que merecem toast agora: aconteceram depois que o painel
 * abriu (baseline) e ainda não foram mostrados nesta sessão.
 */
export function freshNotifications(
  notifications: readonly PanelNotification[],
  baselineMs: number,
  alreadyToasted: ReadonlySet<string>,
): PanelNotification[] {
  return notifications.filter((n) => Date.parse(n.at) > baselineMs && !alreadyToasted.has(n.key));
}
