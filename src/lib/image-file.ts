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
    if (scale === 1 && file.size <= 300 * 1024) {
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
