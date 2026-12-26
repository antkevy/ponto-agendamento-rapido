import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Botão "?" discreto ao lado de um rótulo/opção.
 * Toque/clique (ou Enter/Espaço) abre uma explicação curta:
 * para que serve + como preencher/usar. Fecha com toque fora,
 * no próprio "?" ou com Esc (devolvendo o foco ao botão).
 * Área de toque contida no próprio círculo (32px, sem pseudo-elemento
 * expandido): clicar ao lado, no rótulo ou no campo vizinho nunca
 * aciona a ajuda. NÃO é um <button>: dentro de um <label>, o botão
 * viraria o controle rotulado e qualquer toque no label inteiro
 * (inclusive longe, no canto) abriria a ajuda. Como span com
 * role="button", o label volta a apontar para o campo.
 *
 * A explicação é renderizada em portal com posição fixa calculada
 * a partir do botão e limitada à viewport (margem de 12px):
 * nunca corta nas bordas em telas de 320/360px, abre para cima
 * quando não há espaço embaixo e rola internamente se for alta.
 * O portal também evita corte por cards/containers com overflow.
 */

type PanelPos = {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
};

const VIEWPORT_MARGIN = 12;
const PANEL_MAX_WIDTH = 288; // w-72
const PANEL_GAP = 6;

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
  /** Lado preferido de abertura; a posição final sempre cabe na tela. */
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<PanelPos | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLSpanElement>(null);
  const panelRef = useRef<HTMLSpanElement>(null);
  const panelId = useId();

  const close = useCallback(() => {
    setOpen(false);
    setPos(null);
  }, []);

  const position = useCallback(() => {
    const button = buttonRef.current;
    const panel = panelRef.current;
    if (!button || !panel) return;
    const rect = button.getBoundingClientRect();
    const vv = window.visualViewport;
    const vw = vv?.width ?? window.innerWidth;
    const vh = vv?.height ?? window.innerHeight;
    const offsetLeft = vv?.offsetLeft ?? 0;
    const offsetTop = vv?.offsetTop ?? 0;
    // No mobile há barra inferior fixa (navegação/salvar): reserva
    // espaço para o balão não abrir atrás dela nem cortado na borda.
    const bottomSafe = vw < 640 ? 88 : VIEWPORT_MARGIN;
    // Mobile: posição consistente — folha ancorada logo acima da barra
    // inferior fixa (navegação/salvar), largura total com margem. Não
    // cobre conteúdo nem a navegação e não muda de lugar conforme o "?".
    if (vw < 640) {
      const width = vw - VIEWPORT_MARGIN * 2;
      panel.style.maxHeight = "none";
      const naturalHeight = panel.offsetHeight;
      const maxHeight = Math.max(offsetTop + vh - bottomSafe - VIEWPORT_MARGIN, 80);
      const height = Math.min(naturalHeight, maxHeight);
      setPos({
        left: offsetLeft + VIEWPORT_MARGIN,
        top: offsetTop + vh - bottomSafe - height,
        width,
        maxHeight,
      });
      return;
    }
    const width = Math.min(PANEL_MAX_WIDTH, vw - VIEWPORT_MARGIN * 2);
    const desiredLeft = align === "end" ? rect.right - width : rect.left;
    const left = Math.min(
      Math.max(desiredLeft, offsetLeft + VIEWPORT_MARGIN),
      Math.max(offsetLeft + VIEWPORT_MARGIN, offsetLeft + vw - width - VIEWPORT_MARGIN),
    );
    // Altura natural do conteúdo (sem o limite anterior).
    panel.style.maxHeight = "none";
    const naturalHeight = panel.offsetHeight;
    const spaceBelow = offsetTop + vh - bottomSafe - rect.bottom - PANEL_GAP;
    const spaceAbove = rect.top - PANEL_GAP - offsetTop - VIEWPORT_MARGIN;
    let top: number;
    let maxHeight: number;
    if (naturalHeight <= spaceBelow || spaceBelow >= spaceAbove) {
      top = rect.bottom + PANEL_GAP;
      maxHeight = Math.max(spaceBelow, 80);
    } else {
      // Sem espaço embaixo: vira para cima do botão.
      maxHeight = Math.max(spaceAbove, 80);
      top = Math.max(
        offsetTop + VIEWPORT_MARGIN,
        rect.top - PANEL_GAP - Math.min(naturalHeight, maxHeight),
      );
    }
    setPos({ left, top, width, maxHeight });
  }, [align]);

  // Posiciona antes da pintura e acompanha rolagem/redimensionamento.
  useLayoutEffect(() => {
    if (!open) return;
    position();
    const onScroll = (e: Event) => {
      // Rolagem dentro da própria explicação não reposiciona.
      if (panelRef.current?.contains(e.target as Node)) return;
      position();
    };
    window.addEventListener("resize", position);
    window.visualViewport?.addEventListener("resize", position);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("resize", position);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, position]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!wrapRef.current?.contains(target) && !panelRef.current?.contains(target)) {
        close();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        close();
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);

  return (
    <span ref={wrapRef} className="pointer-events-none relative inline-flex shrink-0 align-middle">
      <span
        ref={buttonRef}
        role="button"
        tabIndex={0}
        aria-label={`Ajuda: ${label}`}
        aria-expanded={open}
        aria-controls={panelId}
        onPointerDown={(e) => {
          // Só o círculo recebe o toque; não vaza para o
          // <label> nem para controles vizinhos.
          e.stopPropagation();
        }}
        onClick={(e) => {
          // Dentro de <label>, o clique não pode focar/ativar o campo.
          e.preventDefault();
          e.stopPropagation();
          if (open) close();
          else setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.stopPropagation();
            if (open) close();
            else setOpen(true);
          }
        }}
        className="group pointer-events-auto relative z-0 grid h-8 w-8 shrink-0 cursor-pointer touch-manipulation select-none place-items-center rounded-full p-0 outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
      </span>
      {open &&
        createPortal(
          <span
            ref={panelRef}
            id={panelId}
            role="note"
            aria-label={`Ajuda: ${label}`}
            style={
              pos
                ? {
                    left: pos.left,
                    top: pos.top,
                    width: pos.width,
                    maxHeight: pos.maxHeight,
                  }
                : {
                    left: VIEWPORT_MARGIN,
                    top: 0,
                    width: `min(${PANEL_MAX_WIDTH}px, calc(100vw - ${VIEWPORT_MARGIN * 2}px))`,
                    visibility: "hidden" as const,
                  }
            }
            className="pointer-events-auto fixed z-50 block overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card p-3.5 text-left shadow-[var(--shadow-card)]"
          >
            <span className="block break-words text-sm font-bold tracking-tight text-foreground">
              {label}
            </span>
            <span className="mt-1.5 block break-words text-[13px] leading-relaxed text-muted-foreground">
              <strong className="font-semibold text-foreground">Para que serve: </strong>
              {purpose}
            </span>
            <span className="mt-1 block break-words text-[13px] leading-relaxed text-muted-foreground">
              <strong className="font-semibold text-foreground">Como preencher: </strong>
              {how}
            </span>
          </span>,
          document.body,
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
    <span className="inline-flex max-w-full items-center gap-1">
      <span className={className}>{label}</span>
      <HelpTip label={label} purpose={purpose} how={how} align={align} />
    </span>
  );
}
