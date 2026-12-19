import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Empty state único da dashboard (fase 1 do upgrade visual).
 *
 * Três usos, um componente:
 * - primeiro uso: "Nenhum serviço ainda" + ação primária que cria;
 * - sem resultados: repete a busca/filtro + ação "Limpar filtros";
 * - erro: mensagem + ação "Tentar novamente" (variant="error").
 *
 * Nunca renderizar durante loading — skeleton primeiro, para não
 * piscar "conta vazia" em quem já tem dados.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  variant = "default",
  className,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  variant?: "default" | "error";
  className?: string;
}) {
  return (
    <div
      role={variant === "error" ? "alert" : undefined}
      className={cn(
        "flex flex-col items-center justify-center rounded-[1.75rem] border border-dashed border-border bg-card px-6 py-10 text-center",
        className,
      )}
    >
      <span
        className={cn(
          "mb-3 grid h-11 w-11 place-items-center rounded-full",
          variant === "error"
            ? "bg-destructive/10 text-destructive"
            : "bg-muted text-muted-foreground",
        )}
      >
        <Icon className="h-5 w-5" strokeWidth={2} />
      </span>
      <p className="text-sm font-semibold text-foreground">{title}</p>
      {description && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
