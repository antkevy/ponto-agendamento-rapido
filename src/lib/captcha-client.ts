/** Em produção, sem token não chama a API (o servidor recusaria igual). */
export function requireCaptchaTokenProd(token: string | null): void {
  if (import.meta.env.PROD && !token) {
    throw new Error("Conclua a verificação de segurança antes de continuar.");
  }
}
