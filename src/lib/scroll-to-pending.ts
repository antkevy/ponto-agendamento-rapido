/**
 * Rola até o item pendente (campo inválido, verificação de segurança ou
 * alerta de validação), foca e destaca. Vale pro site todo: instalado uma
 * vez na raiz, escuta `invalid` nativo, `aria-invalid` e toasts/alertas de
 * validação — sem cada formulário precisar lembrar de rolar.
 */

const VALIDATION_HINT =
  /verifica[cç][aã]o de seguran[cç]a|preencha|obrigat[oó]ri|selecione|informe|conclua|inv[aá]lid|necess[aá]ri|faltando|campo/i;

let lastScrollAt = 0;

function isVisible(el: Element): boolean {
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

export function scrollToPending(target: Element | null | undefined) {
  if (!target || !isVisible(target)) return;
  const now = Date.now();
  if (now - lastScrollAt < 400) return;
  lastScrollAt = now;

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });

  const el = target as HTMLElement;
  const prevOutline = el.style.outline;
  const prevOffset = el.style.outlineOffset;
  const prevRadius = el.style.borderRadius;
  el.style.outline = "2px solid var(--destructive, #dc2626)";
  el.style.outlineOffset = "3px";
  if (!prevRadius) el.style.borderRadius = "12px";
  window.setTimeout(() => {
    el.style.outline = prevOutline;
    el.style.outlineOffset = prevOffset;
    el.style.borderRadius = prevRadius;
  }, 2400);

  // Foca depois da rolagem pra abrir o teclado já no campo certo (mobile).
  const focusable = el.matches("input, textarea, select, button, [tabindex]")
    ? el
    : el.querySelector<HTMLElement>("input, textarea, select, button, [tabindex]");
  if (focusable && !el.hasAttribute("data-turnstile-widget")) {
    window.setTimeout(() => focusable.focus({ preventScroll: true }), reduced ? 0 : 350);
  }
}

function firstPendingField(): Element | null {
  const candidates = document.querySelectorAll(
    '[aria-invalid="true"], input:invalid, textarea:invalid, select:invalid, [data-pending="true"]',
  );
  for (const candidate of candidates) {
    if (isVisible(candidate)) return candidate;
  }
  return null;
}

function handleValidationText(text: string, source: Element) {
  if (!VALIDATION_HINT.test(text)) return;
  if (/verifica[cç][aã]o de seguran[cç]a/i.test(text)) {
    const widgets = document.querySelectorAll("[data-turnstile-widget]");
    for (let i = widgets.length - 1; i >= 0; i -= 1) {
      if (isVisible(widgets[i])) {
        scrollToPending(widgets[i]);
        return;
      }
    }
  }
  scrollToPending(firstPendingField() ?? source);
}

/** Instala os ouvintes globais. Retorna função de limpeza. */
export function installPendingScroll(): () => void {
  const onInvalid = (event: Event) => {
    // Só o primeiro inválido do submit rola; os demais chegam juntos.
    // Atraso curto: vence a rolagem nativa do navegador, que só encosta
    // o campo na borda em vez de centralizar.
    const target = event.target as Element;
    window.setTimeout(() => scrollToPending(target), 60);
  };
  document.addEventListener("invalid", onInvalid, true);

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === "attributes") {
        const el = mutation.target as Element;
        if (el.getAttribute("aria-invalid") === "true") scrollToPending(el);
        continue;
      }
      for (const node of mutation.addedNodes) {
        if (!(node instanceof Element)) continue;
        const alerts = node.matches('[data-sonner-toast][data-type="error"], [role="alert"]')
          ? [node]
          : Array.from(
              node.querySelectorAll('[data-sonner-toast][data-type="error"], [role="alert"]'),
            );
        for (const alert of alerts) {
          handleValidationText(alert.textContent ?? "", alert);
        }
      }
    }
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-invalid"],
  });

  return () => {
    document.removeEventListener("invalid", onInvalid, true);
    observer.disconnect();
  };
}
