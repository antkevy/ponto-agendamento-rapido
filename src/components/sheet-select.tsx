import { useMemo, useState, type ReactNode } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { Modal } from "@/components/modal";
import { cn } from "@/lib/utils";

export type SheetSelectOption = {
  value: string;
  label: string;
  hint?: string;
  /** Foto/avatar; null/ausente com showAvatar = inicial do nome. */
  avatar?: string | null;
  showAvatar?: boolean;
};

function OptionAvatar({ option, size = "md" }: { option: SheetSelectOption; size?: "sm" | "md" }) {
  const cls = size === "sm" ? "h-7 w-7 text-[11px]" : "h-10 w-10 text-sm";
  if (option.avatar) {
    return (
      <span
        aria-hidden
        className={`${cls} relative grid shrink-0 place-items-center overflow-hidden panel-btn bg-medal font-bold text-medal-foreground`}
      >
        {option.label.trim().charAt(0).toUpperCase() || "?"}
        <img
          src={option.avatar}
          alt=""
          loading="lazy"
          onError={(e) => {
            e.currentTarget.style.display = "none";
          }}
          className="absolute inset-0 h-full w-full object-cover"
        />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className={`${cls} grid shrink-0 place-items-center panel-btn bg-medal font-bold text-medal-foreground`}
    >
      {option.label.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

/**
 * Select com tela própria (folha inferior no mobile, diálogo no desktop),
 * no lugar da lista nativa do navegador. Busca automática em listas longas.
 */
export function SheetSelect({
  value,
  onChange,
  options,
  title,
  ariaLabel,
  placeholder = "Selecione...",
  icon,
  className,
  buttonClassName,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  options: SheetSelectOption[];
  title: string;
  ariaLabel?: string;
  placeholder?: string;
  icon?: ReactNode;
  className?: string;
  buttonClassName?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = options.find((o) => o.value === value);
  const showSearch = options.length > 8;
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) => o.label.toLowerCase().includes(q) || (o.hint ?? "").toLowerCase().includes(q),
    );
  }, [options, query]);

  return (
    <span className={cn("block min-w-0", className)}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel ?? title}
        disabled={disabled}
        onClick={() => {
          setQuery("");
          setOpen(true);
        }}
        className={cn(
          "flex h-[44px] disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground disabled:opacity-40 disabled:saturate-50 w-full min-w-0 cursor-pointer items-center gap-2 truncate rounded-full border border-border bg-background px-3 text-left text-sm font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring",
          buttonClassName,
        )}
      >
        {selected?.showAvatar ? <OptionAvatar option={selected} size="sm" /> : icon}
        <span className={cn("min-w-0 flex-1 truncate", !selected && "text-muted-foreground")}>
          {selected?.label ?? placeholder}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {open && (
        <Modal
          variant="sheet"
          hideFooter
          ariaLabel={title}
          onClose={() => setOpen(false)}
          contentClassName="p-0 sm:p-0"
        >
          <div className="flex items-center justify-between gap-3 px-5 pb-3 pt-6 sm:pt-5">
            <h2 className="min-w-0 truncate text-base font-bold text-foreground">{title}</h2>
            <button
              type="button"
              aria-label="Fechar"
              onClick={() => setOpen(false)}
              className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center panel-btn text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          {showSearch && (
            <div className="relative px-5 pb-3">
              <Search className="pointer-events-none absolute left-8 top-1/2 h-4 w-4 -translate-y-[calc(50%+6px)] text-muted-foreground" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label={`Buscar em ${title}`}
                placeholder="Buscar..."
                className="h-[44px] w-full min-w-0 rounded-full border border-border bg-background pl-10 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
          )}
          <div
            role="radiogroup"
            aria-label={title}
            className="max-h-[60dvh] overflow-y-auto overscroll-contain px-3 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:pb-4"
          >
            {visible.length === 0 && (
              <p className="px-2 py-6 text-center text-sm text-muted-foreground">
                Nada encontrado.
              </p>
            )}
            {visible.map((option) => {
              const isSelected = option.value === value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex min-h-[52px] w-full min-w-0 items-center gap-3 rounded-2xl px-3 py-2 text-left transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isSelected && "bg-medal/10",
                  )}
                >
                  {option.showAvatar && <OptionAvatar option={option} />}
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        "block truncate text-sm text-foreground",
                        isSelected ? "font-bold" : "font-medium",
                      )}
                    >
                      {option.label}
                    </span>
                    {option.hint && (
                      <span className="block truncate text-xs text-muted-foreground">
                        {option.hint}
                      </span>
                    )}
                  </span>
                  <span
                    aria-hidden
                    className={cn(
                      "grid h-6 w-6 shrink-0 place-items-center rounded-full border transition-colors",
                      isSelected
                        ? "border-primary bg-medal text-medal-foreground"
                        : "border-border text-transparent",
                    )}
                  >
                    <Check className="h-4 w-4" />
                  </span>
                </button>
              );
            })}
          </div>
        </Modal>
      )}
    </span>
  );
}
