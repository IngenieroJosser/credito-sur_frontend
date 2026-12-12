import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import ts from 'typescript'

function nombresDeRedirectImportados(fuente: ts.SourceFile): Set<string> {
  const nombres = new Set<string>()
  for (const nodo of fuente.statements) {
    if (!ts.isImportDeclaration(nodo) || !ts.isStringLiteral(nodo.moduleSpecifier) ||
        nodo.moduleSpecifier.text !== 'next/navigation' || nodo.importClause?.isTypeOnly) continue
    const bindings = nodo.importClause?.namedBindings
    if (!bindings || !ts.isNamedImports(bindings)) continue
    for (const elemento of bindings.elements) {
      if (!elemento.isTypeOnly && (elemento.propertyName ?? elemento.name).text === 'redirect') {
        nombres.add(elemento.name.text)
      }
    }
  }
  return nombres
}

function destinoDeReexportacion(archivo: string, fuente: ts.SourceFile): string | null {
  for (const nodo of fuente.statements) {
    if (!ts.isExportDeclaration(nodo) || !nodo.moduleSpecifier || !ts.isStringLiteral(nodo.moduleSpecifier) ||
        !nodo.moduleSpecifier.text.startsWith('.') || !nodo.exportClause || !ts.isNamedExports(nodo.exportClause)) continue
    const reexportaDefault = nodo.exportClause.elements.some(e => e.name.text === 'default' && !e.propertyName)
    if (reexportaDefault) return resolve(dirname(archivo), nodo.moduleSpecifier.text)
  }
  return null
}

function cuerpoDefaultSoloRedirige(fuente: ts.SourceFile, nombres: Set<string>): boolean {
  for (const nodo of fuente.statements) {
    if (!ts.isFunctionDeclaration(nodo) || !nodo.body || !nodo.modifiers?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword)) continue
    const lineas = nodo.body.statements
    const ultima = lineas.at(-1)
    if (!ultima || !lineas.slice(0, -1).every(ts.isVariableStatement)) return false
    const llamada = ts.isExpressionStatement(ultima) || ts.isReturnStatement(ultima) ? ultima.expression : undefined
    return !!llamada && ts.isCallExpression(llamada) && ts.isIdentifier(llamada.expression) && nombres.has(llamada.expression.text)
  }
  return false
}

/** Detecta un redirect incondicional de servidor, no una pantalla que redirige alguna vez. */
export function paginaSoloRedirigeEnServidor(archivo: string, vistos = new Set<string>()): boolean {
  if (vistos.has(archivo) || !existsSync(archivo)) return false
  vistos.add(archivo)
  const fuente = ts.createSourceFile(archivo, readFileSync(archivo, 'utf8'), ts.ScriptTarget.Latest, undefined, ts.ScriptKind.TSX)
  const reexporta = destinoDeReexportacion(archivo, fuente)
  if (reexporta) {
    return ['.tsx', '.ts'].some(ext => paginaSoloRedirigeEnServidor(reexporta + ext, vistos))
  }
  return cuerpoDefaultSoloRedirige(fuente, nombresDeRedirectImportados(fuente))
}
