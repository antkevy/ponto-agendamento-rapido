/**
 * Máscara de valor em reais enquanto digita (Lei de Postel): o campo aceita
 * digitar, apagar e colar em qualquer formato comum ("1.234,56", "12,5",
 * "12.50", "R$ 30") e normaliza para o formato que `parsePriceBRL`
 * (src/lib/deposit.ts) já lê: até 7 dígitos inteiros, vírgula e até 2 casas.
 * Sem separador de milhar na exibição de propósito: "1234" continua válido
 * no parse atual, enquanto "1.234" seria rejeitado por ele.
 * O valor salvo não muda: parsePriceBRL(maskPriceInput(x)) é o mesmo
 * centavo que o usuário quis dizer, e entradas já válidas ficam idênticas.
 */

const MAX_INTEGER_DIGITS = 7;
const MAX_DECIMAL_DIGITS = 2;

function stripLeadingZeros(digits: string): string {
  const stripped = digits.replace(/^0+(?=\d)/, "");
  return stripped;
}

/** Normaliza o texto do campo a cada tecla/colagem. Nunca inventa valor. */
export function maskPriceInput(raw: string): string {
  const text = (raw ?? "").replace(/R\$/gi, "").replace(/\s/g, "");
  if (!text) return "";

  if (text.includes(",")) {
    const [intRaw, ...rest] = text.split(",");
    const intDigits = stripLeadingZeros(intRaw.replace(/\D/g, "")).slice(0, MAX_INTEGER_DIGITS);
    const decDigits = rest.join("").replace(/\D/g, "").slice(0, MAX_DECIMAL_DIGITS);
    return `${intDigits || "0"},${decDigits}`;
  }

  if (text.includes(".")) {
    const parts = text.split(".");
    const last = parts[parts.length - 1].replace(/\D/g, "");
    const isThousands =
      parts.length > 1 &&
      last.length === 3 &&
      parts.slice(1).every((p) => p.replace(/\D/g, "").length === 3);
    if (isThousands) {
      // Colado "1.234" / "1.234.567": ponto é milhar, valor é inteiro.
      return stripLeadingZeros(text.replace(/\D/g, "")).slice(0, MAX_INTEGER_DIGITS);
    }
    // "12.50" / "12.5": ponto é decimal, vira vírgula.
    const intDigits = stripLeadingZeros(parts[0].replace(/\D/g, "")).slice(0, MAX_INTEGER_DIGITS);
    const decDigits = parts.slice(1).join("").replace(/\D/g, "").slice(0, MAX_DECIMAL_DIGITS);
    return `${intDigits || "0"},${decDigits}`;
  }

  return stripLeadingZeros(text.replace(/\D/g, "")).slice(0, MAX_INTEGER_DIGITS);
}

/**
 * Ao sair do campo, completa as casas decimais ("12,5" -> "12,50",
 * "12," -> "12,00", "12" -> "12,00"). Vazio continua vazio (campo opcional
 * não ganha valor inventado) e texto sem dígito não é tocado.
 */
export function formatPriceOnBlur(value: string): string {
  const masked = maskPriceInput(value);
  if (!masked) return "";
  if (!masked.includes(",")) return `${masked},00`;
  const [intPart, decPart] = masked.split(",");
  return `${intPart},${decPart.padEnd(MAX_DECIMAL_DIGITS, "0")}`;
}

/**
 * Máscara de porcentagem enquanto digita: dígitos com vírgula opcional e
 * até 2 casas, sem teto aqui (o limite 0-100 continua na validação de
 * cada tela, como já era). "12,5" continua "12,5".
 */
export function maskPercentInput(raw: string): string {
  const text = (raw ?? "").replace(/%/g, "").replace(/\s/g, "");
  if (!text) return "";
  const normalized = text.replace(".", ",");
  if (!normalized.includes(",")) {
    return stripLeadingZeros(normalized.replace(/\D/g, "")).slice(0, 3);
  }
  const [intRaw, ...rest] = normalized.split(",");
  const intDigits = stripLeadingZeros(intRaw.replace(/\D/g, "")).slice(0, 3);
  const decDigits = rest.join("").replace(/\D/g, "").slice(0, MAX_DECIMAL_DIGITS);
  return `${intDigits || "0"},${decDigits}`;
}
