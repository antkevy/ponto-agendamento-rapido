import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import {
  PALETTES,
  setPalette,
  storedPalette,
  type PaletteId,
} from "@/lib/palette";

function usePalette() {
  const [palette, setLocal] = useState<PaletteId>("preto-branco");
  useEffect(() => {
    const sync = () => setLocal(storedPalette());
    sync();
    window.addEventListener("agendai-palette-change", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("agendai-palette-change", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return { palette, choose: setPalette };
}

/** Grade de paletas para Configurações > Aparência. */
export function PalettePicker() {
  const { palette, choose } = usePalette();
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {PALETTES.map((p) => {
        const selected = palette === p.id;
        return (
          <button
            key={p.id}
            type="button"
            onClick={() => choose(p.id)}
            data-selected={selected || undefined}
            aria-pressed={selected}
            className="flex min-h-[56px] min-w-0 items-center gap-3 rounded-2xl border border-border p-2.5 text-left transition-colors duration-150 hover:bg-[var(--hover-color)] data-[selected]:border-accent data-[selected]:ring-2 data-[selected]:ring-accent/30"
          >
            <span
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-border"
              style={{
                background: `linear-gradient(135deg, ${p.swatch} 50%, ${p.darkSwatch} 50%)`,
              }}
            >
              {selected && (
                <Check className="h-4 w-4 text-white mix-blend-difference" />
              )}
            </span>
            <span className="min-w-0 flex-1 break-words text-sm font-medium leading-snug">
              {p.name}
            </span>
            {selected && <Check className="h-4 w-4 shrink-0 ui-accent-text" />}
          </button>
        );
      })}
    </div>
  );
}

/** Seletor compacto da landing (cabeçalho). */
export function PaletteSelect() {
  const { palette, choose } = usePalette();
  return (
    <select
      aria-label="Paleta de cores"
      value={palette}
      onChange={(e) => choose(e.target.value as PaletteId)}
      className="h-11 max-w-[7.5rem] shrink-0 rounded-full border border-border bg-card px-2 text-xs font-medium text-foreground sm:max-w-[10rem] sm:text-sm"
    >
      {PALETTES.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
}
