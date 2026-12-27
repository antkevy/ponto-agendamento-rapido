/**
 * Grafia apenas de exibição (o dado cadastrado não é alterado): a página
 * pública já mostrava "Sobrancelha", mas o painel exibia o cadastro cru
 * ("Sombrancelha") no catálogo, no Dinheiro e no Relatório.
 */
export function displayServiceName(name: string): string {
  return name.replace(/sombrancelhas?/gi, (match) => {
    const fixed = match.toLowerCase().endsWith("s") ? "sobrancelhas" : "sobrancelha";
    if (match === match.toUpperCase()) return fixed.toUpperCase();
    return match.charAt(0) === match.charAt(0).toUpperCase()
      ? fixed.charAt(0).toUpperCase() + fixed.slice(1)
      : fixed;
  });
}
