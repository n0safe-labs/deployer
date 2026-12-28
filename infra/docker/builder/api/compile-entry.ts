/**
 * Entry point of a compiled API-tier production binary.
 *
 * The same executable serves the app and Docker/Swarm healthchecks. `wget` is not needed in a scratch runner;
 * `--healthcheck` fetches liveness from the process itself and exits 0/1.
 *
 * `@n0safe-labs/logger` loads pino through `eval("require")`; the compiled executable has no Node require, so
 * expose the bundled pino factory through a tiny global require shim before the app module is evaluated.
 */
import pino from '/app/vendor/packages/logger/node_modules/pino'

const args = process.argv.slice(1)

function installPinoShim(): void {
    ;(globalThis as { require?: unknown }).require = ((id: string) => {
        if (id === 'pino') return pino
        throw new Error(`Cannot find module '${id}'`)
    }) as NodeRequire
}

if (args.includes('--healthcheck')) {
    const port = process.env.APP_PORT ?? process.env.BFF_PORT ?? '3000'
    try {
        const response = await fetch(`http://127.0.0.1:${port}/health`)
        process.exit(response.ok ? 0 : 1)
    } catch {
        process.exit(1)
    }
} else {
    installPinoShim()
    await import('./src/main.ts')
}
