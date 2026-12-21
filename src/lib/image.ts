/**
 * Normaliza URLs de imagem do Supabase Storage para exibição.
 *
 * O bucket brand-assets é público (migração 20260806100000), então usamos
 * /storage/v1/object/public/... diretamente. A transformação de imagem
 * (/storage/v1/render/image/...) é um recurso pago do Supabase e pode não
 * estar habilitada no projeto (403 FeatureNotEnabled): quando isso acontece
 * o <img> recebe um JSON de erro no lugar da imagem. Por isso não usamos mais
 * a transformação; `width`/`quality` ficam na assinatura para não alterar
 * todos os chamadores e permitir reativá-la no futuro.
 *
 * URLs de buckets privados (ou não reconhecidas) são devolvidas intactas.
 */
export function optimizedImageUrl(
  url: string | null | undefined,
  width = 400,
  quality = 75,
): string | null {
  if (!url) return null;
  // Sem transformação de imagem: parâmetros mantidos por compatibilidade.
  void width;
  void quality;
  const withoutQuery = url.split("?")[0];
  const marker = "/storage/v1/object/sign/";
  const idx = withoutQuery.indexOf(marker);
  if (idx === -1) return url;
  // Só o brand-assets é público; buckets privados continuam com a signed URL.
  if (!withoutQuery.slice(idx + marker.length).startsWith("brand-assets/")) return url;
  return withoutQuery.replace(marker, "/storage/v1/object/public/");
}

/** Extrai o caminho do arquivo no bucket a partir de uma URL (assinada ou pública). */
export function storagePathFromUrl(url: string | null | undefined, bucket = "brand-assets") {
  if (!url) return null;
  const escapedBucket = bucket.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = url.match(new RegExp(`/storage/v1/object/(?:sign|public)/${escapedBucket}/([^?]+)`));
  if (!m?.[1]) return null;

  let path: string;
  try {
    path = decodeURIComponent(m[1]);
  } catch {
    return null;
  }

  // Só aceita o formato gerado pelo app: <user-id>/<pasta>/<arquivo>.
  // Isso bloqueia caminhos relativos/encodedados que tentem sair da pasta do dono.
  const parts = path.split("/");
  if (parts.length < 3 || parts.some((part) => !part || part === "." || part === "..")) {
    return null;
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(parts[0])) {
    return null;
  }
  return path;
}

const preloaded = new Set<string>();

/** Aquece o cache do navegador com as imagens que serão exibidas em seguida. */
export function preloadImages(urls: Array<string | null | undefined>, limit = 12) {
  if (typeof window === "undefined") return;
  for (const raw of urls) {
    if (preloaded.size >= limit) break;
    const url = optimizedImageUrl(raw, 512);
    if (!url || preloaded.has(url)) continue;
    preloaded.add(url);
    const img = new Image();
    img.decoding = "async";
    img.src = url;
  }
}
