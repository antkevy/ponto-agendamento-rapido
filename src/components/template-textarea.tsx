import { useRef } from "react";

/* Textarea de template com variáveis fechadas ({nome}, [nome]) em verde,
   sinalizando que estão certas. Textarea não colore trecho: o texto real
   fica transparente sobre uma camada idêntica com os destaques, rolagem
   sincronizada. Variável sem fechar fica no texto normal. */
export function highlightTemplate(text: string) {
  const parts = text.split(/(\{[^{}\n]+\}|\[[^\[\]\n]+\])/g);
  return parts.map((part, i) =>
    /^(?:\{[^{}\n]+\}|\[[^\[\]\n]+\])$/.test(part) ? (
      <mark
        key={i}
        className="rounded bg-emerald-500/20 px-0.5 font-semibold text-emerald-700 dark:text-emerald-300"
      >
        {part}
      </mark>
    ) : (
      <span key={i}>{part}</span>
    ),
  );
}

export function TemplateTextarea({
  value,
  onChange,
  placeholder,
  rows = 4,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
}) {
  const backdropRef = useRef<HTMLDivElement>(null);
  const textCls = "px-4 py-3 font-[inherit] text-base leading-6 sm:text-sm";
  return (
    <span className="relative mt-1 block min-w-0">
      <span
        ref={backdropRef}
        aria-hidden
        className={`pointer-events-none absolute inset-0 overflow-hidden rounded-2xl border border-border bg-background ${textCls}`}
      >
        <span className="block whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
          {value ? (
            highlightTemplate(value)
          ) : (
            <span className="text-muted-foreground">{highlightTemplate(placeholder ?? "")}</span>
          )}
          {"\n"}
        </span>
      </span>
      <textarea
        rows={rows}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onScroll={(e) => {
          const b = backdropRef.current;
          if (b) {
            b.scrollTop = e.currentTarget.scrollTop;
            b.scrollLeft = e.currentTarget.scrollLeft;
          }
        }}
        placeholder={placeholder}
        className={`relative block min-h-[188px] w-full min-w-0 resize-y box-border sm:min-h-[128px] rounded-2xl border border-transparent bg-transparent text-transparent caret-foreground outline-none transition-colors placeholder:text-transparent selection:bg-emerald-500/30 focus-visible:ring-2 focus-visible:ring-ring ${textCls}`}
      />
    </span>
  );
}
