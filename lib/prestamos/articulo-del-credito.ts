/**
 * El nombre del articulo que financia un credito, para la cabecera del expediente.
 *
 * ── Por que hace falta un sitio para esto ───────────────────────────────────
 *
 * Las cinco pantallas que abren el expediente armaban el campo `producto` cada
 * una a su manera, y tres de ellas caian en `data.tipoPrestamo` cuando el
 * credito no tenia producto vinculado. Eso pintaba la palabra "ARTICULO" donde
 * deberia ir el nombre del televisor: un identificador tecnico en la cara del
 * cobrador. Los creditos cargados desde cartera vieja no cuelgan de `Producto`
 * sino de `ArticuloHistorico`, asi que ninguna de las tres podia nombrar el
 * articulo aunque el dato estuviera guardado.
 *
 * Aqui se decide una sola vez que es un nombre y que es un identificador.
 */

/** Lo que el backend guarda de un articulo que ya no esta en inventario. */
export type ArticuloHistoricoDelCredito = {
  referencia?: string | null;
  codigoOrigen?: string | null;
  descripcion?: string | null;
};

export type ArticuloDelCredito = {
  /** Nombre comercial legible, o null si no hay ninguno que merezca pantalla. */
  nombre: string | null;
  /** Codigo comercial del articulo, o null. */
  codigo: string | null;
};

/*
 * Palabras que el sistema usa para clasificar, no para nombrar. Si una de
 * estas llega como nombre del articulo, es que arriba se cayo al tipo de
 * credito y no hay articulo que mostrar.
 */
const IDENTIFICADORES_TECNICOS = new Set([
  'ARTICULO',
  'ARTÍCULO',
  'EFECTIVO',
  'PRESTAMO',
  'PRÉSTAMO',
  'CREDITO',
  'CRÉDITO',
  'CREDITO ARTICULO',
  'CRÉDITO ARTÍCULO',
  'PRESTAMO PERSONAL',
  'PRÉSTAMO PERSONAL',
  'ERROR',
]);

const PARECE_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/*
 * `IMP-11811948-1` o `temp-1796...`: referencias de importacion y de cola
 * offline. Identifican la fila, no el televisor.
 */
const PARECE_REFERENCIA = /^(IMP|TEMP|REF|LOTE)[-_]/i;

const esNombreUsable = (valor: unknown): valor is string => {
  if (typeof valor !== 'string') return false;
  const limpio = valor.trim();
  if (limpio.length < 2) return false;
  if (IDENTIFICADORES_TECNICOS.has(limpio.toUpperCase())) return false;
  if (PARECE_UUID.test(limpio)) return false;
  if (PARECE_REFERENCIA.test(limpio)) return false;
  return true;
};

const texto = (valor: unknown): string | null => {
  if (typeof valor === 'number' && Number.isFinite(valor)) return String(valor);
  if (typeof valor !== 'string') return null;
  const limpio = valor.trim();
  return limpio.length > 0 ? limpio : null;
};

/**
 * El codigo comercial que viene en la respuesta del backend, sin pelearse con
 * el tipo: las cinco pantallas reciben `data` sin tipar y `data.producto` sale
 * como `unknown`, asi que cada una se inventaba un cast.
 */
export function codigoDeProducto(producto: unknown): string | undefined {
  if (!producto || typeof producto !== 'object') return undefined;
  const codigo = (producto as { codigo?: unknown }).codigo;
  return texto(codigo) ?? undefined;
}

/**
 * Nombre y codigo del articulo financiado.
 *
 * Primero el producto vivo del catalogo; si el articulo ya no existe, el
 * nombre historico que se conservo al importar. Nunca una referencia ni un id.
 */
export function describirArticuloDelCredito(entrada: {
  producto?: string | { nombre?: string | null; codigo?: string | null } | null;
  productoCodigo?: string | null;
  articuloHistorico?: ArticuloHistoricoDelCredito | null;
}): ArticuloDelCredito {
  const { producto, productoCodigo, articuloHistorico } = entrada;

  const nombreProducto =
    typeof producto === 'string' ? producto : producto?.nombre;

  const candidatos = [nombreProducto, articuloHistorico?.descripcion];
  const nombre = candidatos.find(esNombreUsable) ?? null;

  const codigo =
    texto(productoCodigo) ??
    texto(typeof producto === 'string' ? null : producto?.codigo) ??
    texto(articuloHistorico?.codigoOrigen);

  return { nombre: nombre ? nombre.trim() : null, codigo };
}

/**
 * La linea de la cabecera del expediente, con el articulo al lado del tipo.
 *
 * Sin articulo que nombrar devuelve solo el tipo, que es lo que se ensenaba
 * antes: una cabecera a medias es mejor que una con la palabra ARTICULO.
 */
export function tituloDelCredito(
  esArticulo: boolean,
  articulo: ArticuloDelCredito,
): string {
  const tipo = esArticulo ? 'Crédito de Artículo' : 'Préstamo de Efectivo';
  if (!esArticulo || !articulo.nombre) return tipo;
  return `${tipo} — ${articulo.nombre}`;
}
