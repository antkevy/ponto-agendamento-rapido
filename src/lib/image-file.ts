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
