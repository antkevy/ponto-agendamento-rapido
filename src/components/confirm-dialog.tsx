import { TriangleAlert } from "lucide-react";
import { Modal } from "@/components/modal";

export type ConfirmRequest = {
  /** Pergunta nomeando o item, ex.: "Excluir Corte masculino?" */
  title: string;
  /** Consequência em linguagem simples, ex.: "O horário volta a ficar disponível." */
  description?: string;
  /** Rótulo do botão destrutivo, ex.: "Excluir" ou "Cancelar agendamento". */
  confirmLabel: string;
  /** Rótulo do botão seguro (foco inicial). Padrão: "Voltar". */
  cancelLabel?: string;
  onConfirm: () => void;
};

/**
 * Confirmação destrutiva própria, no lugar do confirm() nativo: mesmo Modal
 * do app (sheet no mobile, Esc/foco presos), item nomeado no título e foco
 * inicial no botão seguro ("Voltar" é o primeiro no DOM).
 */
export function ConfirmDialog({
  request,
  onClose,
}: {
  request: ConfirmRequest;
  onClose: () => void;
}) {
  return (
    <Modal onClose={onClose} hideFooter variant="sheet" ariaLabel={request.title}>
      <div className="space-y-4 pt-2">
        <div className="flex items-start gap-3">
          <span
            aria-hidden
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-destructive/10 text-destructive"
          >
            <TriangleAlert className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="break-words text-lg font-bold leading-snug text-foreground">
              {request.title}
            </h2>
            {request.description && (
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                {request.description}
              </p>
            )}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onClose}
            className="btn-outline-brand inline-flex min-h-[48px] items-center justify-center !rounded-full px-4 text-sm font-semibold"
          >
            {request.cancelLabel ?? "Voltar"}
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              request.onConfirm();
            }}
            className="inline-flex min-h-[48px] items-center justify-center rounded-full bg-destructive px-4 text-sm font-semibold text-destructive-foreground transition-[filter,transform] duration-150 hover:brightness-110 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {request.confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
