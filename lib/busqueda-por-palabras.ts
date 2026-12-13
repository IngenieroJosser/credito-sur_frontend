/**
 * Búsqueda por palabras para filtros locales.
 *
 * Misma regla que `busqueda-por-palabras.ts` del backend: cada palabra del
 * texto debe aparecer en AL MENOS un campo del registro (AND entre palabras,
 * OR entre campos), sin distinguir mayúsculas, tolerante a tildes y con los
 * espacios repetidos colapsados.
 *
 * "Jesús Rivas", "Rivas Jesús" y "jesus palacios" encuentran al mismo
 * cliente. Con una sola palabra el resultado es el `includes` de siempre,
 * pero insensible a mayúsculas y acentos.
 */

/** Minúsculas, sin tildes y con los espacios colapsados. */
export function normalizarBusqueda(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokensDeBusqueda(termino: string): string[] {
  const normalizado = normalizarBusqueda(termino);
  return normalizado ? normalizado.split(' ') : [];
}

/**
 * ¿El término aparece en alguno de los campos? Cada token del término debe
 * encontrarse en al menos un campo; los campos se comparan ya normalizados,
 * así que `null`/`undefined`/números se aceptan tal cual.
 */
export function coincideConBusqueda(
  campos: ReadonlyArray<string | number | null | undefined>,
  termino: string,
): boolean {
  const tokens = tokensDeBusqueda(termino);
  if (tokens.length === 0) return true;
  const llanos = campos
    .filter((c) => c !== null && c !== undefined && c !== '')
    .map((c) => normalizarBusqueda(String(c)));
  return tokens.every((token) => llanos.some((campo) => campo.includes(token)));
}
