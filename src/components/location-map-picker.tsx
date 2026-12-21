import { useEffect, useRef, useState } from "react";
import {
  Check,
  ExternalLink,
  Loader2,
  MapPin,
  Minus,
  Plus,
  Search,
  Trash2,
} from "lucide-react";

export type LatLng = { lat: number; lng: number };

const TILE = 256;
const MIN_ZOOM = 3;
const MAX_ZOOM = 19;
/* Centro do Brasil: ponto de partida quando ainda não há pin nem busca. */
const DEFAULT_CENTER: LatLng = { lat: -14.235, lng: -51.9253 };

function project(p: LatLng, zoom: number) {
  const scale = TILE * 2 ** zoom;
  const sin = Math.sin(
    (Math.max(-85.0511, Math.min(85.0511, p.lat)) * Math.PI) / 180,
  );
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

export function LocationMapPicker({
  value,
  address,
  onChange,
}: {
  value: LatLng | null;
  address: string;
  onChange: (next: LatLng | null) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 288 });
  const [center, setCenter] = useState<LatLng>(value ?? DEFAULT_CENTER);
  const [zoom, setZoom] = useState(value ? 16 : 4);
  const [searching, setSearching] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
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
    const ro = new ResizeObserver(() =>
      setSize({ w: el.clientWidth, h: el.clientHeight }),
    );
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

  async function searchAddress() {
    const q = address.trim();
    if (!q) {
      setStatus("Digite o endereço físico acima e toque em buscar.");
      return;
    }
    setSearching(true);
    setStatus(null);
    try {
      const url =
        "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=br&q=" +
        encodeURIComponent(q);
      const res = await fetch(url, { headers: { Accept: "application/json" } });
      const data = (await res.json()) as Array<{ lat: string; lon: string }>;
      if (!data.length) {
        setStatus(
          "Endereço não encontrado no mapa. Arraste até o local e clique para marcar.",
        );
        return;
      }
      const found = { lat: Number(data[0].lat), lng: Number(data[0].lon) };
      setCenter(found);
      setZoom(17);
      emit(found);
      setStatus("Encontrado. Arraste o pin até a porta do negócio e salve.");
    } catch {
      setStatus(
        "Não foi possível buscar agora. Arraste o mapa e clique no local.",
      );
    } finally {
      setSearching(false);
    }
  }

  const centerPx = project(center, zoom);
  const tiles: Array<{ key: string; src: string; left: number; top: number }> =
    [];
  if (size.w > 0) {
    const maxTile = 2 ** zoom;
    const x0 = Math.floor((centerPx.x - size.w / 2) / TILE);
    const x1 = Math.floor((centerPx.x + size.w / 2) / TILE);
    const y0 = Math.floor((centerPx.y - size.h / 2) / TILE);
    const y1 = Math.floor((centerPx.y + size.h / 2) / TILE);
    for (let ty = y0; ty <= y1; ty++) {
      if (ty < 0 || ty >= maxTile) continue;
      for (let tx = x0; tx <= x1; tx++) {
        const wrapped = ((tx % maxTile) + maxTile) % maxTile;
        tiles.push({
          key: `${zoom}/${tx}/${ty}`,
          src: `https://tile.openstreetmap.org/${zoom}/${wrapped}/${ty}.png`,
          left: tx * TILE - centerPx.x + size.w / 2,
          top: ty * TILE - centerPx.y + size.h / 2,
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
            value
              ? "bg-foreground text-background"
              : "bg-muted text-muted-foreground"
          }`}
        >
          {value ? (
            <Check className="h-3.5 w-3.5" />
          ) : (
            <MapPin className="h-3.5 w-3.5" />
          )}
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
          Buscar endereço no mapa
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
        <div className="absolute inset-0 dark:[filter:invert(90%)_hue-rotate(180deg)]">
          {tiles.map((t) => (
            <img
              key={t.key}
              src={t.src}
              alt=""
              draggable={false}
              className="absolute h-64 w-64 max-w-none"
              style={{ left: t.left, top: t.top }}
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
          className="absolute right-3 top-3 z-10 flex flex-col gap-2"
        >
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
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noreferrer"
          className="absolute bottom-2 right-2 z-10 rounded bg-background/85 px-1.5 py-0.5 text-[10px] text-muted-foreground"
        >
          © OpenStreetMap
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
