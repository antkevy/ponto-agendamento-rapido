import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

/**
 * Reveal on scroll: elemento abaixo da dobra começa invisível (só no
 * cliente) e aparece suavemente quando entra no viewport. No SSR e acima
 * da dobra renderiza totalmente visível, sem flash, sem esconder conteúdo
 * do SEO e sem re-render extra da subárvore: o estado só muda quando a
 * classe visual realmente muda (antes eram 2 renders extras por montagem,
 * o que pesava em listas/calendário a cada troca de visão).
 */
export function Reveal({
  children,
  className,
  delay = 0,
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // "armed" = confirmado abaixo da dobra, aguardando entrar no viewport.
  const [armed, setArmed] = useState(false);
  const [visible, setVisible] = useState(false);
  const armedRef = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          // Já visível na montagem: não arma nem força re-render.
          if (armedRef.current) setVisible(true);
          io.disconnect();
        } else {
          armedRef.current = true;
          setArmed(true);
        }
      },
      { threshold: 0.15, rootMargin: "0px 0px -40px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      style={{ transitionDelay: `${delay}ms` }}
      className={cn(
        "transition-all duration-700 ease-out",
        armed && !visible && "opacity-0 translate-y-5",
        className,
      )}
    >
      {children}
    </div>
  );
}
