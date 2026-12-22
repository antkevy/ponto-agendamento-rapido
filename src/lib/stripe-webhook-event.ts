/**
 * Classificação e resolução de eventos de webhook da Stripe (módulo puro,
 * testável sem servidor).
 *
 * O endpoint da plataforma usa payload "Mínimo" (thin): eventos v2 de
 * Accounts e eventos v1 do SaaS chegam como notificação fina, com o tipo
 * prefixado ("v1.checkout.session.completed") e sem `data.object`
 * completo. Snapshot clássico (sem prefixo, com `data.object`) continua
 * válido — live pode usar snapshot.
 */

export type ThinNotificationLike = {
  id: string;
  type: string;
  related_object?: { id?: string; type?: string; url?: string } | null;
  object?: { id?: string } | null;
};

export type FullEventLike = {
  id: string;
  type: string;
  account?: string | null;
  data?: { object?: Record<string, unknown> | null } | null;
};

/** Notificação thin: tipo prefixado v1./v2. (snapshot clássico não tem prefixo). */
export function isThinNotificationType(type: unknown): type is string {
  return typeof type === "string" && (type.startsWith("v1.") || type.startsWith("v2."));
}

/** "v1.checkout.session.completed" -> "checkout.session.completed"; v2 fica como está. */
export function normalizeEventType(type: string): string {
  return type.startsWith("v1.") ? type.slice("v1.".length) : type;
}

export type PlatformThinResolution =
  | { kind: "ignored" }
  | { kind: "record-only"; type: string }
  | { kind: "process"; type: string; event: FullEventLike };

/**
 * Resolve uma notificação thin verificada do endpoint da plataforma:
 * - v2.* (Accounts): só registro, nunca processa pagamento;
 * - v1.* fora da lista permitida: ignorado;
 * - v1.* permitido: busca o evento completo via API (`fetchFullEvent`,
 *   ex.: notification.fetchEvent()/events.retrieve) e, se ele não trouxer
 *   `data.object`, cai para o objeto relacionado (`fetchRelatedObject`).
 * O evento devolvido tem o tipo normalizado (sem prefixo v1.).
 */
export async function resolvePlatformThinEvent(
  notification: ThinNotificationLike,
  allowedTypes: ReadonlySet<string>,
  fetchFullEvent: (notification: ThinNotificationLike) => Promise<FullEventLike | null>,
  fetchRelatedObject: (
    notification: ThinNotificationLike,
  ) => Promise<Record<string, unknown> | null>,
): Promise<PlatformThinResolution> {
  const type = normalizeEventType(notification.type);
  if (notification.type.startsWith("v2.")) {
    if (!allowedTypes.has(type) && !type.startsWith("v2.core.account")) {
      return { kind: "ignored" };
    }
    return { kind: "record-only", type };
  }
  if (!allowedTypes.has(type)) return { kind: "ignored" };

  const full = await fetchFullEvent(notification).catch(() => null);
  if (full?.data?.object) {
    return {
      kind: "process",
      type,
      event: { ...full, id: notification.id, type },
    };
  }
  const related = await fetchRelatedObject(notification);
  if (!related) {
    throw new Error(
      `evento thin ${notification.type} (${notification.id}) sem objeto completo nem relacionado`,
    );
  }
  return {
    kind: "process",
    type,
    event: {
      id: notification.id,
      type,
      account: null,
      data: { object: related },
    },
  };
}
