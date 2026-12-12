import type { Config } from 'jest'
import nextJest from 'next/jest.js'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const requireDelProyecto = createRequire(resolve(process.cwd(), 'package.json'))
const requireDesdeNext = createRequire(requireDelProyecto.resolve('next/package.json'))

const createJestConfig = nextJest({
  // Ruta de la app Next.js para cargar next.config.js y los .env en el entorno de pruebas
  dir: './',
})

// Configuración propia que se le pasa a Jest
const config: Config = {
  coverageProvider: 'v8',
  testEnvironment: 'jsdom',
  // Opciones que se ejecutan antes de cada prueba
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  // Alias de módulos
  // Las pruebas de Playwright viven en e2e/ y las corre `npm run e2e`, no Jest:
  // sin esto Jest las recoge, intenta ejecutarlas en jsdom y fallan al importar
  // @playwright/test.
  testPathIgnorePatterns: ['<rootDir>/node_modules/', '<rootDir>/e2e/'],
  // Solo los archivos *.test.* / *.spec.* son pruebas. Sin esto, el ajuste por
  // defecto de next/jest toma como suite CUALQUIER archivo bajo `__tests__/`, asi
  // que un arnes compartido -el de `vista-cobrador/arnes.tsx`- falla con "must
  // contain at least one test" sin tener nada que ver con el producto.
  testMatch: ['**/?(*.)+(spec|test).[jt]s?(x)'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/$1',
    '^styled-jsx/style$': requireDesdeNext.resolve('styled-jsx/style'),
  },
}

// Se exporta así para que next/jest pueda cargar la configuración de Next.js, que es asíncrona
export default createJestConfig(config)
