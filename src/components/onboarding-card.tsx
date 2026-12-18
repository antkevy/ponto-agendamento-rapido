import { Link } from "@tanstack/react-router";
import { ArrowRight, Sparkles } from "lucide-react";

export function OnboardingCard() {
  return (
    <div className="card-elevated p-6 max-w-lg animate-fade-in-up">
      <span className="ui-icon-bubble h-12 w-12 grid place-items-center rounded-2xl">
        <Sparkles className="h-5 w-5" />
      </span>
      <h2 className="text-2xl font-black tracking-tight text-foreground mt-3">
        Vamos configurar seu negócio
      </h2>
      <p className="text-sm text-muted-foreground mt-1 leading-relaxed">
        Um guia rápido em 6 passos: identidade, contato, serviços, produtos e horários. Você pode
        pular etapas e completar depois.
      </p>
      <Link to="/onboarding" className="btn-brand inline-flex items-center gap-2 mt-5">
        Começar configuração <ArrowRight className="h-4 w-4" />
      </Link>
    </div>
  );
}
