/**
 * Lembra no aparelho o último acesso de assinante (telefone + código), porque
 * ninguém lembra o código de 6 dígitos. Fica só no navegador do próprio cliente,
 * expira sozinho e pode ser esquecido com um clique.
 */
const KEY = "agendai:benefit-access";
const MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

export type SavedBenefitAccess = { phone: string; code: string };

export function loadBenefitAccess(): SavedBenefitAccess | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; phone?: string; code?: string };
    if (!parsed.savedAt || Date.now() - parsed.savedAt > MAX_AGE_MS) return null;
    if (typeof parsed.phone !== "string" || typeof parsed.code !== "string") return null;
    return { phone: parsed.phone, code: parsed.code };
  } catch {
    return null;
  }
}

export function saveBenefitAccess(access: SavedBenefitAccess): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...access, savedAt: Date.now() }));
  } catch {
    /* storage bloqueado/cheio: segue sem lembrar */
  }
}

export function clearBenefitAccess(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* ignora */
  }
}
