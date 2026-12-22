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

/**
 * Correção C-08 (auditoria 2026-12-22): assinatura inválida de webhook
 * retornava 500 (a Stripe retenta por dias, ruído e risco de o endpoint
 * ser marcado como falhando) e evento thin/v2 com assinatura falsa no
 * endpoint conectado retornava 200 sem verificar nada.
 *
 * Regra: erro de VERIFICAÇÃO de assinatura é 400 (payload não confiável,
 * retry não resolve); erro de PROCESSAMENTO de evento já verificado
 * continua 500 para a Stripe retentar. Erro não-assinatura durante a
 * verificação (ex.: falha interna de crypto) também é 500: não é culpa
 * do payload e o retry pode resolver.
 */
export function isStripeSignatureVerificationError(error: unknown): boolean {
  const e = (error ?? {}) as { type?: unknown; message?: unknown };
  if (e.type === "StripeSignatureVerificationError") return true;
  const message = typeof e.message === "string" ? e.message.toLowerCase() : "";
  return (
    message.includes("no signatures found matching") ||
    message.includes("timestamp outside the tolerance") ||
    message.includes("unable to extract timestamp and signatures") ||
    message.includes("signature verification failed")
  );
}

export function webhookHttpStatusForError(
  error: unknown,
  phase: "verification" | "processing",
): 400 | 500 {
  if (phase === "verification" && isStripeSignatureVerificationError(error)) return 400;
  return 500;
}

/**
 * Notificação thin (v1./v2.) só é processada no endpoint da plataforma.
 * No endpoint conectado ela é ignorada — mas só DEPOIS de verificar a
 * assinatura com o secret daquele endpoint: 200 sem verificação aceita
 * qualquer corpo forjado e confirma o comportamento do endpoint.
 * (Thin assinado com o secret da plataforma e entregue no conectado
 * falha na verificação e retorna 400, que é o sinal certo de endpoint
 * mal configurado.)
 */
export function decideThinWebhookHandling(
  scope: "connected" | "platform",
): "verify_and_process" | "verify_then_ignore" {
  return scope === "platform" ? "verify_and_process" : "verify_then_ignore";
}
