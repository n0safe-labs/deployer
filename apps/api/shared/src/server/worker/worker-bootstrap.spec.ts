import { createServer } from 'node:net'

import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as bootstrapModule from '../bootstrap'
import { bootstrapWorkerService } from './worker-bootstrap'

const freePort = async (): Promise<number> =>
    new Promise((resolve, reject) => {
        const srv = createServer()
        srv.once('error', reject)
        srv.listen(0, '127.0.0.1', () => {
            const address = srv.address()
            const port =
                typeof address === 'object' && address !== null
                    ? address.port
                    : 0
            srv.close(() => resolve(port))
        })
    })

const waitFor = async (url: string): Promise<Response> => {
    let last: unknown = null
    for (let i = 0; i < 50; i += 1) {
        try {
            return await fetch(url)
        } catch (error) {
            last = error
            await new Promise((resolve) => setTimeout(resolve, 20))
        }
    }
    throw last instanceof Error ? last : new Error(String(last))
}

describe('bootstrapWorkerService', () => {
    afterEach(() => {
        vi.restoreAllMocks()
        delete process.env.ORCHESTRATOR_URL
    })

    it('serves only health probes, closes the context on abort, and never exposes API routes', async () => {
        const close = vi.fn(async () => undefined)
        const app = {
            get: () => ({
                run: () => Effect.succeed({ ready: true }),
                isReady: () => Effect.succeed(true),
            }),
            close,
        }
        vi.spyOn(bootstrapModule, 'createCompileContext').mockResolvedValue(
            app as never
        )
        const port = await freePort()
        const controller = new AbortController()
        const done = bootstrapWorkerService({
            rootModule: class WorkerRoot {},
            port,
            name: 'svc-test-worker',
            dependencies: [],
            signal: controller.signal,
        })

        const health = await waitFor(`http://127.0.0.1:${String(port)}/health`)
        expect(health.status).toBe(200)
        expect(await health.json()).toMatchObject({
            status: 'ok',
            service: 'svc-test-worker',
        })

        const ready = await fetch(
            `http://127.0.0.1:${String(port)}/health/ready`
        )
        expect(ready.status).toBe(200)
        expect(await ready.json()).toMatchObject({ status: 'ready' })

        const missing = await fetch(
            `http://127.0.0.1:${String(port)}/api/anything`
        )
        expect(missing.status).toBe(404)

        controller.abort()
        await done
        expect(close).toHaveBeenCalledOnce()
    })

    it('throws DependencyNotReadyError and closes the app when preflight fails', async () => {
        const close = vi.fn(async () => undefined)
        vi.spyOn(bootstrapModule, 'createCompileContext').mockResolvedValue({
            get: () => ({
                run: () =>
                    Effect.succeed({
                        ready: false,
                        checks: [],
                        results: [],
                    }),
                isReady: () => Effect.succeed(false),
            }),
            close,
        } as never)

        await expect(
            bootstrapWorkerService({
                rootModule: class WorkerRoot {},
                port: await freePort(),
                name: 'svc-test-worker',
                dependencies: [],
            })
        ).rejects.toBeInstanceOf(bootstrapModule.DependencyNotReadyError)
        expect(close).toHaveBeenCalledOnce()
    })
})
