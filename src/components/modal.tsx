import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Pilha de modais abertos: só o do topo responde a Escape/Tab (SheetSelect ou
 * ConfirmDialog dentro de outro modal não fecha os dois de uma vez) e o
 * scroll do body só volta quando o último fecha. A ordem é por profundidade
 * na árvore (contexto), não por ordem de effect — effects rodam do filho
 * para o pai, o que inverteria a pilha no aninhado.
 */
const ModalDepthContext = createContext(0);
type ModalEntry = { id: symbol; depth: number; seq: number };
const modalStack: ModalEntry[] = [];
let modalSeq = 0;
let savedBodyOverflow: string | null = null;

function topModal(): ModalEntry | undefined {
  return modalStack.reduce<ModalEntry | undefined>(
    (top, entry) =>
      !top || entry.depth > top.depth || (entry.depth === top.depth && entry.seq > top.seq)
        ? entry
        : top,
    undefined,
  );
}

/**
 * Modal acessível: fecha com Escape, mantém o foco dentro enquanto aberto,
 * restaura o foco ao fechar e bloqueia o scroll do body. O backdrop remains
 * clicável para fechar (comportamento existente no app).
 */
export function Modal({
  children,
  onClose,
  size = "md",
  hideFooter,
  ariaLabel = "Janela de diálogo",
  contentClassName,
  variant = "page",
}: {
  children: ReactNode;
  onClose: () => void;
  size?: "md" | "lg" | "xl";
  hideFooter?: boolean;
  /** "sheet": no mobile sobe como folha inferior (popup), sem ocupar a tela toda. */
  variant?: "page" | "sheet";
  ariaLabel?: string;
  contentClassName?: string;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const depth = useContext(ModalDepthContext);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    const entry: ModalEntry = { id: Symbol("modal"), depth, seq: modalSeq++ };
    modalStack.push(entry);
    const isTop = () => topModal() === entry;
    const focusable = () =>
      Array.from(dialog?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter(
        (el) => el.getClientRects().length > 0,
      );

    if (isTop()) (focusable()[0] ?? dialog)?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (!isTop()) return;
      // Sem isto, fechar o modal do topo desmonta ele entre um listener e
      // outro do mesmo Escape e o pai, virando topo, fecha junto.
      if (event.key === "Escape" || event.key === "Tab") event.stopImmediatePropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (items.length === 0) {
        event.preventDefault();
        dialog?.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    if (savedBodyOverflow === null) savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      const index = modalStack.indexOf(entry);
      if (index >= 0) modalStack.splice(index, 1);
      if (modalStack.length === 0) {
        document.body.style.overflow = savedBodyOverflow ?? "";
        savedBodyOverflow = null;
      }
      previous?.focus?.();
    };
  }, [depth]);

  return (
    <div
      className={cn(
        "fixed inset-0 z-50 grid bg-foreground/40 backdrop-blur-sm dark:bg-black/60 sm:place-items-center",
        variant === "sheet" && "items-end justify-items-center",
      )}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        tabIndex={-1}
        className={cn(
          // Mobile: tela cheia com scroll interno. Desktop: limita à viewport
          // (menos as margens) para o grid centralizado nunca cortar o topo.
          "relative h-[100dvh] w-full min-w-0 overflow-y-auto overscroll-contain bg-card p-5 text-card-foreground focus:outline-none sm:my-8 sm:h-auto sm:max-h-[calc(100dvh-4rem)] sm:rounded-[18px] sm:border sm:border-border sm:p-6 sm:shadow-[var(--shadow-card)]",
          variant === "sheet" &&
            "h-auto max-h-[92dvh] rounded-t-[18px] pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-[var(--shadow-overlay)] sm:rounded-[18px] sm:pb-6",
          size === "md" && "sm:max-w-md",
          size === "lg" && "sm:max-w-xl",
          size === "xl" && "sm:max-w-3xl lg:max-w-4xl lg:h-[min(88vh,760px)] lg:overflow-hidden",
          contentClassName,
        )}
        onClick={(event) => event.stopPropagation()}
      >
        {variant === "sheet" && (
          <div
            aria-hidden
            className="absolute left-1/2 top-2 z-10 h-1.5 w-12 -translate-x-1/2 rounded-full bg-foreground/25 sm:hidden"
          />
        )}
        <ModalDepthContext.Provider value={depth + 1}>{children}</ModalDepthContext.Provider>
        {!hideFooter && (
          <button onClick={onClose} className="btn-outline-brand mt-3 w-full !rounded-full">
            Cancelar
          </button>
        )}
      </div>
    </div>
  );
}
