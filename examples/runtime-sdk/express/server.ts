/**
 * Express example: expose the local runtime identity and config through a
 * service HTTP server, alongside a plain liveness route.
 *
 * Requires `express` in your app (`bun add express`).
 * In your own app import from '@deployer/runtime-sdk' instead of the relative
 * source path below.
 *
 * Run on a deployed workload:
 *   bun --bun examples/runtime-sdk/express/server.ts
 */
import express from 'express'

import {
    PlatformAbsentError,
    RuntimeClient,
    isRuntimeError,
} from '../../../packages/runtime-sdk/src/index.ts'

const port = Number(process.env.PORT ?? 3000)
const runtime = new RuntimeClient({ timeoutMs: 10_000 })
const app = express()

app.get('/health', (_request, response) => {
    response.json({ status: 'ok' })
})

app.get('/runtime/whoami', async (_request, response) => {
    if (!runtime.isAvailable()) {
        response.status(503).json({
            error: 'RUNTIME_UNAVAILABLE',
            reason: 'missing-socket-or-token',
        })
        return
    }
    try {
        response.json(await runtime.whoami())
    } catch (error) {
        if (error instanceof PlatformAbsentError) {
            response.status(503).json({
                error: 'RUNTIME_UNAVAILABLE',
                envVar: error.envVar,
            })
            return
        }
        if (isRuntimeError(error)) {
            response.status(error.status ?? 502).json({
                error: error.code ?? 'RUNTIME_ERROR',
                kind: error.kind,
                message: error.message,
            })
            return
        }
        response.status(500).json({ error: 'INTERNAL' })
    }
})

app.get('/runtime/config', async (_request, response) => {
    try {
        const config = await runtime.config.all()
        response.json({
            revision: config.revision,
            env: config.env,
            settings: config.settings,
            redactedKeys: config.redactedKeys,
        })
    } catch (error) {
        if (isRuntimeError(error)) {
            response.status(error.status ?? 503).json({
                error: error.code ?? 'RUNTIME_ERROR',
                message: error.message,
            })
            return
        }
        response.status(500).json({ error: 'INTERNAL' })
    }
})

const server = app.listen(port, '0.0.0.0', () => {
    console.log(`express example listening on :${String(port)}`)
})

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
        server.close(() => {
            void runtime.close().finally(() => process.exit(0))
        })
    })
}
