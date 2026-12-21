import { useEffect, useId, useRef, useState } from "react";

/**
 * Botão "?" discreto ao lado de um rótulo/opção.
 * Toque/clique (ou Enter/Espaço) abre uma explicação curta:
 * para que serve + como preencher/usar. Fecha com toque fora,
 * no próprio "?" ou com Esc (devolvendo o foco ao botão).
 * Área de toque de 44px com o círculo visual pequeno, para não
 * poluir a tela nem dificultar o toque no celular.
 */
export function HelpTip({
  label,
  purpose,
  how,
  align = "start",
}: {
  /** Nome da opção, usado no aria-label e no título da explicação. */
  label: string;
  /** Para que serve, em uma frase curta. */
  purpose: string;
  /** Como preencher/usar, em uma frase curta. */
  how: string;
  /** Lado para o qual a explicação abre. Use "end" perto da borda direita. */
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <span ref={wrapRef} className="relative inline-flex shrink-0 align-middle">
      <button
        ref={buttonRef}
        type="button"
        aria-label={`Ajuda: ${label}`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={(e) => {
          // Dentro de <label>, o clique não pode focar/ativar o campo.
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="group relative grid h-9 w-9 place-items-center rounded-full outline-none after:absolute after:-inset-1 after:rounded-full focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span
          aria-hidden
          className={`grid h-5 w-5 place-items-center rounded-full border text-[11px] font-bold leading-none transition-colors duration-150 ${
            open
              ? "border-foreground bg-foreground text-background"
              : "border-border bg-muted/60 text-muted-foreground group-hover:border-foreground/40 group-hover:text-foreground"
          }`}
        >
          ?
        </span>
      </button>
      {open && (
        <span
          id={panelId}
          role="note"
          aria-label={`Ajuda: ${label}`}
          className={`absolute top-full z-40 mt-1 block w-72 max-w-[calc(100vw-3rem)] animate-in rounded-2xl border border-border bg-card p-3.5 text-left shadow-[var(--shadow-card)] duration-150 fade-in-0 zoom-in-95 ${
            align === "end" ? "right-0" : "left-0"
          }`}
        >
          <span className="block text-sm font-bold tracking-tight text-foreground">
            {label}
          </span>
          <span className="mt-1.5 block text-[13px] leading-relaxed text-muted-foreground">
            <strong className="font-semibold text-foreground">
              Para que serve:{" "}
            </strong>
            {purpose}
          </span>
          <span className="mt-1 block text-[13px] leading-relaxed text-muted-foreground">
            <strong className="font-semibold text-foreground">
              Como preencher:{" "}
            </strong>
            {how}
          </span>
        </span>
      )}
    </span>
  );
}

/**
 * Linha de rótulo com "?" ao lado, para títulos de seção/cartão
 * que não são um campo único.
 */
export function HelpLabel({
  label,
  purpose,
  how,
  className = "text-sm font-medium",
  align,
}: {
  label: string;
  purpose: string;
  how: string;
  className?: string;
  align?: "start" | "end";
}) {
  return (
    <span className="inline-flex max-w-full items-center gap-0.5">
      <span className={className}>{label}</span>
      <HelpTip label={label} purpose={purpose} how={how} align={align} />
    </span>
  );
}
