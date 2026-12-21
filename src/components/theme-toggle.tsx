import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/hooks/use-theme";

export function ThemeToggle({ className = "" }: { className?: string }) {
  const { theme, toggle } = useTheme();
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={theme === "dark" ? "Ativar tema claro" : "Ativar tema escuro"}
      title={theme === "dark" ? "Tema claro" : "Tema escuro"}
      className={`box-border flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border bg-card p-0 text-foreground transition-colors hover:bg-muted ${className}`}
    >
      {theme === "dark" ? (
        <Sun className="block h-5 w-5 shrink-0" />
      ) : (
        <Moon className="block h-5 w-5 shrink-0" />
      )}
    </button>
  );
}
