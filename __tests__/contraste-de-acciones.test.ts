import fs from 'node:fs'
import path from 'node:path'

const css = fs.readFileSync(path.join(process.cwd(), 'app/globals.css'), 'utf8')

function contrasteConBlanco(token: string) {
  const hex = new RegExp('--color-' + token + ':\\s*#([a-f0-9]{6});', 'i').exec(css)?.[1]
  if (!hex) throw new Error('Falta definir el color de ' + token)
  const [r, g, b] = [0, 2, 4].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05)
}

it.each(['accion', 'aprobar', 'precaucion', 'critica'])(
  'el texto blanco conserva contraste AA en %s y en hover',
  token => {
    expect(contrasteConBlanco(token)).toBeGreaterThanOrEqual(4.5)
    expect(contrasteConBlanco(token + '-fuerte')).toBeGreaterThanOrEqual(4.5)
  },
)

