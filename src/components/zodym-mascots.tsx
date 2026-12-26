// Mascote Zodym D (folha da agenda) redesenhado em vetor a partir da prancha
// aprovada: inteiro, sem corte e nítido em qualquer tamanho (logo e hero).
function MascoteD({ className = "", branco = false }: { className?: string; branco?: boolean }) {
  const folha = branco ? "#ffffff" : "url(#zodym-vinho)";
  const traco = branco ? "#881337" : "#ffffff";
  const olho = branco ? "#171017" : "#ffffff";
  const check = branco ? "#B3123F" : "#ffffff";
  return (
    <svg
      viewBox="0 0 360 344"
      className={className}
      role="img"
      aria-label="Mascote Zodym"
      draggable={false}
    >
      <defs>
        <linearGradient id="zodym-vinho" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#A8113B" />
          <stop offset="1" stopColor="#6E0E2C" />
        </linearGradient>
        <linearGradient id="zodym-dobra" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#E85D7C" />
          <stop offset="1" stopColor="#B3123F" />
        </linearGradient>
      </defs>
      <path
        d="M138 14 H230 L290 80 V250 C318 256 344 276 342 302 C340 322 318 330 290 330 H138 C86 330 50 294 50 240 V104 C50 54 86 14 138 14 Z"
        fill={folha}
      />
      <path
        d="M230 14 L290 80 C258 88 232 66 229 38 C228 28 228 20 230 14 Z"
        fill="url(#zodym-dobra)"
      />
      <circle cx="126" cy="148" r="14" fill={olho} />
      <circle cx="224" cy="148" r="14" fill={olho} />
      <path
        d="M160 170 Q175 182 190 170"
        fill="none"
        stroke={traco}
        strokeWidth="7"
        strokeLinecap="round"
      />
      <g fill="none" stroke={traco} strokeLinecap="round">
        <circle cx="152" cy="258" r="50" strokeWidth="7" />
        <path
          d="M152 222 v10 M152 284 v10 M116 258 h10 M178 258 h10 M127 233 l7 7 M170 276 l7 7 M177 233 l-7 7 M134 276 l-7 7"
          strokeWidth="5"
        />
        <path d="M152 258 V232 M152 258 L172 274" strokeWidth="8" />
      </g>
      <path
        d="M270 290 L287 307 L318 270"
        fill="none"
        stroke={check}
        strokeWidth="15"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ZodymMascoteD({ className = "" }: { className?: string }) {
  return <MascoteD className={className} />;
}

export function ZodymMascoteDBranco({ className = "" }: { className?: string }) {
  return <MascoteD className={className} branco />;
}
