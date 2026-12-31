/** Regras de imagem do brand-assets: as mesmas do bucket no Supabase. */
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
export const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export const IMAGE_ACCEPT = ALLOWED_IMAGE_TYPES.join(",");

/** Mensagem de erro do arquivo, ou null se ele é aceitável. */
export function imageFileProblem(file: File): string | null {
  if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return "Use uma imagem PNG, JPG ou WEBP.";
  }
  if (file.size > MAX_IMAGE_BYTES) return "Imagem muito grande (máx 3 MB).";
  return null;
}

/**
 * Tipo real pelos magic bytes (primeiros 12 bytes), ou null se não é
 * PNG/JPEG/WebP. file.type é metadata declarada pelo sistema e pode
 * ser forjada (ex.: HTML renomeado para .png); a assinatura não.
 */
export function detectImageType(bytes: Uint8Array): (typeof ALLOWED_IMAGE_TYPES)[number] | null {
  const startsWith = (sig: number[], offset = 0) => sig.every((b, i) => bytes[offset + i] === b);
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  // JPEG: FF D8 FF
  if (startsWith([0xff, 0xd8, 0xff])) return "image/jpeg";
  // WebP: "RIFF" + tamanho (4 bytes) + "WEBP"
  if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) {
    return "image/webp";
  }
  return null;
}

/**
 * Confere a assinatura do arquivo contra o tipo declarado. Lê só os
 * primeiros 12 bytes, antes de qualquer preparo/upload. Falha de
 * leitura também recusa: sem provar que é imagem, não sobe.
 */
export async function imageMagicProblem(file: File): Promise<string | null> {
  try {
    const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    if (detectImageType(head) !== file.type) {
      return "O arquivo não é uma imagem PNG, JPG ou WEBP válida.";
    }
    return null;
  } catch {
    return "Não foi possível ler o arquivo. Tente outra imagem.";
  }
}

/**
 * Reduz a imagem no navegador antes do upload. Sem isto, uma foto de até
 * 3 MB era servida integralmente até para miniaturas de 48px (a
 * transformação do Supabase é paga e está desligada), causando o delay
 * percebido ao abrir catálogo/equipe. WebP mantém transparência; qualquer
 * falha devolve o arquivo original, nunca bloqueia o envio.
 */
export async function prepareImageForUpload(file: File, maxDimension = 800): Promise<File> {
  try {
    if (typeof createImageBitmap !== "function" || typeof document === "undefined") return file;
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    // WebP pequeno já está otimizado. PNG/JPEG mesmo abaixo de 300 KB
    // ainda tenta reencodar: foto de câmera em JPEG/PNG costuma cair
    // muito em WebP; se não cair, o original é mantido (abaixo).
    if (scale === 1 && file.type === "image/webp" && file.size <= 300 * 1024) {
      bitmap.close();
      return file;
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      return file;
    }
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.82),
    );
    if (!blob || blob.size >= file.size) return file;
    const name = file.name.replace(/\.[^.]+$/, "") + ".webp";
    return new File([blob], name, { type: "image/webp", lastModified: Date.now() });
  } catch {
    return file;
  }
}
