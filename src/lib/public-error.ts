/**
 * Mensagem de erro segura para o cliente final da página pública.
 *
 * Erros de validação escritos para humanos (pt-BR, frase curta) passam como
 * estão. Qualquer texto com cara de detalhe técnico — nome de tabela/função,
 * código de constraint, status HTTP, inglês de biblioteca — vira a mensagem
 * amigável de fallback, para nunca vazar bastidor na tela de pagamento.
 */

const TECHNICAL_PATTERNS: RegExp[] = [
  /_/u, // no_overlap_confirmed, store_config_unavailable, tenant_id_from_row
  /\b(supabase|postgres|postgrest|rest|sql|rpc|rls|jwt|http|fetch|network|stripe_[a-z]+)\b/iu,
  /\b(permission denied|violates|constraint|duplicate key|foreign key|not-null|undefined|null)\b/iu,
  /\(\d{3}\)/u, // "(500)" de status HTTP
  /\b(error|failed|failure|exception|timeout|invalid input|syntax)\b/iu,
  /[{}[\]<>]/u, // JSON/HTML cru
];

const KNOWN_MESSAGES: Array<[RegExp, string]> = [
  [
    /no_overlap|no_conflito|exclusion/iu,
    "Esse horário acabou de ser reservado. Escolha outro horário.",
  ],
  [
    /captcha|turnstile|verificação de segurança/iu,
    "Conclua a verificação de segurança e tente de novo.",
  ],
  [/estoque|esgotad/iu, "Um item do pedido ficou sem estoque. Atualize a página e tente de novo."],
  [/cupom/iu, "Não foi possível aplicar esse cupom. Confira o código e tente de novo."],
];

/** Frase humana curta: começa com letra, tem espaços, sem cara de código. */
function looksHuman(message: string): boolean {
  if (message.length < 8 || message.length > 180) return false;
  if (!/^[A-ZÀ-ÖØ-Þ]/u.test(message)) return false;
  if (!message.includes(" ")) return false;
  return !TECHNICAL_PATTERNS.some((pattern) => pattern.test(message));
}

export function friendlyPublicError(
  error: unknown,
  fallback = "Não foi possível concluir agora. Confira os dados e tente de novo.",
): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const message = raw.trim();
  if (!message) return fallback;
  for (const [pattern, friendly] of KNOWN_MESSAGES) {
    if (pattern.test(message)) return friendly;
  }
  return looksHuman(message) ? message : fallback;
}
