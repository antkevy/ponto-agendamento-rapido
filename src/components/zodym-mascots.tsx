import { useId } from "react";

// Mascote Zodyn D (folha da agenda) — versão vetorial fiel ao design aprovado:
// folha arredondada com dobra 3D em degradê rosa/vinho, olhos e sorriso,
// relógio com 12 marcações e selo de confirmação destacado no canto inferior direito.
function MascoteD({ className = "", branco = false }: { className?: string; branco?: boolean }) {
  const uid = useId().replace(/:/g, "");
  const ids = {
    bodyWine: `${uid}-bw`,
    bodyWhite: `${uid}-bf`,
    curl: `${uid}-cr`,
    curlRim: `${uid}-crm`,
    curlShadow: `${uid}-cs`,
    checkWine: `${uid}-cw`,
    lobeShadow: `${uid}-ls`,
    drop: `${uid}-dp`,
    checkShadow: `${uid}-chsh`,
  };

  if (!branco) {
    // Versão compacta vinho (logo no header/footer/auth)
    return (
      <svg viewBox="0 0 360 360" className={className} role="img" aria-label="Mascote Zodyn">
        <defs>
          <linearGradient id={ids.bodyWine} x1="0.1" y1="0" x2="0.9" y2="1">
            <stop offset="0" stopColor="#8F1034" />
            <stop offset="1" stopColor="#5D0820" />
          </linearGradient>
          <linearGradient id={ids.curl} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#F87893" />
            <stop offset="0.55" stopColor="#D62C56" />
            <stop offset="1" stopColor="#941033" />
          </linearGradient>
        </defs>
        {/* Folha vinho com recorte no canto superior direito */}
        <path
          d="M126 24 H216 C234 24 246 28 258 40 L294 76 C304 86 308 100 308 118 V246 C308 296 274 330 226 330 H126 C78 330 44 296 44 246 V108 C44 58 78 24 126 24 Z"
          fill={`url(#${ids.bodyWine})`}
        />
        {/* Dobra superior direita */}
        <path
          d="M216 24 C236 24 252 34 266 48 L294 76 C300 82 304 90 306 100 C272 108 232 94 220 62 C216 50 214 36 216 24 Z"
          fill={`url(#${ids.curl})`}
        />
        {/* Olhos e sorriso */}
        <circle cx="122" cy="146" r="15" fill="#ffffff" />
        <circle cx="222" cy="146" r="15" fill="#ffffff" />
        <path
          d="M156 172 Q172 186 188 172"
          fill="none"
          stroke="#ffffff"
          strokeWidth="8"
          strokeLinecap="round"
        />
        {/* Relógio */}
        <g fill="none" stroke="#ffffff" strokeLinecap="round">
          <circle cx="158" cy="256" r="50" strokeWidth="8" />
          <path d="M158 256 V228 M158 256 L179 272" strokeWidth="8.5" />
        </g>
        {/* Selo de check branco no canto inferior direito */}
        <path
          d="M248 272 L276 300 L322 246"
          fill="none"
          stroke={`url(#${ids.bodyWine})`}
          strokeWidth="44"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M248 272 L276 300 L322 246"
          fill="none"
          stroke="#ffffff"
          strokeWidth="22"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  // Versão principal branca 3D (hero sobre fundo vinho)
  const ticks = Array.from({ length: 12 }, (_, i) => {
    const angle = (i * 30 - 90) * (Math.PI / 180);
    const isCardinal = i % 3 === 0;
    const rOuter = 49;
    const rInner = isCardinal ? 39 : 42.5;
    return {
      x1: 186 + Math.cos(angle) * rInner,
      y1: 288 + Math.sin(angle) * rInner,
      x2: 186 + Math.cos(angle) * rOuter,
      y2: 288 + Math.sin(angle) * rOuter,
      strokeWidth: isCardinal ? 4.8 : 3,
    };
  });

  return (
    <svg viewBox="0 0 430 420" className={className} role="img" aria-label="Mascote Zodyn">
      <defs>
        {/* Corpo branco suave com leve volume */}
        <linearGradient id={ids.bodyWhite} x1="0.15" y1="0" x2="0.85" y2="1">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="0.65" stopColor="#FCF8F9" />
          <stop offset="1" stopColor="#F0E4E7" />
        </linearGradient>

        {/* Sombra projetada pelo mascote no fundo vinho */}
        <filter id={ids.drop} x="-22%" y="-18%" width="144%" height="148%">
          <feDropShadow dx="0" dy="22" stdDeviation="20" floodColor="#2A0310" floodOpacity="0.46" />
        </filter>

        {/* Sombra suave atrás do selo do check */}
        <filter id={ids.lobeShadow} x="-35%" y="-35%" width="170%" height="170%">
          <feDropShadow dx="-6" dy="8" stdDeviation="10" floodColor="#4E0920" floodOpacity="0.24" />
        </filter>

        {/* Sombra da dobra sobre a folha branca */}
        <radialGradient id={ids.curlShadow} cx="0.68" cy="0.32" r="0.65">
          <stop offset="0" stopColor="#5C0A22" stopOpacity="0.36" />
          <stop offset="0.55" stopColor="#7C1130" stopOpacity="0.14" />
          <stop offset="1" stopColor="#7C1130" stopOpacity="0" />
        </radialGradient>

        {/* Degradê interno/esquerdo da dobra curva */}
        <linearGradient id={ids.curl} x1="0.1" y1="0.15" x2="0.9" y2="0.85">
          <stop offset="0" stopColor="#FFB0C0" />
          <stop offset="0.26" stopColor="#F76E8E" />
          <stop offset="0.62" stopColor="#C81F4A" />
          <stop offset="1" stopColor="#7B0B2A" />
        </linearGradient>

        {/* Reflexo na borda externa do papel enrolado */}
        <linearGradient id={ids.curlRim} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FFD7DF" stopOpacity="0.95" />
          <stop offset="0.5" stopColor="#FF8CA6" stopOpacity="0.7" />
          <stop offset="1" stopColor="#B81A42" stopOpacity="0" />
        </linearGradient>

        {/* Check vinho com leve volume */}
        <linearGradient id={ids.checkWine} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#B91A44" />
          <stop offset="0.5" stopColor="#8F1033" />
          <stop offset="1" stopColor="#660823" />
        </linearGradient>

        <filter id={ids.checkShadow} x="-25%" y="-25%" width="150%" height="150%">
          <feDropShadow dx="0" dy="3" stdDeviation="2.5" floodColor="#460619" floodOpacity="0.28" />
        </filter>

        {/* Clipa a sombra da dobra exatamente dentro do corpo da folha */}
        <clipPath id={`${uid}-sheet-clip`}>
          <path d="M132 30 H242 C264 30 278 46 300 72 L326 102 C338 118 338 134 338 156 V294 C338 352 296 388 242 388 H132 C76 388 38 348 38 292 V124 C38 68 76 30 132 30 Z" />
        </clipPath>
      </defs>

      <g filter={`url(#${ids.drop})`}>
        {/* Corpo principal da folha arredondada */}
        <path
          d="M132 30 H242 C264 30 278 46 300 72 L326 102 C338 118 338 134 338 156 V294 C338 352 296 388 242 388 H132 C76 388 38 348 38 292 V124 C38 68 76 30 132 30 Z"
          fill={`url(#${ids.bodyWhite})`}
        />

        {/* Sombra suave projetada pela dobra sobre a folha */}
        <g clipPath={`url(#${uid}-sheet-clip)`}>
          <ellipse cx="290" cy="86" rx="88" ry="72" fill={`url(#${ids.curlShadow})`} />
        </g>

        {/* Dobra 3D do canto superior direito */}
        <path
          d="M242 30 C236 62 246 98 274 114 C296 126 320 124 336 116 C332 100 322 86 308 72 L276 42 C264 32 254 30 242 30 Z"
          fill={`url(#${ids.curl})`}
        />
        {/* Vincos de luz no papel enrolado */}
        <path
          d="M244 33 C258 46 276 74 282 106 C286 116 302 120 328 114 C312 102 288 64 256 36 C250 32 246 32 244 33 Z"
          fill="#FF9EB4"
          fillOpacity="0.28"
        />
        <path
          d="M244 31 C239 58 247 94 274 111 C294 123 318 122 335 115"
          fill="none"
          stroke={`url(#${ids.curlRim})`}
          strokeWidth="3"
          strokeLinecap="round"
        />

        {/* Olhos arredondados escuros (respiro nítido acima do relógio) */}
        <circle cx="128" cy="158" r="18.5" fill="#1C1115" />
        <circle cx="244" cy="158" r="18.5" fill="#1C1115" />
        {/* Sorriso delicado vinho */}
        <path
          d="M169 184 Q186 196 203 184"
          fill="none"
          stroke="#7A0E2D"
          strokeWidth="8.5"
          strokeLinecap="round"
        />

        {/* Relógio analógico centralizado (folga clara abaixo do sorriso) */}
        <g fill="none" stroke="#6E0B28" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="186" cy="288" r="59" strokeWidth="8.5" fill="#FFFFFF" />
          {ticks.map((t, i) => (
            <line key={i} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} strokeWidth={t.strokeWidth} />
          ))}
          {/* Ponteiros (~12:22) */}
          <path d="M186 288 V254" strokeWidth="8.5" />
          <path d="M186 288 L205 310" strokeWidth="8.5" />
          <circle cx="186" cy="288" r="6.5" fill="#6E0B28" stroke="none" />
        </g>

        {/* Aba/adesivo branco bem arredondado atrás do check */}
        <g filter={`url(#${ids.lobeShadow})`}>
          <circle cx="328" cy="314" r="64" fill={`url(#${ids.bodyWhite})`} />
          <path
            d="M279 310 L316 347 L381 277"
            fill="none"
            stroke={`url(#${ids.bodyWhite})`}
            strokeWidth="72"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
        {/* Check vinho em destaque dentro da aba branca */}
        <g filter={`url(#${ids.checkShadow})`}>
          <path
            d="M279 310 L316 347 L381 277"
            fill="none"
            stroke={`url(#${ids.checkWine})`}
            strokeWidth="25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Brilho sutil superior no traço do check */}
          <path
            d="M280 308 L316 344 L380 275"
            fill="none"
            stroke="#DF4E72"
            strokeOpacity="0.42"
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </g>
    </svg>
  );
}

export function ZodynMascoteD({ className = "" }: { className?: string }) {
  return <MascoteD className={className} />;
}

export function ZodynMascoteDBranco({ className = "" }: { className?: string }) {
  return <MascoteD className={className} branco />;
}

// Símbolo Zodyn (logo aprovada 2026-12-26): calendário branco com faixa
// vermelha, argolas, relógio, órbita vermelha e selo de check quadrado.
export function ZodynLogoSymbol({
  className = "",
  branco = false,
}: {
  className?: string;
  branco?: boolean;
}) {
  const uid = useId().replace(/:/g, "");
  const red = `${uid}-red`;
  const clip = `${uid}-body`;
  void branco;
  return (
    <svg viewBox="0 0 120 120" className={className} role="img" aria-label="Zodyn">
      <defs>
        <linearGradient id={red} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#E8123F" />
          <stop offset="1" stopColor="#9E0B30" />
        </linearGradient>
        <clipPath id={clip}>
          <rect x="18" y="28" width="76" height="72" rx="14" />
        </clipPath>
      </defs>
      <ellipse
        cx="58"
        cy="68"
        rx="54"
        ry="19"
        transform="rotate(-18 58 68)"
        fill="none"
        stroke={`url(#${red})`}
        strokeWidth="5"
        strokeLinecap="round"
      />
      <rect
        x="18"
        y="28"
        width="76"
        height="72"
        rx="14"
        fill="#FFFFFF"
        stroke="#EFD3DA"
        strokeWidth="1.5"
      />
      <g clipPath={`url(#${clip})`}>
        <rect x="18" y="28" width="76" height="25" fill={`url(#${red})`} />
      </g>
      <rect
        x="35"
        y="15"
        width="10"
        height="23"
        rx="5"
        fill="#FFFFFF"
        stroke="#8E0A2C"
        strokeWidth="2"
      />
      <rect
        x="67"
        y="15"
        width="10"
        height="23"
        rx="5"
        fill="#FFFFFF"
        stroke="#8E0A2C"
        strokeWidth="2"
      />
      <circle cx="52" cy="74" r="18" fill="#FFFFFF" stroke="#4A0416" strokeWidth="6" />
      <path
        d="M52 74 V62 M52 74 H62"
        fill="none"
        stroke="#4A0416"
        strokeWidth="5.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <ellipse
        cx="58"
        cy="68"
        rx="54"
        ry="19"
        transform="rotate(-18 58 68)"
        fill="none"
        stroke={`url(#${red})`}
        strokeWidth="5"
        strokeLinecap="round"
        strokeDasharray="82 400"
        strokeDashoffset="-80"
      />
      <rect
        x="77"
        y="77"
        width="36"
        height="36"
        rx="11"
        fill={`url(#${red})`}
        stroke="#FFFFFF"
        strokeWidth="3"
      />
      <path
        d="M87 95 L93.5 101.5 L105 88"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="5.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// Wordmark Zodyn (fonte aprovada): Baloo 2 extra-bold, acento vermelho
// na barra inferior do Z, como na logo enviada.
export function ZodynWordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`font-logo font-extrabold leading-none tracking-[-0.01em] ${className}`}>
      <span className="relative inline-block">
        Z
        <span
          aria-hidden
          className="absolute bottom-[0.03em] left-[44%] right-[3%] h-[0.13em] rounded-full bg-gradient-to-r from-[#E8123F] to-[#9E0B30]"
        />
      </span>
      odyn
    </span>
  );
}
