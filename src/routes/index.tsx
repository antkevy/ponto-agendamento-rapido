import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ThemeToggle } from "@/components/theme-toggle";
import { Reveal } from "@/components/reveal";
import { cn } from "@/lib/utils";
import {
  ArrowRight,
  Check,
  Sparkles,
  CalendarCheck2,
  CalendarDays,
  Users,
  Menu,
  Play,
  X,
  Store,
  Link2,
  Bell,
  Globe,
  CreditCard,
  MapPin,
  Crown,
  Star,
  Plus,
  Minus,
  ShieldCheck,
  RotateCcw,
  BarChart3,
  Headphones,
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
      { property: "og:url", content: "https://zodyn.lovable.app/" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://zodyn.lovable.app/" }],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "Organization",
              name: "Zodyn",
              url: "https://zodyn.lovable.app/",
              description:
                "Plataforma brasileira de agendamento online para profissionais e pequenos negócios.",
            },
            {
              "@type": "WebSite",
              name: "Zodyn",
              url: "https://zodyn.lovable.app/",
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
    desc: "Organize horários, bloqueios e disponibilidade em um só lugar.",
  },
  {
    icon: Users,
    title: "Vários funcionários",
    desc: "Cada profissional com sua própria agenda e link de agendamento.",
  },
  {
    icon: Globe,
    title: "Página pública",
    desc: "Seu link de agendamento pronto para compartilhar onde quiser.",
  },
  {
    icon: CreditCard,
    title: "Pagamento Pix",
    desc: "Receba sinal e confirme pagamentos via Pix com praticidade.",
  },
  {
    icon: Bell,
    title: "Lembrete automático",
    desc: "No plano Profissional: reduza faltas com lembrete automático pro cliente antes do horário.",
  },
  {
    icon: BarChart3,
    title: "Faturamento",
    desc: "Acompanhe seus ganhos e relatórios em tempo real.",
  },
];

const STEPS = [
  {
    n: "1",
    icon: Store,
    title: "Cadastre seu negócio",
    desc: "Configure horários, serviços e duração em poucos minutos.",
    chips: ["Serviços", "Horários", "Equipe"],
  },
  {
    n: "2",
    icon: Link2,
    title: "Compartilhe seu link",
    desc: "Envie para seus clientes pelo WhatsApp, Instagram ou onde quiser.",
    chips: [],
  },
  {
    n: "3",
    icon: CalendarCheck2,
    title: "Receba agendamentos",
    desc: "Confirmação automática do agendamento, sem você precisar fazer nada.",
    chips: ["Confirmação automática"],
  },
];

const PLANS = [
  {
    name: "Essencial",
    price: "R$ 27,90",
    desc: "Para quem está começando",
    features: [
      "Funcionários ilimitados",
      "Agendamento online 24h",
      "Página pública do seu negócio",
      "Serviços, horários e bloqueios",
      "Planos e produtos para vender",
      "Faturamento e relatórios",
    ],
    highlight: false,
  },
  {
    name: "Profissional",
    price: "R$ 59,90",
    desc: "Para quem quer crescer",
    features: [
      "Tudo do plano Essencial",
      "Confirmação automática no celular do cliente",
      "Lembrete automático antes do horário",
    ],
    highlight: true,
  },
];

const FAQ = [
  {
    q: "Como o Zodyn funciona?",
    a: "Você cria sua agenda, define seus horários e serviços, e compartilha seu link de agendamento. Seus clientes escolhem o melhor horário e você recebe a confirmação automaticamente.",
  },
  {
    q: "Como funciona o período grátis?",
    a: "Você testa grátis por 14 dias, com os recursos do plano escolhido. Depois, continue no Essencial por R$ 27,90/mês ou no Profissional por R$ 59,90/mês.",
  },
  {
    q: "Meus clientes precisam criar conta?",
    a: "Não. Eles só precisam do link da sua página. Preenchem nome e WhatsApp para confirmar.",
  },
  {
    q: "Meus clientes recebem lembretes automáticos?",
    a: "Sim, no plano Profissional: confirmação ao agendar e lembrete automático antes do horário, direto no celular do cliente.",
  },
  {
    q: "Posso usar no celular e no computador?",
    a: "Sim. A plataforma foi feita pensando primeiro no celular, tanto para você quanto para seus clientes, e funciona igual no computador.",
  },
  {
    q: "Posso cancelar quando quiser?",
    a: "Sim, sem multa e sem fidelidade. Você cancela em poucos cliques e mantém o acesso até o fim do período pago.",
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

// Mockup fiel à página pública real (/p/:slug): cabeçalho do negócio com
// "Ver localização", escolha de serviços, profissional, data e horário.
function BookingPreview({ inModal = false }: { inModal?: boolean }) {
  const days = [
    ["SEG", "12"],
    ["TER", "13"],
    ["QUA", "14"],
    ["QUI", "15"],
  ];
  const times = ["09:00", "09:30", "10:00", "10:30"];
  return (
    <div aria-hidden="true" className="relative select-none text-left">
      <div
        className={cn(
          "relative rounded-[1.75rem] border border-[#8E1837]/10 bg-white shadow-[0_30px_60px_-25px_rgba(110,11,40,0.35)]",
          inModal ? "p-4 sm:p-5" : "p-4 sm:p-6",
        )}
      >
        {/* Cabeçalho do negócio, como na página pública */}
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#7F0D2D] text-sm font-bold text-white">
            B
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-bold text-[#1A1115]">Sua Loja</span>
            <span className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-[#8E1837]">
              <MapPin className="h-3.5 w-3.5" /> Ver localização
            </span>
          </span>
          <span className="rounded-full bg-[#F7E8EC] px-2.5 py-1 text-[11px] font-semibold text-[#8E1837]">
            Aberto
          </span>
        </div>

        <p className="mt-5 text-sm font-bold text-[#1A1115]">Escolha os serviços</p>
        <div className="mt-2.5 space-y-2">
          <div className="flex items-center gap-3 rounded-2xl border-2 border-[#7F0D2D] bg-[#FDF3F5] px-3.5 py-3">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-[#1A1115]">Degradê</span>
              <span className="block text-xs text-[#6C5F63]">45 min · Ver detalhes</span>
            </span>
            <span className="text-sm font-bold text-[#1A1115]">R$ 50,00</span>
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#7F0D2D] text-white">
              <Check className="h-3.5 w-3.5" strokeWidth={3} />
            </span>
          </div>
          <div className="flex items-center gap-3 rounded-2xl border border-[#1A1115]/10 px-3.5 py-3">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-[#1A1115]">Barba</span>
              <span className="block text-xs text-[#6C5F63]">30 min · Ver detalhes</span>
            </span>
            <span className="text-sm font-bold text-[#1A1115]">R$ 30,00</span>
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-[#1A1115]/20 text-[#8E1837]">
              <Plus className="h-3.5 w-3.5" strokeWidth={2.75} />
            </span>
          </div>
        </div>

        <p className="mt-5 text-sm font-bold text-[#1A1115]">Escolha o profissional</p>
        <div className="mt-2.5 flex items-center gap-3 rounded-2xl border-2 border-[#7F0D2D] bg-[#FDF3F5] px-3.5 py-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#F5E6EA] text-xs font-bold text-[#6E0B28]">
            J
          </span>
          <span className="min-w-0 flex-1 text-sm font-semibold text-[#1A1115]">João</span>
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#7F0D2D] text-white">
            <Check className="h-3.5 w-3.5" strokeWidth={3} />
          </span>
        </div>

        <p className="mt-5 text-sm font-bold text-[#1A1115]">Escolha data e horário</p>
        <div className="mt-2.5 grid grid-cols-4 gap-1.5 sm:gap-2">
          {days.map(([d, n], i) => (
            <span
              key={d}
              className={cn(
                "rounded-2xl border py-2 text-center",
                i === 2
                  ? "border-[#7F0D2D] bg-[#7F0D2D] text-white shadow-md shadow-[#7F0D2D]/30"
                  : "border-[#1A1115]/10 text-[#1A1115]",
              )}
            >
              <span className="block text-[10px] font-semibold tracking-wider opacity-70">{d}</span>
              <span className="block text-base font-bold leading-tight">{n}</span>
            </span>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-4 gap-1.5 sm:gap-2">
          {times.map((t, i) => (
            <span
              key={t}
              className={cn(
                "inline-flex min-w-0 items-center justify-center gap-0.5 rounded-full border px-0.5 py-2 text-[12px] font-semibold sm:gap-1 sm:text-[13px]",
                i === 1
                  ? "border-[#7F0D2D] bg-[#7F0D2D] text-white shadow-md shadow-[#7F0D2D]/30"
                  : "border-[#1A1115]/10 text-[#1A1115]",
              )}
            >
              {t}
              {i === 1 && (
                <Check className="hidden h-3.5 w-3.5 min-[400px]:block" strokeWidth={3} />
              )}
            </span>
          ))}
        </div>

        <div className="mt-5 rounded-full bg-[#7F0D2D] py-3 text-center text-sm font-bold text-white shadow-lg shadow-[#7F0D2D]/30">
          Confirmar agendamento
        </div>
      </div>

      {!inModal && (
        <div className="relative z-10 mx-3 -mt-5 flex items-center gap-3.5 rounded-[18px] bg-white px-4 py-3.5 shadow-[0_20px_40px_-14px_rgba(110,11,40,0.4)] ring-1 ring-[#8E1837]/10 sm:mx-6">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#F5E6EA] text-sm font-semibold text-[#6E0B28]">
            M
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-bold leading-snug text-[#1A1115]">
              Horário confirmado
            </span>
            <span className="block text-[13px] leading-snug text-[#6C5F63]">
              Hoje, 14:30 · Degradê
            </span>
          </span>
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#840F31] text-white">
            <Check className="h-4 w-4" strokeWidth={2.75} />
          </span>
        </div>
      )}
    </div>
  );
}

function Confetti() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <span className="absolute right-[8%] top-10 h-2 w-2 rounded-full bg-[#8E1837]" />
      <span className="absolute right-[14%] top-24 text-[#E58CA3]">✦</span>
      <span className="absolute left-[4%] top-1/3 h-1.5 w-1.5 rounded-full bg-[#E58CA3]" />
      <span className="absolute bottom-16 left-[7%] text-[#E58CA3]">✦</span>
      <span className="absolute bottom-28 right-[5%] h-2 w-2 rounded-full border-2 border-[#E58CA3]" />
      <div
        className="absolute right-0 top-16 h-40 w-40 opacity-50"
        style={{
          backgroundImage: "radial-gradient(#E8B7C4 1.4px, transparent 1.4px)",
          backgroundSize: "14px 14px",
          maskImage: "radial-gradient(circle, black 25%, transparent 72%)",
        }}
      />
      <div className="absolute -right-32 top-24 h-96 w-96 rounded-full bg-[#F7E3E9]/70 dark:bg-white/5" />
      <div className="absolute -left-40 bottom-0 h-80 w-80 rounded-full bg-[#F9ECEF]/80 dark:bg-white/5" />
    </div>
  );
}

function Eyebrow({ children, center = false }: { children: string; center?: boolean }) {
  return (
    <p
      className={cn(
        "inline-flex items-center gap-3.5 text-[11px] sm:text-xs font-semibold uppercase tracking-[0.18em] text-[#8E1837] dark:text-[#E11D48]",
        center && "justify-center",
      )}
    >
      {center && <span aria-hidden="true" className="h-px w-8 bg-[#8E1837]/35" />}
      {children}
      <span aria-hidden="true" className="h-px w-8 bg-[#8E1837]/35" />
    </p>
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
  const benefits = [
    { icon: CalendarCheck2, label: "14 dias grátis" },
    { icon: RotateCcw, label: "Cancele quando quiser" },
    { icon: Headphones, label: "Suporte em português" },
  ];
  return (
    <div className="relative lg:hidden">
      <ul className="grid grid-cols-1 divide-y divide-[#8E1837]/10 rounded-[1.75rem] bg-white px-4 py-2 min-[520px]:grid-cols-3 min-[520px]:divide-x min-[520px]:divide-y-0 min-[520px]:px-2 min-[520px]:py-5 shadow-[0_24px_50px_-20px_rgba(32,3,12,0.55)] dark:bg-[#17171A] dark:divide-white/10">
        {benefits.map(({ icon: Icon, label }) => (
          <li
            key={label}
            className="flex items-center justify-center gap-3 px-2 py-3 text-left min-[520px]:flex-col min-[520px]:py-0 min-[520px]:text-center"
          >
            <Icon className="h-6 w-6 text-[#8E1837] dark:text-[#E11D48]" strokeWidth={1.9} />
            <span className="text-[12px] font-medium leading-snug text-[#4E4447] dark:text-white/75">
              {label}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Landing() {
  const [mobileNav, setMobileNav] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  useEffect(() => {
    if (!demoOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDemoOpen(false);
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [demoOpen]);
  return (
    <div className="min-h-screen bg-background overflow-x-clip">
      {/* Header + Hero Split (idêntico à referência visual) */}
      <section className="relative overflow-hidden rounded-b-[2rem] bg-gradient-to-b from-[#7C0C2C] via-[#680823] to-[#52061B] dark:from-[#2A0510] dark:via-[#16030A] dark:to-[#0B0B0D] lg:rounded-none lg:bg-none lg:bg-[#FAF8F7] lg:dark:bg-[#0B0B0D] lg:min-h-[min(100svh,800px)] flex flex-col">
        <HeroBackdrop />

        {/* Header sobreposto ao split sem linha divisória */}
        <header className="relative z-30">
          <div className="mx-auto max-w-[1440px] px-4 sm:px-8 lg:px-14 xl:px-20 h-[4.5rem] lg:h-20 flex items-center justify-between gap-2">
            <Link to="/" className="shrink-0" aria-label="Zodyn">
              <img
                src="/zodyn-logo-pronta.svg?v=pb"
                alt="Zodyn"
                className="h-7 w-auto object-contain invert sm:h-8 lg:h-9 lg:invert-0 lg:dark:invert"
              />
            </Link>

            <div className="flex items-center gap-2 sm:gap-3 lg:gap-8">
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

              <span className="[&>button]:h-11 [&>button]:w-11 [&>button]:border-white/35 [&>button]:bg-white/10 [&>button]:text-white lg:[&>button]:h-11 lg:[&>button]:w-11 lg:[&>button]:border-border lg:[&>button]:bg-card lg:[&>button]:text-foreground">
                <ThemeToggle />
              </span>

              <Link
                to="/entrar"
                className="hidden min-[430px]:inline-flex items-center justify-center rounded-full border border-white/55 px-4 sm:px-6 py-2 text-[13px] sm:text-sm font-medium text-white hover:bg-white/10 transition-colors"
              >
                Entrar
              </Link>

              <button
                type="button"
                className="lg:hidden min-h-[44px] min-w-[44px] grid place-items-center -mr-1.5 rounded-lg text-white hover:bg-white/10"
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
              "lg:hidden overflow-y-auto scrollbar-slim border-y border-white/10 bg-[#460517]/95 dark:bg-[#0B0B0D]/95 transition-[max-height,opacity] duration-300 ease-in-out",
              mobileNav
                ? "max-h-[min(75vh,26rem)] opacity-100"
                : "max-h-0 opacity-0 pointer-events-none",
            )}
          >
            <nav className="flex flex-col px-5 sm:px-8 py-4 gap-1">
              <a
                href="#recursos"
                className="min-h-[44px] flex items-center rounded-lg px-3 text-sm font-medium text-white/85 hover:text-white hover:bg-white/10 transition-colors"
                onClick={() => setMobileNav(false)}
              >
                Recursos
              </a>
              <a
                href="#planos"
                className="min-h-[44px] flex items-center rounded-lg px-3 text-sm font-medium text-white/85 hover:text-white hover:bg-white/10 transition-colors"
                onClick={() => setMobileNav(false)}
              >
                Preços
              </a>
              <a
                href="#como-funciona"
                className="min-h-[44px] flex items-center rounded-lg px-3 text-sm font-medium text-white/85 hover:text-white hover:bg-white/10 transition-colors"
                onClick={() => setMobileNav(false)}
              >
                Para negócios
              </a>
              <div className="my-1 border-t border-white/10" />
              <Link
                to="/entrar"
                className="min-h-[44px] flex items-center rounded-lg px-3 text-sm font-medium text-white/85 hover:text-white hover:bg-white/10 transition-colors"
                onClick={() => setMobileNav(false)}
              >
                Entrar
              </Link>
              <Link
                to="/cadastrar"
                className="mt-1 inline-flex min-h-[48px] items-center justify-center rounded-full bg-white px-6 text-sm font-semibold text-[#7F0D2D] hover:bg-[#FDF3F5] transition-colors"
                onClick={() => setMobileNav(false)}
              >
                Começar grátis
              </Link>
            </nav>
          </div>
        </header>

        {/* Conteúdo principal do Hero */}
        <div className="relative z-10 flex-1 mx-auto w-full max-w-[1440px] px-5 sm:px-8 lg:px-14 xl:px-20 pt-10 pb-10 sm:pt-12 sm:pb-14 lg:py-12 grid gap-8 lg:gap-6 lg:grid-cols-2 lg:items-center">
          {/* Coluna esquerda: texto e CTAs */}
          <div className="relative text-left lg:pr-8">
            <img
              src="/raposa-hero-acenando-mobile.svg"
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute -right-1 top-10 w-[9.55rem] select-none drop-shadow-[0_18px_24px_rgba(32,3,12,0.45)] min-[430px]:w-[12.75rem] sm:-right-1 sm:top-2 sm:w-[16.45rem] lg:hidden"
            />
            <p className="animate-fade-in-up inline-flex items-center gap-3.5 text-[11px] sm:text-xs font-semibold uppercase tracking-[0.16em] text-white/75 lg:text-[#8E1837] lg:dark:text-[#E11D48]">
              Agendamento para o Brasil
              <span aria-hidden="true" className="h-px w-8 bg-white/40 lg:bg-[#8E1837]/35" />
            </p>

            <h1 className="mt-5 sm:mt-6 max-w-[12.75rem] min-[430px]:max-w-[15rem] sm:max-w-[24rem] lg:max-w-none text-[2.15rem] min-[430px]:text-[2.35rem] leading-[1.08] sm:text-[3.35rem] lg:text-[3.1rem] xl:text-[3.6rem] 2xl:text-[4.1rem] font-sans font-bold tracking-[-0.032em] text-white lg:text-[#170F12] lg:dark:text-white">
              Sua agenda,
              <br />
              <span className="lg:whitespace-nowrap">sem complicação.</span>
            </h1>

            <p className="mt-5 sm:mt-7 max-w-[13.5rem] min-[430px]:max-w-[15.5rem] sm:max-w-[22rem] lg:max-w-none text-[1.05rem] sm:text-[1.125rem] leading-[1.58] text-white/85 lg:text-[#4E4447] lg:dark:text-white/75">
              Agende, confirme e lembre seus
              <br className="hidden sm:block" /> clientes automaticamente.
              <br className="hidden sm:block" /> Mais tempo para o que importa.
            </p>

            <div className="mt-9 sm:mt-9 flex flex-col sm:flex-row sm:items-center gap-3.5">
              <Link
                to="/cadastrar"
                className="inline-flex h-14 sm:h-[52px] w-full sm:w-auto items-center justify-center gap-2.5 rounded-full bg-white px-7 sm:px-8 text-base sm:text-[15px] font-semibold text-[#7F0D2D] shadow-[0_16px_30px_-12px_rgba(32,3,12,0.6)] transition-all hover:bg-[#FDF3F5] active:scale-[0.98] lg:bg-[#7F0D2D] lg:text-white lg:shadow-[0_10px_22px_-10px_rgba(127,13,45,0.65)] lg:hover:bg-[#680A24]"
              >
                Começar grátis
                <ArrowRight className="h-4 w-4" strokeWidth={2.25} />
              </Link>
              <button
                type="button"
                onClick={() => setDemoOpen(true)}
                className="inline-flex h-12 sm:h-[52px] w-full sm:w-auto items-center justify-center gap-2.5 rounded-full border border-white/45 bg-transparent px-7 sm:px-8 text-[15px] font-semibold text-white transition-all hover:bg-white/10 active:scale-[0.98] lg:border-[#7F0D2D]/45 lg:dark:border-[#B3123F]/60 lg:text-[#1C1215] lg:dark:text-white lg:hover:bg-[#7F0D2D]/5 lg:dark:hover:bg-white/5"
              >
                Ver demonstração
                <Play className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
            </div>

            <ul className="mt-6 sm:mt-10 flex flex-wrap items-center justify-center sm:justify-start gap-x-6 gap-y-2.5 text-[13px] text-white/85 lg:text-[#5C5155] lg:dark:text-white/70">
              {["Grátis por 14 dias", "Cancele quando quiser"].map((item) => (
                <li key={item} className="inline-flex items-center gap-2">
                  <Check
                    className="h-3.5 w-3.5 text-[#F2A7BB] lg:text-[#8E1837] lg:dark:text-[#E11D48]"
                    strokeWidth={2.75}
                  />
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
              <img
                src="/raposa-hero-acenando.svg"
                alt="Raposa mascote do Zodyn acenando"
                className="h-[25rem] xl:h-[28rem] w-auto select-none drop-shadow-[0_30px_35px_rgba(32,3,12,0.45)]"
              />

              {/* Card branco "Horário confirmado" */}
              <div className="relative -mt-8 xl:-mt-10 self-end mr-0 xl:-mr-4 flex w-full max-w-[23.5rem] items-center gap-4 rounded-[18px] bg-white dark:bg-[#17171A] px-5 py-4 shadow-[0_26px_54px_-16px_rgba(34,3,13,0.5)]">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#F5E6EA] dark:bg-[#1F1F23] text-[15px] font-semibold text-[#6E0B28] dark:text-white">
                  M
                </span>
                <span className="min-w-0 flex-1 text-left">
                  <span className="block text-[15px] font-bold leading-snug text-[#1A1115] dark:text-white">
                    Horário confirmado
                  </span>
                  <span className="block text-[13.5px] leading-snug text-[#6C5F63] dark:text-white/60">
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
            className="relative max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-3xl bg-background p-4 sm:p-8 shadow-2xl border border-border"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setDemoOpen(false)}
              aria-label="Fechar demonstração"
              className="absolute right-3 top-3 grid h-11 w-11 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#8E1837] dark:text-[#E11D48]">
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
      <section className="relative border-y border-[#8E1837]/10 dark:border-white/10 bg-[#FBF4F5] dark:bg-[#101012]">
        <div className="relative overflow-hidden py-5 [mask-image:linear-gradient(90deg,transparent,black_15%,black_85%,transparent)]">
          <div className="flex w-max items-center gap-8 whitespace-nowrap motion-safe:animate-marquee text-sm font-medium text-[#6C5F63] dark:text-white/60">
            {[...CATEGORIES, ...CATEGORIES].map((c, i) => (
              <span
                key={i}
                aria-hidden={i >= CATEGORIES.length || undefined}
                className="inline-flex items-center gap-8"
              >
                {c}
                <Sparkles className="h-3.5 w-3.5 text-[#C45577]" />
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Stats */}
      <section className="bg-[#FAF6F5] dark:bg-[#0B0B0D]">
        <div className="max-w-5xl mx-auto px-5 sm:px-8 py-8 sm:py-10 grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-6 sm:gap-6 text-center">
          {[
            ["+2 mil", "Profissionais"],
            ["+80 mil", "Agendamentos"],
            ["+15 mil", "Clientes atendidos"],
            ["24h", "Sua agenda online"],
          ].map(([n, l]) => (
            <div key={l}>
              <p className="text-2xl sm:text-3xl font-black tracking-tight text-[#1A1115] dark:text-white">
                {n}
              </p>
              <p className="text-xs sm:text-sm text-[#6C5F63] dark:text-white/60 mt-1">{l}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Recursos — claro interativo */}
      <section
        id="recursos"
        className="relative overflow-hidden bg-[#FAF6F5] dark:bg-[#0B0B0D] py-14 sm:py-24"
      >
        <Confetti />
        <div className="relative max-w-6xl mx-auto px-5 sm:px-8">
          <Reveal>
            <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr] lg:items-end">
              <div>
                <Eyebrow>Recursos</Eyebrow>
                <h2 className="mt-5 text-[2rem] leading-[1.12] sm:text-5xl lg:text-[3.4rem] font-bold tracking-[-0.03em] text-[#170F12] dark:text-white">
                  Tudo que você precisa
                  <br className="hidden sm:block" /> para lotar sua agenda
                  <span className="text-[#8E1837] dark:text-[#E11D48]">.</span>
                </h2>
              </div>
              <div className="relative">
                <p className="max-w-md text-base sm:text-lg leading-relaxed text-[#4E4447] dark:text-white/75 lg:ml-auto">
                  Ferramentas simples e poderosas para você agendar mais, atender melhor e crescer
                  sem esforço.
                </p>
              </div>
            </div>
          </Reveal>
          <div className="mt-10 sm:mt-14 grid grid-cols-1 gap-3 min-[560px]:grid-cols-2 sm:gap-5 lg:grid-cols-3">
            {FEATURES.map(({ icon: Icon, title, desc }, i) => (
              <Reveal key={title} delay={(i % 3) * 90}>
                <div className="group h-full rounded-[1.75rem] bg-white dark:bg-[#17171A] p-5 sm:p-7 shadow-[0_18px_40px_-24px_rgba(110,11,40,0.35)] ring-1 ring-[#8E1837]/5 dark:ring-white/10 transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_28px_50px_-24px_rgba(110,11,40,0.45)] active:scale-[0.985]">
                  <div className="grid h-12 w-12 sm:h-14 sm:w-14 place-items-center rounded-full bg-[#F7E8EC] dark:bg-[#1F1F23] transition-transform duration-300 group-hover:scale-105">
                    <Icon
                      className="h-5 w-5 sm:h-6 sm:w-6 text-[#8E1837] dark:text-[#E11D48]"
                      strokeWidth={1.9}
                    />
                  </div>
                  <h3 className="mt-4 sm:mt-5 text-[15px] sm:text-lg font-bold tracking-tight text-[#1A1115] dark:text-white">
                    {title}
                  </h3>
                  <p className="mt-1.5 sm:mt-2 text-[13px] sm:text-sm leading-relaxed text-[#6C5F63] dark:text-white/60">
                    {desc}
                  </p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Como funciona — claro interativo */}
      <section
        id="como-funciona"
        className="relative overflow-hidden bg-[#FAF6F5] dark:bg-[#0B0B0D] py-14 sm:py-24"
      >
        <Confetti />
        <div className="relative max-w-6xl mx-auto px-5 sm:px-8">
          <Reveal>
            <div className="text-center">
              <Eyebrow center>Como funciona</Eyebrow>
              <h2 className="mt-5 text-[2rem] leading-[1.12] sm:text-5xl lg:text-[3.4rem] font-bold tracking-[-0.03em] text-[#170F12] dark:text-white">
                Em 3 passos, sua agenda
                <br className="hidden sm:block" /> no automático
                <span className="text-[#8E1837] dark:text-[#E11D48]">.</span>
              </h2>
              <p className="mt-4 text-base sm:text-lg text-[#4E4447] dark:text-white/75 max-w-xl mx-auto">
                Simples de configurar. Fácil para o seu cliente agendar.
              </p>
            </div>
          </Reveal>

          <div className="mt-10 sm:mt-14 grid grid-cols-1 gap-10 lg:grid-cols-[1.15fr_1fr] lg:gap-14 lg:items-start">
            <div className="relative min-w-0 space-y-4 sm:space-y-5">
              <div
                aria-hidden="true"
                className="absolute bottom-10 left-5 top-10 border-l-2 border-dashed border-[#E3A9BA] dark:border-[#7F0D2D] sm:left-7"
              />
              {STEPS.map(({ n, icon: Icon, title, desc, chips }, i) => (
                <Reveal key={n} delay={i * 110}>
                  <div className="relative flex items-start gap-3 sm:gap-5">
                    <span className="z-10 grid h-10 w-10 sm:h-14 sm:w-14 shrink-0 place-items-center rounded-full bg-gradient-to-b from-[#9B1439] to-[#6E0B28] text-lg sm:text-xl font-bold text-white shadow-lg shadow-[#7F0D2D]/35 ring-4 ring-[#FAF6F5] dark:ring-[#0B0B0D]">
                      {n}
                    </span>
                    <div className="min-w-0 flex-1 rounded-[1.75rem] bg-white dark:bg-[#17171A] p-4 sm:p-6 shadow-[0_18px_40px_-24px_rgba(110,11,40,0.35)] ring-1 ring-[#8E1837]/5 dark:ring-white/10 transition-all duration-300 hover:-translate-y-0.5">
                      <div className="flex items-start gap-4">
                        <div className="grid h-10 w-10 sm:h-12 sm:w-12 shrink-0 place-items-center rounded-2xl bg-[#F7E8EC] dark:bg-[#1F1F23]">
                          <Icon
                            className="h-6 w-6 text-[#8E1837] dark:text-[#E11D48]"
                            strokeWidth={1.9}
                          />
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-base sm:text-lg font-bold tracking-tight text-[#1A1115] dark:text-white">
                            {title}
                          </h3>
                          <p className="mt-1 text-sm leading-relaxed text-[#6C5F63] dark:text-white/60">
                            {desc}
                          </p>
                        </div>
                      </div>
                      {n === "2" && (
                        <div className="mt-4 flex items-center gap-2 rounded-full border border-[#8E1837]/15 dark:border-white/15 bg-[#FBF4F5] dark:bg-[#101012] py-1.5 pl-4 pr-1.5">
                          <Link2 className="h-4 w-4 shrink-0 text-[#8E1837] dark:text-[#E11D48]" />
                          <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[#4E4447] dark:text-white/75">
                            zodyn.lovable.app/p/seunegocio
                          </span>
                          <span className="shrink-0 rounded-full bg-[#7F0D2D] px-3.5 py-1.5 text-xs font-semibold text-white">
                            Copiar
                          </span>
                        </div>
                      )}
                      {chips.length > 0 && (
                        <div className="mt-4 flex flex-nowrap gap-1.5 sm:gap-2">
                          {chips.map((chip) => (
                            <span
                              key={chip}
                              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-[#F7E8EC] dark:bg-[#1F1F23] px-2 py-1.5 text-[11px] font-medium text-[#6E0B28] dark:text-white sm:gap-1.5 sm:px-3 sm:text-xs"
                            >
                              <Check className="h-3.5 w-3.5" strokeWidth={2.75} />
                              {chip}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </Reveal>
              ))}
              <Reveal>
                <div className="pt-2 text-center lg:text-left lg:pl-[4.75rem]">
                  <Link
                    to="/cadastrar"
                    className="inline-flex h-[52px] w-full sm:w-auto items-center justify-center gap-2.5 rounded-full bg-[#7F0D2D] px-6 sm:px-8 text-[15px] font-semibold text-white shadow-[0_14px_28px_-12px_rgba(127,13,45,0.7)] transition-all hover:bg-[#680A24] active:scale-[0.98]"
                  >
                    Começar agora grátis
                    <ArrowRight className="h-4 w-4" strokeWidth={2.25} />
                  </Link>
                  <p className="mt-4 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[13px] text-[#5C5155] dark:text-white/70 lg:justify-start">
                    <span className="inline-flex items-center gap-1.5">
                      <Check
                        className="h-3.5 w-3.5 text-[#8E1837] dark:text-[#E11D48]"
                        strokeWidth={2.75}
                      />{" "}
                      Grátis por 14 dias
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Check
                        className="h-3.5 w-3.5 text-[#8E1837] dark:text-[#E11D48]"
                        strokeWidth={2.75}
                      />{" "}
                      Cancele quando quiser
                    </span>
                  </p>
                </div>
              </Reveal>
            </div>

            {/* Página pública real */}
            <Reveal delay={120} className="min-w-0">
              <div className="relative mx-auto w-full max-w-md">
                <div
                  aria-hidden="true"
                  className="absolute -inset-8 rounded-full bg-[#F3D9E0]/70 dark:bg-[#B3123F]/20 blur-2xl"
                />
                <img
                  src="/raposa-como-funciona-celular.svg"
                  srcSet="/raposa-como-funciona-celular-mobile.svg 374w, /raposa-como-funciona-celular.svg 539w"
                  sizes="(max-width: 640px) 374px, 539px"
                  alt="Raposa mascote do Zodyn mostrando o agendamento no celular"
                  loading="lazy"
                  className="relative z-10 mx-auto -mb-3 h-36 w-auto sm:-mb-5 select-none drop-shadow-[0_22px_26px_rgba(110,11,40,0.35)] sm:h-52 lg:absolute lg:right-8 lg:top-0 lg:mx-0 lg:mb-0 lg:-translate-y-[88%]"
                />
                <div className="relative">
                  <BookingPreview />
                </div>
                <p className="relative mt-6 text-center text-xs font-medium text-[#8A7A7F] dark:text-white/50">
                  Assim é a página pública do seu negócio no Zodyn.
                </p>
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      {/* Planos — claro interativo */}
      <section
        id="planos"
        className="relative overflow-hidden bg-[#FAF6F5] dark:bg-[#0B0B0D] py-14 sm:py-24"
      >
        <Confetti />
        <div className="relative max-w-5xl mx-auto px-5 sm:px-8">
          <Reveal>
            <div className="relative text-center">
              <Eyebrow center>Planos</Eyebrow>
              <h2 className="mt-5 text-[2rem] leading-[1.12] sm:text-5xl lg:text-[3.4rem] font-bold tracking-[-0.03em] text-[#170F12] dark:text-white">
                Preço simples, sem surpresa
                <span className="text-[#8E1837] dark:text-[#E11D48]">.</span>
              </h2>
              <p className="mt-4 text-base sm:text-lg text-[#4E4447] dark:text-white/75 max-w-xl mx-auto">
                Comece grátis por 14 dias e evolua quando quiser, sem compromisso.
              </p>
            </div>
          </Reveal>
          <div className="mt-10 sm:mt-14 grid grid-cols-1 gap-6 sm:grid-cols-2 sm:gap-5 items-stretch max-w-3xl mx-auto">
            {PLANS.map((plan, i) => (
              <Reveal key={plan.name} delay={i * 110}>
                <div
                  className={cn(
                    "relative flex h-full flex-col rounded-[1.75rem] p-5 sm:p-8 transition-all duration-300 hover:-translate-y-1",
                    plan.highlight
                      ? "bg-gradient-to-b from-[#8F1034] via-[#7F0D2D] to-[#5D0820] text-white shadow-[0_34px_60px_-25px_rgba(110,11,40,0.65)]"
                      : "bg-white dark:bg-[#17171A] text-[#1A1115] dark:text-white shadow-[0_18px_40px_-24px_rgba(110,11,40,0.35)] ring-1 ring-[#8E1837]/5 dark:ring-white/10",
                  )}
                >
                  {plan.highlight && (
                    <span className="absolute -top-3.5 right-4 sm:right-6 inline-flex items-center gap-1.5 rounded-full bg-[#F7CBD7] dark:bg-[#B3123F] dark:text-white px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-widest text-[#6E0B28] shadow-md">
                      <Star className="h-3.5 w-3.5 fill-[#6E0B28]" /> Mais escolhido
                    </span>
                  )}
                  <div className="flex items-center gap-3.5">
                    <span
                      className={cn(
                        "grid h-12 w-12 shrink-0 place-items-center rounded-2xl",
                        plan.highlight
                          ? "bg-white/15 text-white"
                          : "bg-[#F7E8EC] dark:bg-[#1F1F23] text-[#8E1837] dark:text-[#E11D48]",
                      )}
                    >
                      {plan.highlight ? (
                        <Crown className="h-6 w-6" strokeWidth={1.9} />
                      ) : (
                        <CalendarDays className="h-6 w-6" strokeWidth={1.9} />
                      )}
                    </span>
                    <span>
                      <h3 className="text-lg font-bold tracking-tight">{plan.name}</h3>
                      <p
                        className={cn(
                          "text-[13px]",
                          plan.highlight ? "text-white/75" : "text-[#6C5F63] dark:text-white/60",
                        )}
                      >
                        {plan.desc}
                      </p>
                    </span>
                  </div>
                  <p className="mt-6 flex flex-wrap items-baseline gap-x-1.5">
                    <span className="text-lg font-bold">R$</span>
                    <span className="text-[2.6rem] leading-none whitespace-nowrap sm:text-5xl font-bold tracking-tight">
                      {plan.price.replace("R$ ", "")}
                    </span>
                    <span
                      className={cn(
                        "text-sm font-medium",
                        plan.highlight ? "text-white/70" : "text-[#6C5F63] dark:text-white/60",
                      )}
                    >
                      /mês
                    </span>
                  </p>
                  {plan.highlight && (
                    <p className="mt-2 text-sm text-white/80">Tudo do Essencial, e muito mais:</p>
                  )}
                  <ul
                    className={cn(
                      "mb-8 mt-6 space-y-3 border-t pt-6 text-sm",
                      plan.highlight
                        ? "border-white/20"
                        : "border-[#1A1115]/8 dark:border-white/10",
                    )}
                  >
                    {plan.features.map((feature) => (
                      <li key={feature} className="flex items-start gap-2.5">
                        <span
                          className={cn(
                            "mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full",
                            plan.highlight
                              ? "bg-white text-[#7F0D2D]"
                              : "bg-[#F7E8EC] dark:bg-[#1F1F23] text-[#8E1837] dark:text-[#E11D48]",
                          )}
                        >
                          <Check className="h-3 w-3" strokeWidth={3.25} />
                        </span>
                        {feature}
                      </li>
                    ))}
                  </ul>
                  <Link
                    to="/cadastrar"
                    className={cn(
                      "mt-auto inline-flex min-h-[52px] w-full min-w-0 items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold text-center transition-all active:scale-[0.98]",
                      plan.highlight
                        ? "bg-white text-[#7F0D2D] shadow-lg hover:bg-[#FDF3F5]"
                        : "border border-[#7F0D2D]/45 dark:border-[#B3123F]/60 text-[#7F0D2D] dark:text-[#E11D48] hover:bg-[#7F0D2D]/5 dark:hover:bg-white/5",
                    )}
                  >
                    Começar grátis
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </div>
              </Reveal>
            ))}
          </div>
          <Reveal>
            <ul className="mt-9 flex flex-wrap items-center justify-center gap-x-8 gap-y-3 text-sm font-medium text-[#4E4447] dark:text-white/75">
              <li className="inline-flex items-center gap-2">
                <Check className="h-4 w-4 text-[#8E1837] dark:text-[#E11D48]" strokeWidth={3} /> 14
                dias grátis
              </li>
              <li className="inline-flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#8E1837] dark:text-[#E11D48]" /> Sem
                fidelidade
              </li>
              <li className="inline-flex items-center gap-2">
                <RotateCcw className="h-4 w-4 text-[#8E1837] dark:text-[#E11D48]" /> Cancele quando
                quiser
              </li>
            </ul>
            <p className="mx-auto mt-6 w-fit max-w-full rounded-full bg-[#F7E8EC] dark:bg-[#1F1F23] px-5 py-2.5 text-center text-[13px] font-medium text-[#6E0B28] dark:text-white">
              ✦ Sem taxa de instalação. Comece em menos de 2 minutos.
            </p>
          </Reveal>
        </div>
      </section>

      {/* FAQ — claro interativo */}
      <section
        id="faq"
        className="relative overflow-hidden bg-[#FAF6F5] dark:bg-[#0B0B0D] py-14 sm:py-24"
      >
        <Confetti />
        <div className="relative max-w-6xl mx-auto px-5 sm:px-8">
          <Reveal>
            <div className="text-center lg:text-left">
              <Eyebrow>Perguntas frequentes</Eyebrow>
              <h2 className="mt-5 text-[2rem] leading-[1.12] sm:text-5xl lg:text-[3.4rem] font-bold tracking-[-0.03em] text-[#170F12] dark:text-white">
                Perguntas frequentes
                <span className="text-[#8E1837] dark:text-[#E11D48]">.</span>
              </h2>
              <p className="mt-4 text-base sm:text-lg text-[#4E4447] dark:text-white/75 max-w-xl mx-auto lg:mx-0">
                Tudo o que você precisa saber para começar a agendar sem complicação.
              </p>
            </div>
          </Reveal>
          <div className="mt-10 sm:mt-12 grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-2 lg:items-start">
            {FAQ.map((f, i) => (
              <Reveal key={f.q} delay={(i % 2) * 70}>
                <details className="group rounded-[1.5rem] bg-white dark:bg-[#17171A] shadow-[0_16px_36px_-24px_rgba(110,11,40,0.35)] ring-1 ring-[#8E1837]/5 dark:ring-white/10 transition-all duration-300 open:bg-[#FDF3F5] dark:open:bg-[#1A1A1E] open:ring-[#8E1837]/25 dark:open:ring-white/20 hover:shadow-[0_22px_44px_-24px_rgba(110,11,40,0.45)]">
                  <summary className="flex min-h-[60px] cursor-pointer list-none items-center justify-between gap-3 px-4 py-4 sm:gap-4 sm:px-5 font-semibold text-[#1A1115] dark:text-white [&::-webkit-details-marker]:hidden">
                    <span className="text-[15px] sm:text-base leading-snug">{f.q}</span>
                    <span className="relative grid h-9 w-9 shrink-0 place-items-center rounded-full border border-[#8E1837]/30 dark:border-white/25 text-[#8E1837] dark:text-[#E11D48] transition-all duration-300 group-open:border-[#7F0D2D] group-open:bg-[#7F0D2D] group-open:text-white">
                      <Plus className="h-4 w-4 transition-opacity duration-200 group-open:opacity-0" />
                      <Minus className="absolute h-4 w-4 opacity-0 transition-opacity duration-200 group-open:opacity-100" />
                    </span>
                  </summary>
                  <p className="px-4 pb-5 text-sm sm:px-5 sm:text-[15px] leading-relaxed text-[#6C5F63] dark:text-white/60">
                    {f.a}
                  </p>
                </details>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* CTA final — claro interativo */}
      <section className="relative overflow-hidden bg-[#FAF6F5] dark:bg-[#0B0B0D] pb-14 pt-2 sm:pb-24">
        <div className="relative max-w-6xl mx-auto px-5 sm:px-8">
          <Reveal>
            <div className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#8F1034] via-[#7F0D2D] to-[#4E0619] text-white shadow-[0_40px_70px_-30px_rgba(110,11,40,0.7)]">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute right-0 top-0 h-48 w-48 opacity-40"
                style={{
                  backgroundImage: "radial-gradient(#F9B8C8 1.4px, transparent 1.4px)",
                  backgroundSize: "14px 14px",
                  maskImage: "radial-gradient(circle, black 25%, transparent 72%)",
                }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -bottom-32 -left-20 h-72 w-72 rounded-full bg-[#C2254A]/50 blur-2xl"
              />
              <div className="relative grid grid-cols-1 items-center gap-2 p-5 sm:p-12 lg:grid-cols-[1.25fr_1fr] lg:p-14">
                <div>
                  <p className="inline-flex items-center gap-3.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-white/75">
                    Comece agora
                    <span aria-hidden="true" className="h-px w-8 bg-white/40" />
                  </p>
                  <h2 className="mt-4 text-[2rem] leading-[1.12] sm:text-5xl font-bold tracking-[-0.03em]">
                    Sua agenda cheia
                    <br />
                    começa aqui<span className="text-[#F2A7BB]">.</span>
                  </h2>
                  <p className="mt-4 max-w-md text-base sm:text-lg leading-relaxed text-white/85">
                    Comece grátis hoje e veja como é simples organizar seus horários.
                  </p>
                  <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
                    <Link
                      to="/cadastrar"
                      className="inline-flex h-[52px] w-full sm:w-auto items-center justify-center gap-2.5 rounded-full bg-white px-6 sm:px-8 text-[15px] font-semibold text-[#7F0D2D] shadow-lg transition-all hover:bg-[#FDF3F5] active:scale-[0.98]"
                    >
                      Começar grátis
                      <ArrowRight className="h-4 w-4" strokeWidth={2.25} />
                    </Link>
                    <Link
                      to="/meus-agendamentos"
                      search={{ pro: undefined }}
                      className="inline-flex h-[52px] w-full sm:w-auto items-center justify-center rounded-full px-4 sm:px-6 text-sm text-center font-medium text-white/90 ring-1 ring-inset ring-white/30 transition-colors hover:bg-white/10"
                    >
                      Sou cliente, consultar agendamento
                    </Link>
                  </div>
                  <ul className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px] text-white/80">
                    {["Grátis por 14 dias", "Cancele quando quiser"].map((item) => (
                      <li key={item} className="inline-flex items-center gap-2">
                        <Check className="h-3.5 w-3.5" strokeWidth={2.75} />
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
                <div
                  aria-hidden="true"
                  className="relative mx-auto w-full max-w-[17rem] lg:max-w-[20rem] pt-4 lg:pt-0"
                >
                  <div className="absolute inset-6 rounded-full bg-[#F2A7BB]/25 blur-xl" />
                  <img
                    src="/raposa-cta-joinha.svg"
                    srcSet="/raposa-cta-joinha-mobile.svg 421w, /raposa-cta-joinha.svg 606w"
                    sizes="(max-width: 640px) 421px, 606px"
                    alt="Raposa mascote do Zodyn comemorando"
                    loading="lazy"
                    className="relative mx-auto h-56 w-auto sm:h-72 select-none drop-shadow-[0_26px_30px_rgba(32,3,12,0.5)] lg:h-80"
                  />
                </div>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      <footer className="bg-[#FAF6F5] dark:bg-[#0B0B0D] border-t border-[#8E1837]/10 dark:border-white/10">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 py-10 flex flex-col items-center gap-4 text-center text-sm text-[#6C5F63] dark:text-white/60 sm:flex-row sm:justify-between sm:text-left">
          <span className="flex flex-col items-center gap-1.5 sm:items-start">
            <img
              src="/zodyn-logo-pronta.svg?v=pb"
              alt="Zodyn"
              className="h-8 w-auto object-contain dark:invert"
            />
            <span className="text-xs">Agendamento para o Brasil, sem complicação.</span>
          </span>
          <span className="flex items-center gap-5 font-medium">
            <Link
              to="/termos"
              className="inline-flex min-h-[44px] items-center hover:text-[#8E1837] dark:hover:text-[#E11D48] transition-colors"
            >
              Termos de uso
            </Link>
            <Link
              to="/privacidade"
              className="inline-flex min-h-[44px] items-center hover:text-[#8E1837] dark:hover:text-[#E11D48] transition-colors"
            >
              Privacidade
            </Link>
          </span>
          {/* Ano pode divergir servidor/cliente na virada (fuso): sem
              suppress, a hidratação inteira regenera por 1 dígito. */}
          <span className="text-xs" suppressHydrationWarning>
            © {new Date().getFullYear()} Zodyn. Todos os direitos reservados.
          </span>
        </div>
      </footer>
    </div>
  );
}
