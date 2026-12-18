/** Metas de faturamento (em centavos) — mesmos limiares do TTime. */
export const MEDALS = [
  { cents: 1_000_000, key: "bronze", label: "Bronze" }, // R$ 10.000
  { cents: 2_500_000, key: "prata", label: "Prata" }, // R$ 25.000
  { cents: 5_000_000, key: "ouro", label: "Ouro" }, // R$ 50.000
  { cents: 10_000_000, key: "esmeralda", label: "Esmeralda" }, // R$ 100.000
] as const;
