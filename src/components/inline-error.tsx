import { CircleAlert, X } from "lucide-react";

/**
 * Erro persistente dentro do formulário (pagamento/agendamento na pública):
 * fica visível até o cliente fechar ou tentar de novo, em vez de sumir como
 * um toast. A mensagem já deve vir amigável (friendlyPublicError).
 */
export function InlineError({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-2xl border border-destructive/40 bg-destructive/10 p-3.5 text-sm text-foreground"
    >
      <CircleAlert aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
      <p className="min-w-0 flex-1 leading-relaxed">{message}</p>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Fechar aviso de erro"
        className="-mr-1.5 -mt-1.5 grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
