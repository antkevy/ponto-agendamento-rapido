import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ThemeToggle } from "@/components/theme-toggle";
import { Reveal } from "@/components/reveal";
import { cn } from "@/lib/utils";
import { ZodynMascoteD, ZodynMascoteDBranco } from "@/components/zodym-mascots";
import {
  ArrowRight,
  Check,
  Sparkles,
  CalendarCheck2,
  CalendarDays,
  Users,
  Clock,
  Shield,
  Smartphone,
  MessageCircle,
  CircleCheck,
  Menu,
  Play,
  X,
} from "lucide-react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Zodyn — Agendamento online para o seu negócio" },
      {
        name: "description",
        content:
          "Organize seus clientes, horários e serviços em um único lugar. Uma plataforma minimalista, rápida e feita para profissionais como você.",
      },
      { property: "og:title", content: "Zodyn — Agendamento online simples" },
      {
        property: "og:description",
        content: "Menos mensagens no WhatsApp, mais horários preenchidos.",
      },
      { property: "og:type", content: "website" },
      { property: "og:url", content: "https://agendai-br.lovable.app/" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agendai-br.lovable.app/" }],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "Organization",
              name: "Zodyn",
              url: "https://agendai-br.lovable.app/",
              description:
                "Plataforma brasileira de agendamento online para profissionais e pequenos negócios.",
            },
            {
              "@type": "WebSite",
              name: "Zodyn",
              url: "https://agendai-br.lovable.app/",
              inLanguage: "pt-BR",
            },
          ],
        }),
      },
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: FAQ.map((f) => ({
            "@type": "Question",
            name: f.q,
            acceptedAnswer: { "@type": "Answer", text: f.a },
          })),
        }),
      },
    ],
  }),
  component: Landing,
});

const FEATURES = [
  {
    icon: CalendarDays,
    title: "Agenda inteligente",
    desc: "Horários calculados automaticamente com base na duração de cada serviço. Sem conflitos, sem confusão.",
  },
  {
    icon: Users,
    title: "Vários funcionários",
    desc: "Cadastre sua equipe com serviços e horários próprios. Cada um com sua agenda individual.",
  },
  {
    icon: Clock,
    title: "Horários flexíveis",
    desc: "Configure turnos de manhã, tarde e bloqueios personalizados para férias ou imprevistos.",
  },
  {
    icon: Smartphone,
    title: "Pensado para o celular",
    desc: "Seus clientes agendam pelo celular em segundos, sem baixar app e sem criar conta.",
  },
  {
    icon: Shield,
    title: "Sem duplicidade",
    desc: "Nosso motor de disponibilidade garante que dois clientes nunca marcarão o mesmo horário.",
  },
  {
    icon: MessageCircle,
    title: "Menos WhatsApp",
    desc: "Reduza mensagens repetidas. Compartilhe seu link e receba agendamentos 24h por dia.",
  },
];

const STEPS = [
  {
    n: "1",
    title: "Crie sua conta",
    desc: "Cadastre seu negócio, adicione seus serviços e defina seus horários em poucos minutos.",
  },
  {
    n: "2",
    title: "Compartilhe seu link",
    desc: "Envie o link da sua página no WhatsApp, Instagram ou onde seus clientes estiverem.",
  },
  {
    n: "3",
    title: "Receba agendamentos",
    desc: "Seus clientes marcam sozinhos. Você acompanha tudo pelo painel, em qualquer lugar.",
  },
];

const PLANS = [
  {
    name: "Essencial",
    price: "R$ 29,90",
    desc: "Para quem atende sozinho e quer a agenda online funcionando.",
    features: [
      "1 profissional",
      "Agendamento online 24h",
      "Página pública do seu negócio",
      "Serviços, horários e bloqueios",
      "Clientes agendam sem criar conta",
    ],
    highlight: false,
  },
  {
    name: "Profissional",
    price: "R$ 59,90",
    desc: "Para equipes que querem vender mais e acompanhar o faturamento.",
    features: [
      "Tudo do Essencial",
      "Equipe ilimitada, cada um com sua agenda",
      "Planos e produtos para vender",
      "Faturamento e relatórios",
      "Lembrete automático pro cliente",
    ],
    highlight: true,
  },
];

const FAQ = [
  {
    q: "Preciso pagar para começar?",
    a: "Não. Você testa grátis por 14 dias, sem informar cartão. Depois, escolha o plano ideal: Essencial por R$ 29,90/mês ou Profissional por R$ 59,90/mês. Cancele quando quiser.",
  },
  {
    q: "Meus clientes precisam criar conta?",
    a: "Não. Eles só precisam do link da sua página. Preenchem nome e WhatsApp para confirmar.",
  },
  {
    q: "Funciona no celular?",
    a: "Sim. A plataforma foi feita pensando primeiro no celular, tanto para você quanto para seus clientes.",
  },
  {
    q: "Posso ter vários funcionários?",
    a: "Sim. Cada funcionário tem serviços, horários e bloqueios individuais, e o cliente escolhe com quem quer marcar.",
  },
];

const CATEGORIES = [
  "Barbearia",
  "Cabeleireiro",
  "Estética",
  "Podologia",
  "Manicure",
  "Personal trainer",
  "Tatuagem",
  "Depilação",
  "Massoterapia",
  "Clínica",
];

const WEEK_DAYS = ["S", "T", "Q", "Q", "S", "S", "D"];
const WEEK_DATES = ["19", "20", "21", "22", "23", "24", "25"];
const TIME_SLOTS = ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30"];

function BookingPreview({ inModal = false }: { inModal?: boolean }) {
  return (
    <div aria-hidden="true" className="relative select-none">
      {!inModal && (
        <div className="absolute -inset-6 rounded-[3rem] bg-gradient-to-br from-accent/25 via-accent/10 to-transparent blur-3xl" />
      )}

      <div
        className={cn(
          "relative rounded-3xl border border-border bg-card shadow-2xl ring-1 ring-black/5",
          inModal ? "p-5 shadow-md" : "p-6 sm:p-7",
        )}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Terça-feira
            </p>
            <p className="mt-1 text-2xl sm:text-3xl font-black tracking-tight text-foreground">
              18 de novembro
            </p>
          </div>
          <span className="badge-pill shrink-0 text-xs">Corte + Barba · 45 min</span>
        </div>

        <div className="mt-6">
          <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] text-muted-foreground">
            {WEEK_DAYS.map((d, i) => (
              <span key={`${d}${i}`}>{d}</span>
            ))}
          </div>
          <div className="mt-1.5 grid grid-cols-7 gap-1.5">
            {WEEK_DATES.map((d, i) => (
              <span
                key={d}
                className={cn(
                  "aspect-square grid place-items-center rounded-full text-xs font-semibold",
                  i === 5
                    ? "bg-accent text-accent-foreground shadow-lg shadow-accent/30"
                    : "text-foreground",
                )}
              >
                {d}
              </span>
            ))}
          </div>
        </div>

        <div className="mt-6 grid grid-cols-3 gap-2">
          {TIME_SLOTS.map((t, i) => (
            <span
              key={t}
              className={cn(
                "rounded-xl border py-2.5 text-center text-sm font-medium",
                i === 3
                  ? "border-accent bg-accent text-accent-foreground shadow-md shadow-accent/25"
                  : "border-border text-foreground",
              )}
            >
              {t}
            </span>
          ))}
        </div>

        <div className="mt-6 rounded-xl bg-accent py-3 text-center text-sm font-bold text-accent-foreground shadow-lg shadow-accent/30">
          Confirmar 10:30
        </div>
      </div>

      {!inModal && (
        <>
          {/* floating: confirmed */}
          <div className="ui-card-glass absolute left-2 sm:-left-8 top-10 flex items-center gap-2.5 rounded-2xl px-3.5 py-2.5 motion-safe:animate-float">
            <span className="grid h-8 w-8 place-items-center rounded-full bg-success/15 text-success">
              <CircleCheck className="h-4 w-4" />
            </span>
            <span>
              <span className="block text-[11px] font-bold text-foreground leading-tight">
                Agendado
              </span>
              <span className="block text-[10px] text-muted-foreground">Hoje · 14h00 · Corte</span>
            </span>
          </div>

          {/* floating: new booking */}
          <div className="ui-card-glass absolute right-2 sm:-right-8 bottom-10 flex items-center gap-2.5 rounded-2xl px-3.5 py-2.5 motion-safe:animate-float-delay">
            <span className="grid h-8 w-8 place-items-center rounded-full bg-[#25D366]/15 text-[#25D366]">
              <MessageCircle className="h-4 w-4" />
            </span>
            <span>
              <span className="block text-[11px] font-bold text-foreground leading-tight">
                Novo agendamento
              </span>
              <span className="block text-[10px] text-muted-foreground">
                Marina · agora · 10:30
              </span>
            </span>
          </div>
        </>
      )}
    </div>
  );
}

function HeroBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 hidden lg:block overflow-hidden"
    >
      {/* Painel vinho orgânico ocupando metade direita, com recorte curvo inferior esquerdo e onda rubi */}
      <svg
        className="absolute inset-y-0 right-0 h-full w-[62%]"
        viewBox="0 0 900 800"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id="hero-wine-base" x1="0" y1="0" x2="1" y2="0.85">
            <stop offset="0" stopColor="#7C0C2C" />
            <stop offset="0.52" stopColor="#6B0924" />
            <stop offset="1" stopColor="#460517" />
          </linearGradient>
          <radialGradient id="hero-wine-glow" cx="0.28" cy="0.34" r="0.62">
            <stop offset="0" stopColor="#A6143D" stopOpacity="0.48" />
            <stop offset="1" stopColor="#5C071E" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="hero-ruby-wave" x1="0.05" y1="0.25" x2="0.88" y2="0.85">
            <stop offset="0" stopColor="#BF2348" />
            <stop offset="0.48" stopColor="#941236" />
            <stop offset="1" stopColor="#6A0924" />
          </linearGradient>
          <linearGradient id="hero-right-arc" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#A91C42" stopOpacity="0.52" />
            <stop offset="0.6" stopColor="#7F0D2D" stopOpacity="0.38" />
            <stop offset="1" stopColor="#52061B" stopOpacity="0.8" />
          </linearGradient>
          <radialGradient id="hero-dot-fade" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#FFFFFF" stopOpacity="1" />
            <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
          </radialGradient>
          <mask id="hero-dot-mask">
            <rect x="520" y="95" width="340" height="300" fill="url(#hero-dot-fade)" />
          </mask>
          <pattern id="hero-dots" width="22" height="22" patternUnits="userSpaceOnUse">
            <circle cx="3" cy="3" r="1.8" fill="#F9B8C8" fillOpacity="0.28" />
          </pattern>
        </defs>

        {/* Forma principal vinho: borda vertical exata em 50% da tela (x=174 em 62%→50%) */}
        <path
          d="M174 0 H900 V800 H110 C120 740 165 660 295 628 C210 568 174 470 174 350 V0 Z"
          fill="url(#hero-wine-base)"
        />
        {/* Brilho quente no centro-esquerdo do painel */}
        <path
          d="M174 0 H900 V800 H110 C120 740 165 660 295 628 C210 568 174 470 174 350 V0 Z"
          fill="url(#hero-wine-glow)"
        />

        {/* Arco suave mais claro vindo da direita atrás do check do mascote */}
        <path d="M900 315 C760 405 680 515 620 650 L900 660 Z" fill="url(#hero-right-arc)" />

        {/* Grande onda rubi/bordô subindo do canto inferior esquerdo até a direita */}
        <path
          d="M66 800 C92 678 212 605 385 605 C560 605 702 680 900 545 V800 H66 Z"
          fill="url(#hero-ruby-wave)"
        />

        {/* Grade sutil de pontinhos no canto superior direito */}
        <rect
          x="520"
          y="95"
          width="340"
          height="300"
          fill="url(#hero-dots)"
          mask="url(#hero-dot-mask)"
        />
      </svg>
    </div>
  );
}

function HeroMobileVisual() {
  return (
    <div
      aria-hidden="true"
      className="relative lg:hidden overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#7C0C2C] via-[#680823] to-[#460517] px-6 pt-10 pb-8 shadow-[0_24px_50px_-20px_rgba(70,5,23,0.45)]"
    >
      <div className="pointer-events-none absolute -bottom-24 -left-16 h-64 w-72 rounded-full bg-gradient-to-tr from-[#C2254A] via-[#961237] to-transparent opacity-80" />
      <div className="pointer-events-none absolute -right-12 bottom-6 h-56 w-56 rounded-full bg-[#A81A40]/40" />
      <div
        className="pointer-events-none absolute right-5 top-5 h-28 w-28 opacity-40"
        style={{
          backgroundImage: "radial-gradient(#F9B8C8 1.4px, transparent 1.4px)",
          backgroundSize: "14px 14px",
          maskImage: "radial-gradient(circle, black 30%, transparent 75%)",
        }}
      />

      <div className="relative flex justify-center">
        <ZodynMascoteDBranco className="w-[15rem] sm:w-[18rem] select-none" />
      </div>

      <div className="relative mx-auto mt-5 flex w-full max-w-sm items-center gap-3.5 rounded-[18px] bg-white px-4 py-3.5 shadow-[0_20px_40px_-14px_rgba(32,3,12,0.5)]">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#F5E6EA] text-sm font-semibold text-[#6E0B28]">
          M
        </span>
        <span className="min-w-0 flex-1 text-left">
          <span className="block text-[15px] font-bold leading-snug text-[#1A1115]">
            Horário confirmado
          </span>
          <span className="block text-[13px] leading-snug text-[#6C5F63]">Hoje, 14:30</span>
        </span>
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#840F31] text-white">
          <Check className="h-4 w-4" strokeWidth={2.75} />
        </span>
      </div>
    </div>
  );
}

function Landing() {
  const [mobileNav, setMobileNav] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  return (
    <div className="min-h-screen bg-background overflow-x-clip">
      {/* Header + Hero Split (idêntico à referência visual) */}
      <section className="relative overflow-hidden bg-[#FAF8F7] lg:min-h-[min(100svh,800px)] flex flex-col">
        <HeroBackdrop />

        {/* Header sobreposto ao split sem linha divisória */}
        <header className="relative z-30">
          <div className="mx-auto max-w-[1440px] px-5 sm:px-8 lg:px-14 xl:px-20 h-20 flex items-center justify-between">
            <Link to="/" className="flex items-center gap-2.5 shrink-0">
              <ZodynMascoteD className="w-8 h-8 sm:w-9 sm:h-9 shrink-0" />
              <span className="text-[1.35rem] sm:text-[1.5rem] font-bold tracking-[-0.025em] text-[#1A1115]">
                Zodyn
              </span>
            </Link>

            <div className="flex items-center gap-5 lg:gap-8">
              <nav className="hidden lg:flex items-center gap-8 text-[15px] font-medium text-white/90">
                <a href="#recursos" className="hover:text-white transition-colors">
                  Recursos
                </a>
                <a href="#planos" className="hover:text-white transition-colors">
                  Preços
                </a>
                <a href="#como-funciona" className="hover:text-white transition-colors">
                  Para negócios
                </a>
              </nav>

              <Link
                to="/entrar"
                className="hidden sm:inline-flex items-center justify-center rounded-full border border-[#1A1115]/20 lg:border-white/55 px-6 py-2 text-sm font-medium text-[#1A1115] lg:text-white hover:bg-[#1A1115]/5 lg:hover:bg-white/10 transition-colors"
              >
                Entrar
              </Link>

              <button
                type="button"
                className="lg:hidden min-h-[44px] min-w-[44px] grid place-items-center -mr-2 rounded-lg text-[#1A1115]/80 hover:text-[#1A1115]"
                onClick={() => setMobileNav((v) => !v)}
                aria-expanded={mobileNav}
                aria-label={mobileNav ? "Fechar menu" : "Abrir menu"}
              >
                {mobileNav ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>
            </div>
          </div>

          {/* Mobile nav panel */}
          <div
            className={cn(
              "lg:hidden overflow-y-auto scrollbar-slim border-y border-[#1A1115]/10 bg-[#FAF8F7] transition-[max-height,opacity] duration-300 ease-in-out",
              mobileNav
                ? "max-h-[min(75vh,26rem)] opacity-100"
                : "max-h-0 opacity-0 pointer-events-none",
            )}
          >
            <nav className="flex flex-col px-5 sm:px-8 py-4 gap-1">
              <a
                href="#recursos"
                className="min-h-[44px] flex items-center rounded-lg px-3 text-sm font-medium text-[#4E4447] hover:text-[#1A1115] hover:bg-[#1A1115]/5 transition-colors"
                onClick={() => setMobileNav(false)}
              >
                Recursos
              </a>
              <a
                href="#planos"
                className="min-h-[44px] flex items-center rounded-lg px-3 text-sm font-medium text-[#4E4447] hover:text-[#1A1115] hover:bg-[#1A1115]/5 transition-colors"
                onClick={() => setMobileNav(false)}
              >
                Preços
              </a>
              <a
                href="#como-funciona"
                className="min-h-[44px] flex items-center rounded-lg px-3 text-sm font-medium text-[#4E4447] hover:text-[#1A1115] hover:bg-[#1A1115]/5 transition-colors"
                onClick={() => setMobileNav(false)}
              >
                Para negócios
              </a>
              <div className="my-1 border-t border-[#1A1115]/10" />
              <Link
                to="/entrar"
                className="min-h-[44px] flex items-center rounded-lg px-3 text-sm font-medium text-[#4E4447] hover:text-[#1A1115] hover:bg-[#1A1115]/5 transition-colors"
                onClick={() => setMobileNav(false)}
              >
                Entrar
              </Link>
              <Link
                to="/cadastrar"
                className="mt-1 inline-flex min-h-[48px] items-center justify-center rounded-full bg-[#7F0D2D] px-6 text-sm font-semibold text-white hover:bg-[#690A24] transition-colors"
                onClick={() => setMobileNav(false)}
              >
                Começar grátis
              </Link>
            </nav>
          </div>
        </header>

        {/* Conteúdo principal do Hero */}
        <div className="relative z-10 flex-1 mx-auto w-full max-w-[1440px] px-5 sm:px-8 lg:px-14 xl:px-20 pt-8 pb-12 sm:pt-12 sm:pb-16 lg:py-12 grid gap-10 lg:gap-6 lg:grid-cols-2 lg:items-center">
          {/* Coluna esquerda: texto e CTAs */}
          <div className="text-left lg:pr-8">
            <p className="animate-fade-in-up inline-flex items-center gap-3.5 text-[11px] sm:text-xs font-semibold uppercase tracking-[0.16em] text-[#8E1837]">
              Agendamento para o Brasil
              <span aria-hidden="true" className="h-px w-8 bg-[#8E1837]/35" />
            </p>

            <h1 className="mt-5 sm:mt-6 text-[2.45rem] leading-[1.06] sm:text-[3.35rem] lg:text-[3.1rem] xl:text-[3.6rem] 2xl:text-[4.1rem] font-sans font-bold tracking-[-0.032em] text-[#170F12]">
              Sua agenda,
              <br />
              <span className="lg:whitespace-nowrap">sem complicação.</span>
            </h1>

            <p className="mt-5 sm:mt-7 text-[1.05rem] sm:text-[1.125rem] leading-[1.58] text-[#4E4447]">
              Agende, confirme e lembre seus
              <br className="hidden sm:block" /> clientes automaticamente.
              <br className="hidden sm:block" /> Mais tempo para o que importa.
            </p>

            <div className="mt-8 sm:mt-9 flex flex-col sm:flex-row sm:items-center gap-3.5">
              <Link
                to="/cadastrar"
                className="inline-flex h-12 sm:h-[52px] items-center justify-center gap-2.5 rounded-full bg-[#7F0D2D] px-7 sm:px-8 text-[15px] font-semibold text-white shadow-[0_10px_22px_-10px_rgba(127,13,45,0.65)] transition-all hover:bg-[#680A24] active:scale-[0.98]"
              >
                Começar grátis
                <ArrowRight className="h-4 w-4" strokeWidth={2.25} />
              </Link>
              <button
                type="button"
                onClick={() => setDemoOpen(true)}
                className="inline-flex h-12 sm:h-[52px] items-center justify-center gap-2.5 rounded-full border border-[#7F0D2D]/45 bg-transparent px-7 sm:px-8 text-[15px] font-semibold text-[#1C1215] transition-all hover:bg-[#7F0D2D]/5 active:scale-[0.98]"
              >
                Ver demonstração
                <Play className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
            </div>

            <ul className="mt-8 sm:mt-10 flex flex-wrap items-center gap-x-6 gap-y-2.5 text-[13px] text-[#5C5155]">
              {["Grátis por 14 dias", "Sem cartão", "Suporte em português"].map((item) => (
                <li key={item} className="inline-flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-[#8E1837]" strokeWidth={2.75} />
                  {item}
                </li>
              ))}
            </ul>
          </div>

          {/* Coluna direita desktop: mascote branco 3D + card flutuante */}
          <div
            aria-hidden="true"
            className="hidden lg:flex flex-col items-center justify-center relative lg:pl-10 xl:pl-16"
          >
            <div className="relative w-full max-w-[30rem] flex flex-col items-center">
              <ZodynMascoteDBranco className="w-[21rem] xl:w-[24.5rem] select-none translate-x-2" />

              {/* Card branco "Horário confirmado" */}
              <div className="relative -mt-1 xl:mt-1 self-end mr-0 xl:-mr-4 flex w-full max-w-[23.5rem] items-center gap-4 rounded-[18px] bg-white px-5 py-4 shadow-[0_26px_54px_-16px_rgba(34,3,13,0.5)]">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#F5E6EA] text-[15px] font-semibold text-[#6E0B28]">
                  M
                </span>
                <span className="min-w-0 flex-1 text-left">
                  <span className="block text-[15px] font-bold leading-snug text-[#1A1115]">
                    Horário confirmado
                  </span>
                  <span className="block text-[13.5px] leading-snug text-[#6C5F63]">
                    Hoje, 14:30
                  </span>
                </span>
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#840F31] text-white">
                  <Check className="h-4 w-4" strokeWidth={2.75} />
                </span>
              </div>
            </div>
          </div>

          {/* Visual mobile/tablet */}
          <HeroMobileVisual />
        </div>
      </section>

      {/* Modal de demonstração */}
      {demoOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Demonstração da agenda Zodyn"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4"
          onClick={() => setDemoOpen(false)}
        >
          <div
            className="relative w-full max-w-md rounded-3xl bg-background p-6 sm:p-8 shadow-2xl border border-border"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setDemoOpen(false)}
              aria-label="Fechar demonstração"
              className="absolute right-4 top-4 grid h-9 w-9 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#8E1837]">
              Prévia da agenda
            </p>
            <h2 className="mt-1.5 text-xl font-bold tracking-tight text-foreground">
              Assim seus clientes agendam
            </h2>
            <div className="mt-6">
              <BookingPreview inModal />
            </div>
            <Link
              to="/cadastrar"
              onClick={() => setDemoOpen(false)}
              className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#7F0D2D] px-6 text-sm font-semibold text-white hover:bg-[#680A24] transition-colors"
            >
              Criar minha agenda grátis
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      )}

      {/* Categories marquee */}
      <section className="border-y border-border bg-card/60">
        <div className="relative overflow-hidden py-5 [mask-image:linear-gradient(90deg,transparent,black_15%,black_85%,transparent)]">
          <div className="flex w-max items-center gap-8 whitespace-nowrap motion-safe:animate-marquee text-sm font-medium text-muted-foreground">
            {[...CATEGORIES, ...CATEGORIES].map((c, i) => (
              <span key={i} className="inline-flex items-center gap-8">
                {c}
                <Sparkles className="h-3.5 w-3.5 text-accent/40" />
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Stats */}
      <section className="border-b border-border bg-background">
        <div className="max-w-5xl mx-auto px-5 sm:px-8 py-8 sm:py-10 grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-6 sm:gap-6 text-center">
          {[
            ["+2 mil", "Profissionais"],
            ["+80 mil", "Agendamentos"],
            ["+15 mil", "Clientes atendidos"],
            ["24h", "Sua agenda online"],
          ].map(([n, l]) => (
            <div key={l}>
              <p className="text-2xl sm:text-3xl font-black tracking-tight text-foreground">{n}</p>
              <p className="text-xs sm:text-sm text-muted-foreground mt-1">{l}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Features */}
      <section id="recursos" className="py-14 sm:py-28">
        <div className="max-w-6xl mx-auto px-5 sm:px-8">
          <Reveal>
            <div className="max-w-2xl">
              <span className="badge-pill text-xs">
                <Sparkles className="h-3.5 w-3.5 text-accent" />
                <span className="font-semibold uppercase tracking-widest text-muted-foreground">
                  Recursos
                </span>
              </span>
              <h2 className="mt-5 text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-foreground">
                Tudo que você precisa para <span className="ui-accent-text">lotar sua agenda.</span>
              </h2>
              <p className="mt-4 text-muted-foreground text-lg">
                Uma plataforma pensada para quem vive de agenda cheia — sem complicar.
              </p>
            </div>
          </Reveal>
          <div className="mt-8 sm:mt-12 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3">
            {FEATURES.map(({ icon: Icon, title, desc }, i) => (
              <Reveal key={title} delay={(i % 3) * 90}>
                <div className="group relative h-full overflow-hidden card-elevated p-5 sm:p-6 transition-all duration-300 hover:-translate-y-1 hover:shadow-xl active:scale-[0.985]">
                  <span
                    className="pointer-events-none absolute -top-16 -right-16 h-40 w-40 rounded-full opacity-0 blur-3xl transition-opacity duration-500 group-hover:opacity-100"
                    style={{ background: "oklch(0.145 0 0 / 0.08)" }}
                  />
                  <span className="pointer-events-none absolute inset-x-0 top-0 h-px scale-x-0 bg-gradient-to-r from-transparent via-accent to-transparent transition-transform duration-500 group-hover:scale-x-100" />
                  <div className="relative flex items-start justify-between">
                    <div
                      className="w-12 h-12 rounded-2xl grid place-items-center ring-1 ring-inset ring-border/60 transition-transform duration-300 group-hover:scale-105"
                      style={{
                        backgroundImage:
                          "linear-gradient(135deg, oklch(0.97 0 0), oklch(0.922 0 0))",
                      }}
                    >
                      <Icon
                        className="h-5 w-5"
                        style={{ color: "oklch(0.145 0 0)" }}
                        strokeWidth={2.25}
                      />
                    </div>
                    <span className="text-xs font-black tabular-nums text-muted-foreground/40">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                  </div>
                  <h3 className="relative mt-5 text-lg font-bold tracking-tight text-foreground">
                    {title}
                  </h3>
                  <p className="relative mt-2 text-sm text-muted-foreground leading-relaxed">
                    {desc}
                  </p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section id="como-funciona" className="py-14 sm:py-28 bg-section-soft">
        <div className="max-w-5xl mx-auto px-5 sm:px-8 text-center">
          <Reveal>
            <span className="badge-pill text-xs">
              <CalendarCheck2 className="h-3.5 w-3.5 text-accent" />
              <span className="font-semibold uppercase tracking-widest text-muted-foreground">
                Como funciona
              </span>
            </span>
            <h2 className="mt-5 text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-foreground">
              Comece em <span className="ui-accent-text">3 passos.</span>
            </h2>
            <p className="mt-4 text-muted-foreground text-lg max-w-lg mx-auto">
              Do cadastro ao primeiro cliente marcado em menos de cinco minutos.
            </p>
          </Reveal>
          <div className="relative mt-8 sm:mt-14 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-5 md:grid-cols-3 text-left">
            <div className="hidden md:block absolute top-16 left-[16%] right-[16%] border-t-2 border-dashed border-border" />
            {STEPS.map(({ n, title, desc }, i) => (
              <Reveal key={n} delay={i * 110}>
                <div className="group relative h-full card-elevated p-5 sm:p-6 transition-all duration-300 hover:-translate-y-1 hover:shadow-xl active:scale-[0.985]">
                  <div className="flex items-center gap-3">
                    <div
                      className="w-12 h-12 rounded-full grid place-items-center text-white font-black text-lg shadow-md ring-4 ring-background transition-transform duration-300 group-hover:scale-105"
                      style={{
                        backgroundImage:
                          "linear-gradient(180deg, var(--primary), color-mix(in srgb, var(--primary) 55%, black))",
                      }}
                    >
                      {n}
                    </div>
                    {i < STEPS.length - 1 && (
                      <ArrowRight className="hidden md:block h-4 w-4 text-muted-foreground/40 transition-transform duration-300 group-hover:translate-x-1" />
                    )}
                  </div>
                  <h3 className="mt-5 text-xl font-bold tracking-tight text-foreground">{title}</h3>
                  <p className="mt-2 text-muted-foreground leading-relaxed">{desc}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Plans */}
      <section id="planos" className="py-14 sm:py-28">
        <div className="max-w-5xl mx-auto px-5 sm:px-8">
          <Reveal>
            <div className="text-center">
              <span className="badge-pill text-xs">
                <Sparkles className="h-3.5 w-3.5 text-accent" />
                <span className="font-semibold uppercase tracking-widest text-muted-foreground">
                  Planos
                </span>
              </span>
              <h2 className="mt-5 text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-foreground">
                Preço simples, <span className="ui-accent-text">sem surpresa.</span>
              </h2>
              <p className="mt-4 text-muted-foreground text-lg max-w-lg mx-auto">
                Teste grátis por 14 dias, sem cartão. Depois escolha o plano do tamanho do seu
                negócio.
              </p>
            </div>
          </Reveal>
          <div className="mt-8 sm:mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 items-stretch max-w-3xl mx-auto">
            {PLANS.map((plan, i) => (
              <Reveal key={plan.name} delay={i * 110}>
                <div
                  className={cn(
                    "relative flex h-full flex-col card-elevated p-6 sm:p-8 transition-all duration-300 hover:-translate-y-1 hover:shadow-xl",
                    plan.highlight && "overflow-visible ring-2 ring-foreground",
                  )}
                >
                  {plan.highlight && (
                    <span className="absolute -top-3 right-6 rounded-full bg-foreground px-3 py-1 text-[11px] font-bold uppercase tracking-widest text-background">
                      Mais escolhido
                    </span>
                  )}
                  <h3 className="text-lg font-bold tracking-tight text-foreground">{plan.name}</h3>
                  <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                    {plan.desc}
                  </p>
                  <p className="mt-5 sm:mt-6 flex flex-wrap items-baseline gap-x-1.5">
                    <span className="text-[2rem] leading-none whitespace-nowrap sm:text-5xl font-black tracking-tight text-foreground">
                      {plan.price}
                    </span>
                    <span className="text-sm font-medium text-muted-foreground">/mês</span>
                  </p>
                  <ul className="mt-6 space-y-3 text-sm text-foreground">
                    {plan.features.map((feature) => (
                      <li key={feature} className="flex items-start gap-2.5">
                        <Check
                          className="mt-0.5 h-4 w-4 shrink-0"
                          style={{ color: "oklch(0.6 0.15 155)" }}
                          strokeWidth={3}
                        />
                        {feature}
                      </li>
                    ))}
                  </ul>
                  <Link
                    to="/cadastrar"
                    className={cn(
                      "mt-8 inline-flex min-h-[48px] w-full min-w-0 items-center justify-center gap-2 px-3 text-[13px] sm:px-4 sm:text-sm text-center",
                      plan.highlight ? "btn-gradient" : "btn-pill-outline",
                    )}
                  >
                    Começar 14 dias grátis
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </div>
              </Reveal>
            ))}
          </div>
          <Reveal>
            <ul className="mt-8 flex flex-col sm:flex-row sm:flex-wrap items-center justify-center gap-x-8 gap-y-2 sm:gap-y-3 text-sm text-muted-foreground">
              {["14 dias grátis sem cartão", "Cancele quando quiser", "Suporte em português"].map(
                (item) => (
                  <li key={item} className="inline-flex items-center gap-2">
                    <Check
                      className="h-4 w-4"
                      style={{ color: "oklch(0.6 0.15 155)" }}
                      strokeWidth={3}
                    />
                    {item}
                  </li>
                ),
              )}
            </ul>
          </Reveal>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="py-14 sm:py-28 bg-section-soft-reverse">
        <div className="max-w-3xl mx-auto px-5 sm:px-8">
          <Reveal>
            <div className="text-center">
              <span className="badge-pill text-xs">
                <MessageCircle className="h-3.5 w-3.5 text-accent" />
                <span className="font-semibold uppercase tracking-widest text-muted-foreground">
                  Perguntas frequentes
                </span>
              </span>
              <h2 className="mt-5 text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-foreground">
                Tudo claro <span className="ui-accent-text">antes de começar.</span>
              </h2>
            </div>
          </Reveal>
          <div className="mt-10 space-y-3">
            {FAQ.map((f, i) => (
              <Reveal key={f.q} delay={i * 60}>
                <details className="card-elevated group overflow-hidden p-0 transition-all duration-300 hover:shadow-lg open:shadow-lg">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 p-5 font-semibold text-foreground transition-colors group-hover:text-accent">
                    <span className="flex items-center gap-3">
                      <span className="h-6 w-1 rounded-full bg-border transition-colors group-open:bg-accent" />
                      {f.q}
                    </span>
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-border text-lg leading-none text-muted-foreground transition-all duration-300 group-open:rotate-45 group-open:border-accent group-open:bg-accent group-open:text-accent-foreground">
                      +
                    </span>
                  </summary>
                  <p className="px-5 pb-5 pl-9 text-muted-foreground leading-relaxed">{f.a}</p>
                </details>
              </Reveal>
            ))}
          </div>
          <Reveal>
            <p className="mt-8 text-center text-sm text-muted-foreground">
              Ainda com dúvidas?{" "}
              <Link
                to="/cadastrar"
                className="font-semibold text-foreground underline underline-offset-4"
              >
                Crie sua conta e teste grátis
              </Link>
              .
            </p>
          </Reveal>
        </div>
      </section>

      {/* Final CTA */}
      <section className="py-14 sm:py-24">
        <div className="max-w-4xl mx-auto px-5 sm:px-8">
          <Reveal>
            <div
              className="relative overflow-hidden rounded-3xl p-7 sm:p-16 text-center text-white shadow-2xl"
              style={{
                backgroundImage:
                  "linear-gradient(135deg, var(--primary), color-mix(in srgb, var(--primary) 45%, black))",
              }}
            >
              <span className="pointer-events-none absolute -top-24 -left-16 h-64 w-64 rounded-full bg-white/15 blur-3xl" />
              <span className="pointer-events-none absolute -bottom-24 -right-10 h-64 w-64 rounded-full bg-white/10 blur-3xl" />

              <div className="relative">
                <span className="inline-flex items-center gap-2 rounded-full bg-white/15 px-4 py-1.5 text-xs font-semibold uppercase tracking-widest ring-1 ring-inset ring-white/25">
                  <Sparkles className="h-3.5 w-3.5" />
                  Comece hoje
                </span>
                <h2 className="mt-6 text-3xl sm:text-5xl font-black tracking-tight leading-tight">
                  Pronto para uma agenda que trabalha por você?
                </h2>
                <p className="mt-4 text-white/85 text-lg max-w-xl mx-auto">
                  Crie sua conta em menos de dois minutos e compartilhe seu link ainda hoje.
                </p>
                <div className="mt-8 flex flex-col sm:flex-row gap-3 items-center justify-center">
                  <Link
                    to="/cadastrar"
                    className="group inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-full bg-white px-7 py-3.5 font-semibold text-primary shadow-lg transition-all hover:bg-white/95 hover:text-primary hover:shadow-xl active:scale-[0.98]"
                  >
                    Criar minha conta grátis
                    <ArrowRight className="h-5 w-5 transition-transform group-hover:translate-x-1" />
                  </Link>
                  <Link
                    to="/meus-agendamentos"
                    search={{ pro: undefined }}
                    className="inline-flex items-center rounded-full px-5 py-3 text-sm text-white/90 ring-1 ring-inset ring-white/25 transition-colors hover:bg-white/10 hover:text-white"
                  >
                    Sou cliente, quero consultar meu agendamento
                  </Link>
                </div>
                <ul className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-white/80">
                  {["Sem cartão de crédito", "Cancele quando quiser", "Suporte em português"].map(
                    (item) => (
                      <li key={item} className="inline-flex items-center gap-2">
                        <Check className="h-4 w-4" strokeWidth={3} />
                        {item}
                      </li>
                    ),
                  )}
                </ul>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      <footer className="border-t border-border">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 py-8 flex flex-col sm:flex-row items-center justify-between gap-3 text-sm text-muted-foreground">
          <span className="flex items-center gap-2">
            <ZodynMascoteD className="w-8 shrink-0" />
            <span className="font-bold text-foreground text-base">Zodyn</span>
          </span>
          <span className="flex items-center gap-5">
            <a href="/termos" className="ui-link">
              Termos de Uso
            </a>
            <a href="/privacidade" className="ui-link">
              Privacidade
            </a>
            <ThemeToggle />
          </span>
          <span>© {new Date().getFullYear()} — feito com carinho no Brasil.</span>
        </div>
      </footer>
    </div>
  );
}
