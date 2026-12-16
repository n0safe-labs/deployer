/**
 * Bun example: a Bun.serve HTTP endpoint that reports local runtime facts.
 *
 * Run on a deployed workload:
 *   bun --bun examples/runtime-sdk/bun/index.ts
 *
 * In your own app import from '@deployer/runtime-sdk' instead of the relative
 * source path below.
 */
import {
    PlatformAbsentError,
    RuntimeClient,
    isRuntimeError,
} from '../../../packages/runtime-sdk/src/index.ts'

const runtime = new RuntimeClient({
    // Bun.env is available where process.env is; both work on Deployer.
    ...(Bun.env.DEPLOYER_RUNTIME_SOCKET === undefined
        ? {}
        : { socketPath: Bun.env.DEPLOYER_RUNTIME_SOCKET }),
    tokenFile: '/run/deployer-runtime/token',
    timeoutMs: 10_000,
})

const server = Bun.serve({
    port: Number(Bun.env.PORT ?? 3000),
    async fetch(request) {
        const url = new URL(request.url)
        if (url.pathname === '/health') {
            return Response.json({ status: 'ok' })
        }
        if (url.pathname === '/runtime') {
            if (!runtime.isAvailable()) {
                return Response.json(
                    {
                        error: 'RUNTIME_UNAVAILABLE',
                        reason: 'missing-socket-or-token',
                    },
                    { status: 503 }
                )
            }
            try {
                const [me, info, config] = await Promise.all([
                    runtime.whoami(),
                    runtime.info(),
                    runtime.config.all(),
                ])
                return Response.json({
                    protocol: info.protocolVersion,
                    features: info.features,
                    workload: {
                        workloadId: me.workloadId,
                        serviceId: me.serviceId,
                        environment: me.environment,
                        scopes: me.scopes,
                    },
                    config: {
                        revision: config.revision,
                        env: config.env,
                    },
                })
            } catch (error) {
                if (error instanceof PlatformAbsentError) {
                    return Response.json(
                        {
                            error: 'RUNTIME_UNAVAILABLE',
                            envVar: error.envVar,
                        },
                        { status: 503 }
                    )
                }
                if (isRuntimeError(error)) {
                    return Response.json(
                        {
                            error: error.code ?? 'RUNTIME_ERROR',
                            kind: error.kind,
                            message: error.message,
                        },
                        { status: error.status ?? 502 }
                    )
                }
                return Response.json({ error: 'INTERNAL' }, { status: 500 })
            }
        }
        return new Response('not found', { status: 404 })
    },
})

console.log(`bun example listening on :${String(server.port)}`)

const shutdown = (): void => {
    server.stop()
    void runtime.close().finally(() => process.exit(0))
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
