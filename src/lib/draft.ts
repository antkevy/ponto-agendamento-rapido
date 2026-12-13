/**
 * Rascunho local de formulários (recuperação após reload/fechamento).
 *
 * Regras de segurança: só campos de formulário comuns. Nunca grave tokens,
 * senhas, códigos de acesso ou dados de cartão. Os rascunhos expiram sozinhos.
 */
const PREFIX = "agendai:draft:";
export const DEFAULT_DRAFT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type StoredDraft<T> = { savedAt: number; data: T };

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadDraft<T>(
  key: string,
  maxAgeMs = DEFAULT_DRAFT_MAX_AGE_MS,
): StoredDraft<T> | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredDraft<T>;
    if (!parsed || typeof parsed.savedAt !== "number" || Date.now() - parsed.savedAt > maxAgeMs) {
      store.removeItem(PREFIX + key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveDraft<T>(key: string, data: T): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(PREFIX + key, JSON.stringify({ savedAt: Date.now(), data }));
  } catch {
    /* storage cheio/bloqueado: o formulário segue sem rascunho */
  }
}

export function clearDraft(key: string): void {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(PREFIX + key);
  } catch {
    /* ignora */
  }
}
