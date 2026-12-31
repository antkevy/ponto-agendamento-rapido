import { useEffect, useRef, useState } from "react";
import { Check, ExternalLink, Loader2, MapPin, Minus, Plus, Search, Trash2 } from "lucide-react";

export type LatLng = { lat: number; lng: number };

const TILE = 256;
const MIN_ZOOM = 3;
const MAX_ZOOM = 19;
/* Esri World Imagery não tem imagem em zoom 19 em boa parte do interior
   (tile "Map data not yet available"). Satélite busca tile até 18 e
   amplia a imagem acima disso, sem perder o zoom do pin. */
const SATELLITE_MAX_TILE_ZOOM = 18;
/* Centro do Brasil: ponto de partida quando ainda não há pin nem busca. */
const DEFAULT_CENTER: LatLng = { lat: -14.235, lng: -51.9253 };

function project(p: LatLng, zoom: number) {
  const scale = TILE * 2 ** zoom;
  const sin = Math.sin((Math.max(-85.0511, Math.min(85.0511, p.lat)) * Math.PI) / 180);
  return {
    x: ((p.lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  };
}

function unproject(x: number, y: number, zoom: number): LatLng {
  const scale = TILE * 2 ** zoom;
  const lng = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return {
    lat: Math.max(-90, Math.min(90, lat)),
    lng: Math.max(-180, Math.min(180, lng)),
  };
}

/* ------------------------------------------------------------------ */
/* Busca de endereço (Nominatim)                                       */
/*                                                                     */
/* Endereço cadastrado costuma vir sem cidade/UF ("Rua X, 78 - Bairro") */
/* e uma consulta única falha ou acerta outra cidade. Por isso a busca */
/* tenta variações progressivas (completa → sem número → sem bairro),  */
/* usa a cidade do perfil quando existe e só marca o pin sozinha       */
/* quando o resultado é confiável; nos demais casos mostra candidatos  */
/* para o dono confirmar, sem mexer num pin já definido.               */
/* ------------------------------------------------------------------ */

const UF_NAMES: Record<string, string> = {
  AC: "Acre",
  AL: "Alagoas",
  AP: "Amapá",
  AM: "Amazonas",
  BA: "Bahia",
  CE: "Ceará",
  DF: "Distrito Federal",
  ES: "Espírito Santo",
  GO: "Goiás",
  MA: "Maranhão",
  MT: "Mato Grosso",
  MS: "Mato Grosso do Sul",
  MG: "Minas Gerais",
  PA: "Pará",
  PB: "Paraíba",
  PR: "Paraná",
  PE: "Pernambuco",
  PI: "Piauí",
  RJ: "Rio de Janeiro",
  RN: "Rio Grande do Norte",
  RS: "Rio Grande do Sul",
  RO: "Rondônia",
  RR: "Roraima",
  SC: "Santa Catarina",
  SP: "São Paulo",
  SE: "Sergipe",
  TO: "Tocantins",
};
const UF_CODES = Object.keys(UF_NAMES);

type ParsedAddress = {
  raw: string;
  street: string;
  houseNumber: string;
  neighborhood: string;
  city: string;
  /* Cidade veio escrita no endereço (não só do perfil). Sem ela, bairro
     homônimo de outro estado não pode virar candidato: só rua casando. */
  cityFromAddress: boolean;
  state: string;
  postcode: string;
};

type SearchAttempt = {
  precision: "house" | "street" | "neighborhood" | "city";
  params: Record<string, string>;
};

type NominatimResult = {
  place_id?: number;
  lat: string;
  lon: string;
  display_name?: string;
  class?: string;
  type?: string;
  importance?: number;
  address?: Record<string, string | undefined>;
};

type SearchCandidate = {
  key: string;
  point: LatLng;
  label: string;
  precisionLabel: string;
  score: number;
  confident: boolean;
  /* Centro da cidade/bairro: serve para aproximar o mapa, nunca para
     marcar o pin sozinho (o dono clica na rua exata). */
  centerOnly?: boolean;
};

function normalizeText(value: string | undefined | null): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function cleanPart(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/^[-–—/,\s]+|[-–—/,\s]+$/g, "")
    .trim();
}

function extractState(value: string): { text: string; state: string } {
  const match = value.match(
    new RegExp(`(?:^|[\\s,\\/-])(${UF_CODES.join("|")})(?=$|[\\s,.-])`, "i"),
  );
  if (match) {
    return {
      text: cleanPart(value.replace(match[0], " ")),
      state: match[1].toUpperCase(),
    };
  }
  /* Estado por extenso ("Brejo Santo, Ceará") também conta. */
  const normalized = normalizeText(value);
  for (const [code, name] of Object.entries(UF_NAMES)) {
    if (normalized === normalizeText(name)) return { text: "", state: code };
  }
  return { text: value, state: "" };
}

function parseAddress(address: string, profileCity?: string | null): ParsedAddress {
  const raw = address.trim().replace(/\s+/g, " ");
  const postcodeMatch = raw.match(/\b\d{5}-?\d{3}\b/);
  const postcode = postcodeMatch ? postcodeMatch[0].replace("-", "") : "";
  let rest = postcodeMatch ? raw.replace(postcodeMatch[0], " ") : raw;
  rest = rest.replace(/\bBrasil\b/gi, " ");

  const profile = extractState(cleanPart(profileCity ?? ""));
  const profileCityName = profile.text;

  const commaParts = rest.split(/[,;]/).map(cleanPart).filter(Boolean);
  const first = commaParts[0] ?? raw;
  const firstSegments = first
    .split(/\s+[-–—]\s+/)
    .map(cleanPart)
    .filter(Boolean);
  let street = firstSegments[0] ?? first;
  const tailSegments: string[] = [...firstSegments.slice(1)];
  for (const part of commaParts.slice(1)) {
    tailSegments.push(
      ...part
        .split(/\s+[-–—]\s+|\s+\/\s+/)
        .map(cleanPart)
        .filter(Boolean),
    );
  }

  let houseNumber = "";
  const numberPatterns = [/\bn[ºo°.]?\s*(\d+[a-z]?)\b/i, /\b(\d+[a-z]?)\s*$/];
  for (const pattern of numberPatterns) {
    const match = street.match(pattern);
    if (match) {
      houseNumber = match[1];
      street = cleanPart(street.replace(match[0], " "));
      break;
    }
  }
  if (!houseNumber && tailSegments.length) {
    const match = tailSegments[0].match(/^(\d+[a-z]?)\b/i);
    if (match) {
      houseNumber = match[1];
      tailSegments[0] = cleanPart(tailSegments[0].slice(match[0].length));
    }
  }

  let state = profile.state;
  const localityParts: string[] = [];
  for (const segment of tailSegments) {
    if (!segment || /^\d+[a-z]?$/i.test(segment)) continue;
    const extracted = extractState(segment);
    if (extracted.state) state = extracted.state;
    if (extracted.text) localityParts.push(extracted.text);
  }

  let neighborhood = "";
  let city = profileCityName;
  let cityFromAddress = false;
  if (localityParts.length >= 2) {
    neighborhood = localityParts[0];
    /* A cidade escrita no endereço vence a do perfil: o perfil pode ter
       cidade antiga/errada (ex.: cadastro feito em outra cidade) e isso
       fazia a busca ignorar a cidade que o dono acabou de digitar. */
    city = localityParts[localityParts.length - 1];
    cityFromAddress = true;
  } else if (localityParts.length === 1) {
    if (normalizeText(localityParts[0]) !== normalizeText(city)) {
      neighborhood = localityParts[0];
    }
  }

  return {
    raw,
    street,
    houseNumber,
    neighborhood,
    city,
    cityFromAddress,
    state,
    postcode,
  };
}

function buildSearchAttempts(parsed: ParsedAddress): SearchAttempt[] {
  const attempts: SearchAttempt[] = [];
  const seen = new Set<string>();
  const add = (precision: SearchAttempt["precision"], params: Record<string, string>) => {
    const cleaned = Object.fromEntries(
      Object.entries(params).filter(([, value]) => value.trim() !== ""),
    );
    const key = `${precision}:${JSON.stringify(cleaned)}`;
    if (!seen.has(key)) {
      seen.add(key);
      attempts.push({ precision, params: cleaned });
    }
  };
  const locality = [parsed.city, parsed.state].filter(Boolean).join(", ");
  const withBrazil = (parts: string[]) => [...parts.filter(Boolean), "Brasil"].join(", ");

  if (parsed.city) {
    add("house", {
      street: [parsed.houseNumber, parsed.street].filter(Boolean).join(" "),
      city: parsed.city,
      state: parsed.state ? UF_NAMES[parsed.state] : "",
      postalcode: parsed.postcode,
      country: "Brazil",
    });
  }
  add("house", {
    q: withBrazil([
      parsed.raw,
      normalizeText(parsed.raw).includes(normalizeText(parsed.city)) ? "" : parsed.city,
      parsed.state,
    ]),
  });
  if (parsed.city) {
    add("street", {
      street: parsed.street,
      city: parsed.city,
      state: parsed.state ? UF_NAMES[parsed.state] : "",
      country: "Brazil",
    });
  }
  add("street", {
    q: withBrazil([parsed.street, parsed.neighborhood, locality]),
  });
  add("street", { q: withBrazil([parsed.street, locality]) });
  /* Endereço sem "Rua" na frente ("Antônio Gerônimo da Silva, 78"):
     a consulta estruturada pode não casar; tenta com o prefixo. */
  if (
    !/^(rua|r\.|avenida|av\.|travessa|alameda|estrada|rodovia|praça|praca)\b/i.test(parsed.street)
  ) {
    add("street", {
      q: withBrazil([`Rua ${parsed.street}`, parsed.neighborhood, locality]),
    });
  }
  /* Rua sozinha no Brasil: descobre a rua mesmo se a cidade do cadastro
     estiver errada. Resultado vira candidato para confirmar, nunca pin
     automático sem casar cidade/bairro. */
  add("street", { q: withBrazil([parsed.street, parsed.neighborhood]) });
  add("street", { q: withBrazil([parsed.street]) });
  if (parsed.neighborhood && parsed.cityFromAddress) {
    add("neighborhood", {
      q: withBrazil([parsed.neighborhood, locality]),
    });
  }
  /* Último recurso: centro da cidade, para o mapa pelo menos abrir na
     cidade certa e o dono clicar na rua. Não marca pin. */
  if (parsed.city && parsed.cityFromAddress) {
    add("city", { q: withBrazil([parsed.city, parsed.state]) });
  }
  return attempts;
}

function streetCore(value: string | undefined): string {
  return normalizeText(value)
    .replace(
      /^(rua|r|avenida|av|travessa|tv|alameda|al|estrada|rodovia|rod|praca|pc|largo|beco|via)\s+/,
      "",
    )
    .trim();
}

function textMatches(expected: string, actual: string | undefined): boolean {
  const a = normalizeText(expected);
  const b = normalizeText(actual);
  return Boolean(a && b && (a === b || a.includes(b) || b.includes(a)));
}

function tokenOverlap(expected: string, actual: string | undefined): number {
  const a = new Set(
    streetCore(expected)
      .split(" ")
      .filter((t) => t.length > 2),
  );
  const b = new Set(
    streetCore(actual)
      .split(" ")
      .filter((t) => t.length > 2),
  );
  if (!a.size || !b.size) return 0;
  let hits = 0;
  for (const token of a) if (b.has(token)) hits++;
  return hits / a.size;
}

function scoreCandidate(
  result: NominatimResult,
  parsed: ParsedAddress,
  precision: SearchAttempt["precision"],
): SearchCandidate | null {
  const point = { lat: Number(result.lat), lng: Number(result.lon) };
  if (
    !Number.isFinite(point.lat) ||
    !Number.isFinite(point.lng) ||
    point.lat < -34 ||
    point.lat > 6 ||
    point.lng < -74 ||
    point.lng > -32
  ) {
    return null;
  }
  const addr = result.address ?? {};
  if (addr.country_code && addr.country_code.toLowerCase() !== "br") return null;

  const road = addr.road ?? addr.pedestrian ?? addr.footway ?? addr.path;
  const resultCity = addr.city ?? addr.town ?? addr.village ?? addr.municipality ?? addr.county;
  const resultNeighborhood =
    addr.suburb ?? addr.neighbourhood ?? addr.quarter ?? addr.city_district;
  const houseExact = Boolean(
    parsed.houseNumber &&
    addr.house_number &&
    normalizeText(parsed.houseNumber) === normalizeText(addr.house_number),
  );
  const roadExact = Boolean(road && streetCore(parsed.street) === streetCore(road));
  const roadOverlap = tokenOverlap(parsed.street, road);
  const cityMatch = textMatches(parsed.city, resultCity);
  const neighborhoodMatch = textMatches(parsed.neighborhood, resultNeighborhood);
  const stateMatch = Boolean(
    parsed.state &&
    (textMatches(UF_NAMES[parsed.state], addr.state) ||
      textMatches(parsed.state, addr["ISO3166-2-lvl4"]?.replace("BR-", ""))),
  );

  /* Sem cidade escrita no endereço, só rua correspondente entra.
     Bairro homônimo (ex.: Morro Dourado/RJ) ou centro de cidade de
     outro estado nunca aparece como "melhor resultado": nesse caso
     a busca pede a cidade em vez de sugerir o lugar errado. */
  if (!parsed.cityFromAddress && !roadExact && roadOverlap < 0.6) {
    return null;
  }

  let score = Math.min(10, (result.importance ?? 0) * 20);
  if (result.class === "building" || result.type === "house") score += 35;
  else if (result.class === "highway") score += 25;
  else if (result.type === "neighbourhood" || result.type === "suburb") score += 8;
  else if (["city", "town", "village"].includes(result.type ?? "")) score -= 15;

  if (houseExact) score += 45;
  else if (parsed.houseNumber && addr.house_number) score -= 30;
  if (roadExact) score += 40;
  else if (roadOverlap >= 0.6) score += 25;
  else if (road) score -= 15;
  if (neighborhoodMatch) score += 20;
  else if (parsed.neighborhood && resultNeighborhood) score -= 8;
  if (parsed.city) score += cityMatch ? 30 : -45;
  if (parsed.state) score += stateMatch ? 15 : -45;
  if (parsed.postcode && addr.postcode) {
    score += normalizeText(parsed.postcode) === normalizeText(addr.postcode) ? 20 : -10;
  }
  score +=
    precision === "house"
      ? 10
      : precision === "neighborhood"
        ? -25
        : precision === "city"
          ? -40
          : 0;

  const isCityResult = ["city", "town", "village", "municipality"].includes(result.type ?? "");
  const centerOnly = Boolean(
    precision === "city" ||
    (isCityResult && !road) ||
    (precision === "neighborhood" && !road && neighborhoodMatch),
  );
  if (centerOnly && cityMatch) score += 60;

  const confident = Boolean(
    !centerOnly &&
    houseExact &&
    (roadExact || roadOverlap >= 0.6) &&
    (cityMatch || neighborhoodMatch || (!parsed.city && !parsed.neighborhood)) &&
    score >= 95,
  );
  const precisionLabel = houseExact
    ? "Número encontrado"
    : roadExact || roadOverlap >= 0.6
      ? "Rua encontrada"
      : centerOnly && cityMatch
        ? "Cidade encontrada — clique na rua"
        : neighborhoodMatch
          ? "Bairro encontrado"
          : "Confira o local";

  return {
    key: String(
      result.place_id ??
        `${point.lat.toFixed(6)},${point.lng.toFixed(6)}:${result.display_name ?? ""}`,
    ),
    point,
    label: result.display_name ?? "Local sem descrição",
    precisionLabel,
    score,
    confident,
    centerOnly,
  };
}

export function LocationMapPicker({
  value,
  address,
  city,
  onChange,
}: {
  value: LatLng | null;
  address: string;
  /* Cidade do perfil (pode vir "Cidade - UF"); ajuda quando o endereço
     físico foi cadastrado sem cidade/UF. */
  city?: string | null;
  onChange: (next: LatLng | null) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 288 });
  const [center, setCenter] = useState<LatLng>(value ?? DEFAULT_CENTER);
  const [zoom, setZoom] = useState(value ? 16 : 4);
  const [searching, setSearching] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<SearchCandidate[]>([]);
  const [satellite, setSatellite] = useState(false);
  const dragRef = useRef<{
    mode: "pan" | "pin";
    startX: number;
    startY: number;
    center: LatLng;
    moved: boolean;
  } | null>(null);
  const lastEmittedRef = useRef<LatLng | null>(value);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* Pin carregado do servidor (ou removido) recentraliza; o que o próprio
     mapa emitiu durante o arrasto não pode puxar o centro de volta. */
  useEffect(() => {
    const last = lastEmittedRef.current;
    const same =
      (value === null && last === null) ||
      (value !== null &&
        last !== null &&
        Math.abs(value.lat - last.lat) < 1e-9 &&
        Math.abs(value.lng - last.lng) < 1e-9);
    if (!same && value) {
      setCenter(value);
      setZoom((z) => Math.max(z, 16));
    }
    lastEmittedRef.current = value;
  }, [value]);

  /* Candidatos são da busca anterior: endereço/cidade mudou, some a lista. */
  useEffect(() => {
    setCandidates([]);
  }, [address, city]);

  function emit(next: LatLng | null) {
    lastEmittedRef.current = next;
    onChange(next);
  }

  function pointFromEvent(e: React.PointerEvent): LatLng {
    const rect = boxRef.current!.getBoundingClientRect();
    const c = project(center, zoom);
    return unproject(
      c.x + (e.clientX - rect.left - rect.width / 2),
      c.y + (e.clientY - rect.top - rect.height / 2),
      zoom,
    );
  }

  function onPointerDown(e: React.PointerEvent) {
    if ((e.target as HTMLElement).closest("[data-map-control]")) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const onPin = Boolean((e.target as HTMLElement).closest("[data-map-pin]"));
    dragRef.current = {
      mode: onPin ? "pin" : "pan",
      startX: e.clientX,
      startY: e.clientY,
      center,
      moved: false,
    };
  }

  function onPointerMove(e: React.PointerEvent) {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
    if (!drag.moved) return;
    if (drag.mode === "pin") {
      emit(pointFromEvent(e));
    } else {
      const c = project(drag.center, zoom);
      setCenter(unproject(c.x - dx, c.y - dy, zoom));
    }
  }

  function onPointerUp(e: React.PointerEvent) {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    /* Clique (sem arrastar) no mapa marca o pin naquele ponto. */
    if (drag.mode === "pan" && !drag.moved) {
      emit(pointFromEvent(e));
      setStatus("Local marcado. Arraste o pin para ajustar e salve o perfil.");
    }
  }

  function chooseCandidate(candidate: SearchCandidate) {
    setCandidates([]);
    setCenter(candidate.point);
    if (candidate.centerOnly) {
      /* Só aproxima da cidade/bairro: pin continua como estava e o dono
         clica na rua exata. */
      setZoom(15);
      setStatus(
        "Mapa aproximado da cidade. Arraste até a rua do negócio e clique no local exato para marcar o pin.",
      );
      return;
    }
    setZoom(17);
    emit(candidate.point);
    setStatus(
      "Local marcado a partir do resultado escolhido. Arraste o pin até a porta do negócio e salve.",
    );
  }

  async function searchAddress() {
    const parsed = parseAddress(address, city);
    if (!parsed.raw) {
      setStatus("Digite o endereço físico acima e toque em buscar.");
      return;
    }
    setSearching(true);
    setCandidates([]);
    setStatus("Buscando o endereço no mapa…");
    const attempts = buildSearchAttempts(parsed);
    const foundByKey = new Map<string, SearchCandidate>();
    let rateLimited = false;
    try {
      for (let index = 0; index < attempts.length; index++) {
        const attempt = attempts[index];
        if (index > 0) {
          setStatus(
            `Não achei de primeira. Tentando outra variação do endereço (${index + 1} de ${attempts.length})…`,
          );
          /* Nominatim pede no máximo 1 consulta por segundo. */
          await new Promise((resolve) => setTimeout(resolve, 1100));
        }
        const params = new URLSearchParams({
          format: "jsonv2",
          limit: "5",
          addressdetails: "1",
          countrycodes: "br",
          "accept-language": "pt-BR",
          ...attempt.params,
        });
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        let data: NominatimResult[] = [];
        try {
          const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
            headers: { Accept: "application/json" },
            signal: controller.signal,
          });
          if (res.status === 429) {
            rateLimited = true;
            break;
          }
          if (!res.ok) continue;
          data = (await res.json()) as NominatimResult[];
        } catch {
          continue;
        } finally {
          clearTimeout(timeout);
        }

        for (const result of data) {
          const candidate = scoreCandidate(result, parsed, attempt.precision);
          if (!candidate) continue;
          const previous = foundByKey.get(candidate.key);
          if (!previous || candidate.score > previous.score) {
            foundByKey.set(candidate.key, candidate);
          }
        }

        const ranked = [...foundByKey.values()].sort((a, b) => b.score - a.score);
        const top = ranked[0];
        const margin = top ? top.score - (ranked[1]?.score ?? 0) : 0;
        if (top?.confident && (ranked.length === 1 || margin >= 20)) {
          chooseCandidate(top);
          setStatus(
            "Endereço encontrado com o número. Arraste o pin até a porta do negócio e salve.",
          );
          return;
        }
        /* Rua forte na cidade certa já basta para mostrar/centralizar:
           não precisa gastar as demais variações (1s cada). */
        if (top && !top.centerOnly && top.score >= 110 && (ranked.length === 1 || margin >= 20)) {
          break;
        }
      }

      /* Mesma rua em vários segmentos vira um candidato só. */
      const deduped = new Map<string, SearchCandidate>();
      for (const candidate of foundByKey.values()) {
        const nearKey = `${candidate.point.lat.toFixed(3)},${candidate.point.lng.toFixed(3)}`;
        const previous = deduped.get(nearKey);
        if (!previous || candidate.score > previous.score) {
          deduped.set(nearKey, candidate);
        }
      }
      const ranked = [...deduped.values()].sort((a, b) => b.score - a.score).slice(0, 5);
      if (ranked.length) {
        setCandidates(ranked);
        /* Centraliza no melhor resultado para a cidade/rua aparecer no
           mapa, sem marcar pin nem mexer num pin já definido. */
        setCenter(ranked[0].point);
        setZoom(ranked[0].centerOnly ? 14 : 16);
        setStatus(
          ranked[0].centerOnly
            ? "A rua não foi encontrada no mapa, mas aproximei da cidade. Arraste até a rua do negócio e clique no local exato — ou escolha um resultado abaixo."
            : "Encontrei possibilidades, mas nenhuma confiável o bastante para marcar sozinha. O mapa já está no melhor resultado: escolha o certo abaixo — o pin atual não foi alterado.",
        );
        return;
      }
      setStatus(
        rateLimited
          ? "A busca no mapa atingiu o limite do momento. Aguarde um pouco ou clique no local exato."
          : parsed.cityFromAddress
            ? "Endereço não encontrado, mesmo tentando sem número e sem bairro. Confira a grafia ou clique no local exato do mapa."
            : "Não encontrei essa rua sem a cidade. Acrescente cidade e UF no endereço (ex.: Rua X, 78 - Bairro, Cidade - UF) ou clique no local exato do mapa.",
      );
    } finally {
      setSearching(false);
    }
  }

  const centerPx = project(center, zoom);
  const tileZoom = satellite ? Math.min(zoom, SATELLITE_MAX_TILE_ZOOM) : zoom;
  const tileScale = 2 ** (zoom - tileZoom);
  const tileSize = TILE * tileScale;
  const tiles: Array<{ key: string; src: string; left: number; top: number }> = [];
  if (size.w > 0) {
    const maxTile = 2 ** tileZoom;
    const x0 = Math.floor((centerPx.x - size.w / 2) / tileSize);
    const x1 = Math.floor((centerPx.x + size.w / 2) / tileSize);
    const y0 = Math.floor((centerPx.y - size.h / 2) / tileSize);
    const y1 = Math.floor((centerPx.y + size.h / 2) / tileSize);
    for (let ty = y0; ty <= y1; ty++) {
      if (ty < 0 || ty >= maxTile) continue;
      for (let tx = x0; tx <= x1; tx++) {
        const wrapped = ((tx % maxTile) + maxTile) % maxTile;
        tiles.push({
          key: `${tileZoom}/${tx}/${ty}`,
          src: satellite
            ? `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${tileZoom}/${ty}/${wrapped}`
            : `https://tile.openstreetmap.org/${tileZoom}/${wrapped}/${ty}.png`,
          left: tx * tileSize - centerPx.x + size.w / 2,
          top: ty * tileSize - centerPx.y + size.h / 2,
        });
      }
    }
  }

  const pinPx = value ? project(value, zoom) : null;
  const pinLeft = pinPx ? pinPx.x - centerPx.x + size.w / 2 : 0;
  const pinTop = pinPx ? pinPx.y - centerPx.y + size.h / 2 : 0;

  const controlCls =
    "flex h-11 w-11 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-[var(--shadow-card)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold ${
            value ? "bg-foreground text-background" : "bg-muted text-muted-foreground"
          }`}
        >
          {value ? <Check className="h-3.5 w-3.5" /> : <MapPin className="h-3.5 w-3.5" />}
          {value ? "Local exato definido" : "Local exato não definido"}
        </span>
        <button
          type="button"
          onClick={searchAddress}
          disabled={searching}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border bg-card px-4 text-sm font-semibold text-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
        >
          {searching ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Search className="h-4 w-4" />
          )}
          {searching ? "Buscando endereço…" : "Buscar endereço no mapa"}
        </button>
        {value && (
          <>
            <a
              href={`https://www.google.com/maps?q=${value.lat},${value.lng}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border bg-card px-4 text-sm font-semibold text-foreground transition-opacity hover:opacity-90"
            >
              <ExternalLink className="h-4 w-4" />
              Ver no mapa
            </a>
            <button
              type="button"
              onClick={() => {
                emit(null);
                setStatus("Local removido. Salve o perfil para confirmar.");
              }}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border bg-card px-4 text-sm font-semibold text-destructive transition-opacity hover:opacity-90"
            >
              <Trash2 className="h-4 w-4" />
              Remover local
            </button>
          </>
        )}
      </div>

      {candidates.length > 0 && (
        <div className="space-y-2" aria-label="Resultados possíveis da busca">
          <p className="text-sm font-medium">Qual destes é o local do negócio?</p>
          {candidates.map((candidate) => (
            <button
              key={candidate.key}
              type="button"
              onClick={() => chooseCandidate(candidate)}
              className="flex min-h-11 w-full items-start gap-2 rounded-2xl border border-border bg-card px-3 py-2.5 text-left transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block break-words text-sm font-medium leading-snug">
                  {candidate.label}
                </span>
                <span className="mt-1 inline-flex rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                  {candidate.precisionLabel}
                </span>
              </span>
            </button>
          ))}
          <p className="text-xs text-muted-foreground">
            Nenhum é o local certo? Não escolha nenhum: arraste o mapa e clique no ponto exato.
          </p>
        </div>
      )}

      <div
        ref={boxRef}
        role="application"
        aria-label="Mapa para marcar o local exato do negócio. Clique para marcar, arraste o pin para ajustar."
        className="relative h-72 w-full touch-none select-none overflow-hidden rounded-3xl border border-border bg-muted"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (dragRef.current = null)}
        onDoubleClick={() => setZoom((z) => Math.min(MAX_ZOOM, z + 1))}
      >
        <div
          className={`absolute inset-0 ${satellite ? "" : "dark:[filter:invert(90%)_hue-rotate(180deg)]"}`}
        >
          {tiles.map((t) => (
            <img
              key={t.key}
              src={t.src}
              alt=""
              draggable={false}
              className="absolute max-w-none"
              style={{ left: t.left, top: t.top, width: tileSize, height: tileSize }}
            />
          ))}
        </div>

        {value && (
          <button
            type="button"
            data-map-pin
            aria-label="Pin do local exato. Arraste ou use as setas do teclado para ajustar."
            className="absolute z-10 flex h-11 w-11 -translate-x-1/2 -translate-y-full cursor-grab items-start justify-center text-destructive drop-shadow-[0_2px_4px_rgba(0,0,0,0.45)] active:cursor-grabbing"
            style={{ left: pinLeft, top: pinTop }}
            onKeyDown={(e) => {
              const step = 20 / 2 ** zoom;
              const moves: Record<string, LatLng> = {
                ArrowUp: { lat: value.lat + step, lng: value.lng },
                ArrowDown: { lat: value.lat - step, lng: value.lng },
                ArrowLeft: { lat: value.lat, lng: value.lng - step },
                ArrowRight: { lat: value.lat, lng: value.lng + step },
              };
              const next = moves[e.key];
              if (next) {
                e.preventDefault();
                emit(next);
                setCenter(next);
              }
            }}
          >
            <MapPin className="h-10 w-10 fill-current" />
          </button>
        )}

        <div
          data-map-control
          className="absolute left-3 top-3 z-10 flex overflow-hidden rounded-full border border-border bg-card shadow-[var(--shadow-card)]"
          role="group"
          aria-label="Tipo de mapa"
        >
          {(["Mapa", "Satélite"] as const).map((label) => {
            const active = satellite === (label === "Satélite");
            return (
              <button
                key={label}
                type="button"
                aria-pressed={active}
                onClick={() => setSatellite(label === "Satélite")}
                className={`min-h-11 px-4 text-sm font-semibold transition-colors ${active ? "bg-primary text-primary-foreground" : "text-foreground hover:opacity-80"}`}
              >
                {label}
              </button>
            );
          })}
        </div>
        <div data-map-control className="absolute right-3 top-3 z-10 flex flex-col gap-2">
          <button
            type="button"
            aria-label="Aproximar mapa"
            className={controlCls}
            onClick={() => setZoom((z) => Math.min(MAX_ZOOM, z + 1))}
          >
            <Plus className="h-5 w-5" />
          </button>
          <button
            type="button"
            aria-label="Afastar mapa"
            className={controlCls}
            onClick={() => setZoom((z) => Math.max(MIN_ZOOM, z - 1))}
          >
            <Minus className="h-5 w-5" />
          </button>
        </div>

        <a
          data-map-control
          href={satellite ? "https://www.esri.com" : "https://www.openstreetmap.org/copyright"}
          target="_blank"
          rel="noreferrer"
          className="absolute bottom-2 right-2 z-10 rounded bg-background/85 px-1.5 py-0.5 text-[10px] text-muted-foreground"
        >
          {satellite ? "Imagens © Esri" : "© OpenStreetMap"}
        </a>
        {!value && (
          <p className="pointer-events-none absolute bottom-3 left-3 z-10 max-w-[75%] rounded-full bg-background/90 px-3 py-1.5 text-xs font-medium text-foreground">
            Busque o endereço ou clique no local exato
          </p>
        )}
      </div>

      <p aria-live="polite" className="text-xs text-muted-foreground">
        {status ??
          "Arraste o mapa para navegar, clique para marcar e arraste o pin até a porta. O cliente abre esse ponto exato no mapa."}
      </p>
    </div>
  );
}
