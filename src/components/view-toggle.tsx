import { useEffect } from "react";
import { CalendarRange, LayoutGrid, List } from "lucide-react";
import { CATALOG_VIEWS, type ViewMode } from "@/lib/view-modes";

const ALL_BUTTONS: { mode: ViewMode; icon: React.ReactNode; label: string }[] = [
  { mode: "list", icon: <List className="h-4 w-4" />, label: "Lista" },
  { mode: "grid", icon: <LayoutGrid className="h-4 w-4" />, label: "Grade" },
  { mode: "calendar", icon: <CalendarRange className="h-4 w-4" />, label: "Semana" },
];

export function ViewToggle({
  value,
  onChange,
  availableViews = CATALOG_VIEWS,
}: {
  value: ViewMode;
  onChange: (v: ViewMode) => void;
  availableViews?: ViewMode[];
}) {
  const fallback = availableViews[0] ?? "list";

  useEffect(() => {
    if (availableViews.length > 0 && !availableViews.includes(value)) {
      onChange(fallback);
    }
  }, [value, availableViews, onChange, fallback]);

  const buttons = ALL_BUTTONS.filter((b) => availableViews.includes(b.mode));
  const active = availableViews.includes(value) ? value : fallback;

  return (
    <div className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-border bg-card p-1 shadow-[var(--shadow-card)]">
      {buttons.map((b) => (
        <button
          key={b.mode}
          type="button"
          onClick={() => onChange(b.mode)}
          aria-label={`Visualizar em ${b.label}`}
          title={b.label}
          aria-pressed={active === b.mode}
          data-selected={active === b.mode || undefined}
          className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center gap-1.5 rounded-full px-2.5 text-sm font-semibold text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[selected]:bg-medal data-[selected]:text-medal-foreground data-[selected]:hover:text-medal-foreground sm:px-3"
        >
          {b.icon}
          <span className="hidden min-[420px]:inline">{b.label}</span>
        </button>
      ))}
    </div>
  );
}
