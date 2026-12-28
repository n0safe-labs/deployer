/**
 * Entry point of the compiled node-agent binary.
 *
 * `@n0safe-labs/logger` loads pino through `eval("require")`; expose the bundled pino factory before the app
 * module evaluates so production logs stay structured JSON in the compiled executable.
 */
import pino from '/app/vendor/packages/logger/node_modules/pino'

;(globalThis as { require?: unknown }).require = ((id: string) => {
    if (id === 'pino') return pino
    throw new Error(`Cannot find module '${id}'`)
}) as NodeRequire

await import('./src/main.ts')
