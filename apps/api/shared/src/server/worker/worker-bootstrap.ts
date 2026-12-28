import { createServer } from 'node:http'

import { Effect } from 'effect'

import { logger } from '@n0safe-labs/logger'

import { DependencyNotReadyError, createCompileContext } from '../bootstrap'
import {
    PreflightService,
    type PreflightServiceShape,
} from '../preflight/preflight.service'

import type { Type } from '@nestjs/common'
import type { PreflightDependency } from '../preflight/types'

/**
 * Boot options for a standalone worker service.
 *
 * Workers are normal Nest applications that compose domain modules and run
 * queue consumers / background loops. They do not expose the API tier's oRPC
 * controllers: this bootstrap builds a Nest application context and binds only
 * the `/health` liveness and `/health/ready` readiness probes on the worker
 * port. Business entry points are the `svc-jobs` queue contract and the
 * `--once` / `WORKER_RUN_ONCE=1` one-shot runner.
 */
export type WorkerBootstrapOptions = {
    readonly rootModule: Type<unknown>
    readonly port: number
    readonly name: string
    readonly dependencies?: readonly PreflightDependency[]
    /** Test hook: resolves the shutdown wait when aborted (SIGTERM/SIGINT remain handled). */
    readonly signal?: AbortSignal
}

const json = (
    res: import('node:http').ServerResponse,
    status: number,
    body: unknown
): void => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
}

/**
 * Start a worker service without mounting any API controller routes.
 *
 * - builds the Nest application context (all providers, lifecycle loops and
 *   the Effect runtime are live, controllers are not routed);
 * - runs the dependency preflight once with its configured retry policy;
 * - serves `/health` (liveness) and `/health/ready` (cached/revalidated
 *   preflight verdict) on the worker port;
 * - closes the HTTP probe server and the Nest context on SIGTERM/SIGINT.
 */
export async function bootstrapWorkerService(
    options: WorkerBootstrapOptions
): Promise<void> {
    const appLog = logger.scope(options.name)
    const app = await createCompileContext(options.rootModule)
    let ready =
        options.dependencies === undefined || options.dependencies.length === 0
    try {
        const preflight = app.get<
            typeof PreflightService,
            PreflightServiceShape | undefined
        >(PreflightService, { strict: false })
        if (preflight !== undefined) {
            const report = await Effect.runPromise(preflight.run())
            if (!report.ready) {
                throw new DependencyNotReadyError(options.name, report)
            }
            ready = true
        }
    } catch (error) {
        await app.close().catch(() => undefined)
        throw error
    }

    let readinessCheck: Promise<boolean> | null = null
    const checkReady = (): Promise<boolean> => {
        if (readinessCheck !== null) return readinessCheck
        const preflight = app.get<
            typeof PreflightService,
            PreflightServiceShape | undefined
        >(PreflightService, { strict: false })
        if (preflight === undefined) return Promise.resolve(ready)
        const current = Effect.runPromise(preflight.isReady())
            .catch(() => false)
            .finally(() => {
                if (readinessCheck === current) readinessCheck = null
            })
        readinessCheck = current
        return current
    }

    const server = createServer((req, res) => {
        const path = (req.url ?? '/').split('?')[0]
        if (path === '/health') {
            json(res, 200, {
                status: 'ok',
                service: options.name,
                timestamp: new Date().toISOString(),
            })
            return
        }
        if (path === '/health/ready') {
            void checkReady().then((isReady) => {
                json(res, isReady ? 200 : 503, {
                    status: isReady ? 'ready' : 'not_ready',
                    service: options.name,
                    timestamp: new Date().toISOString(),
                })
            })
            return
        }
        json(res, 404, { status: 'not_found' })
    })

    await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(options.port, '0.0.0.0', () => resolve())
    })
    appLog.info(
        `worker ready on 0.0.0.0:${String(options.port)} (health-only surface; queue + one-shot runners)`
    )

    await new Promise<void>((resolve) => {
        let closing = false
        const shutdown = (): void => {
            if (closing) return
            closing = true
            process.off('SIGTERM', shutdown)
            process.off('SIGINT', shutdown)
            options.signal?.removeEventListener('abort', shutdown)
            server.close(() => {
                void app
                    .close()
                    .catch(() => undefined)
                    .finally(resolve)
            })
        }
        process.once('SIGTERM', shutdown)
        process.once('SIGINT', shutdown)
        if (options.signal?.aborted === true) {
            shutdown()
            return
        }
        options.signal?.addEventListener('abort', shutdown, { once: true })
    })
}
