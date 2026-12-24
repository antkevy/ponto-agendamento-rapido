/**
 * API do navegador para o agendamento público avulso.
 *
 * A criação não é mais insert direto no Supabase: o servidor verifica
 * Turnstile + pausa do SaaS + tenant/preço/janela antes de gravar
 * (ver public-booking.server.ts).
 */

export type PublicBookingInput = {
  slug: string;
  service_ids: string[];
  product_ids: string[];
  employee_id: string | null;
  starts_at: string;
  ends_at: string;
  client_name: string;
  client_phone: string;
  client_email?: string;
  notes?: string;
  /** Idempotência da tentativa: mesmo id/código em retries. */
  attempt_id: string;
  access_code: string;
  captchaToken?: string | null;
  use_cashback?: boolean;
};

export async function createPublicBooking(
  body: PublicBookingInput,
): Promise<{ id: string; accessCode: string }> {
  const response = await fetch("/api/booking/create", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    id?: string;
    accessCode?: string;
    error?: string;
  };
  if (!response.ok || !payload.id || !payload.accessCode) {
    throw new Error(payload.error ?? "Não foi possível confirmar o agendamento. Tente novamente.");
  }
  return { id: payload.id, accessCode: payload.accessCode };
}
