import { useEffect, useMemo, useRef, useState } from "react";
import { clearDraft, loadDraft, saveDraft } from "@/lib/draft";

/**
 * Estado de formulário com rascunho local.
 *
 * - Recupera o último rascunho ao montar (e expõe `restored` + `savedAt` para a
 *   UI avisar o usuário).
 * - Salva com debounce a cada alteração.
 * - `discard()` apaga o rascunho e esconde o aviso.
 * - Use `enabled: false` em fluxos onde o rascunho não se aplica.
 *
 * Pressupõe um formulário montado por edição (a chave não muda com o componente
 * aberto). Nunca passe segredos neste estado.
 */
export function useDraft<T>(
  key: string,
  initial: T,
  options: { enabled?: boolean; maxAgeMs?: number } = {},
) {
  const enabled = options.enabled ?? true;
  const stored = useMemo(
    () => (enabled ? loadDraft<T>(key, options.maxAgeMs) : null),
    [key, enabled, options.maxAgeMs],
  );
  const [value, setValue] = useState<T>(stored?.data ?? initial);
  const [restored, setRestored] = useState<boolean>(!!stored);
  const savedAt = useRef<number | null>(stored?.savedAt ?? null);

  useEffect(() => {
    if (!enabled) return;
    const timer = setTimeout(() => {
      saveDraft(key, value);
      savedAt.current = Date.now();
    }, 400);
    return () => clearTimeout(timer);
  }, [key, value, enabled]);

  function discard() {
    clearDraft(key);
    savedAt.current = null;
    setRestored(false);
  }

  return { value, setValue, restored, savedAt: savedAt.current, discard };
}
