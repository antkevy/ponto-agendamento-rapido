import { Link } from "@tanstack/react-router";
import { BrandLogo } from "@/components/brand-logo";

export interface LegalSection {
  id?: string;
  title: string;
  paragraphs: string[];
}

export const LEGAL_UPDATED_AT = "24 de dezembro de 2026";
export const LEGAL_VERSION = "2026-12-24";

export function LegalPage({
  title,
  intro,
  sections,
  otherLabel,
  otherTo,
}: {
  title: string;
  intro: string;
  sections: LegalSection[];
  otherLabel: string;
  otherTo: "/termos" | "/privacidade";
}) {
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-5 py-4 sm:px-8">
          <BrandLogo to="/" />
          <Link to={otherTo} className="ui-link text-sm font-semibold">
            {otherLabel}
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-5 py-10 sm:px-8 sm:py-14">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          Última atualização: {LEGAL_UPDATED_AT} · Versão {LEGAL_VERSION}
        </p>
        <p className="mt-6 leading-relaxed text-muted-foreground">{intro}</p>
        <nav aria-label="Índice" className="mt-8 rounded-2xl border border-border p-5">
          <p className="text-sm font-bold">Neste documento</p>
          <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm">
            {sections.map((s) => (
              <li key={s.title}>
                {s.id ? (
                  <a href={`#${s.id}`} className="ui-link">
                    {s.title}
                  </a>
                ) : (
                  s.title
                )}
              </li>
            ))}
          </ol>
        </nav>
        {sections.map((s, i) => (
          <section key={s.title} id={s.id} className="mt-10 scroll-mt-24">
            <h2 className="text-xl font-bold tracking-tight">
              {i + 1}. {s.title}
            </h2>
            {s.paragraphs.map((p) => (
              <p key={p.slice(0, 48)} className="mt-3 leading-relaxed text-muted-foreground">
                {p}
              </p>
            ))}
          </section>
        ))}
        <p className="mt-12 rounded-2xl border border-border p-5 text-sm leading-relaxed text-muted-foreground">
          Dúvidas sobre este documento podem ser enviadas pelos canais oficiais de suporte do
          Agendaí informados no site e no painel da sua conta.
        </p>
      </main>
      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-3xl flex-col items-center justify-between gap-3 px-5 py-8 text-sm text-muted-foreground sm:flex-row sm:px-8">
          <span className="font-bold text-foreground">Agendaí</span>
          <span className="flex gap-5">
            <Link to="/termos" className="ui-link">
              Termos de Uso
            </Link>
            <Link to="/privacidade" className="ui-link">
              Privacidade
            </Link>
          </span>
        </div>
      </footer>
    </div>
  );
}
