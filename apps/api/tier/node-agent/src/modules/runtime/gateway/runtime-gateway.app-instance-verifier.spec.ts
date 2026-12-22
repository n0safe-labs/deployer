import {
    createServer,
    type IncomingMessage,
    type ServerResponse,
} from 'node:http'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import {
    GATEWAY_NODE_ASSERTION_HEADER,
    verifyGatewayNodeAssertion,
} from '@deployer/runtime-app-contracts'

import { NodeIdentity } from '../../mesh/services/node-identity.service'
import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeGatewayAppInstanceVerifier,
    RuntimeGatewayAppInstanceVerifierLive,
    createRuntimeGatewayAppInstanceVerifierFake,
    type RuntimeGatewayAppInstanceVerifierShape,
} from './runtime-gateway.app-instance-verifier'
import { RuntimeGatewayError } from './runtime-gateway.errors'

import type { AddressInfo } from 'node:net'

const servers: { close: () => Promise<void> }[] = []
afterEach(async () => {
    for (const server of servers.splice(0)) {
        await server.close()
    }
})

const readBody = (req: IncomingMessage): Promise<string> =>
    new Promise((resolve) => {
        const chunks: Buffer[] = []
        req.on('data', (chunk: Buffer) => chunks.push(chunk))
        req.on('end', () => {
            resolve(Buffer.concat(chunks).toString('utf8'))
        })
    })

async function startDomainServer(
    handler: (
        req: IncomingMessage,
        res: ServerResponse,
        body: string
    ) => void | Promise<void>
): Promise<{
    origin: string
    requests: {
        headers: Record<string, unknown>
        body: string
        url: string
    }[]
}> {
    const requests: {
        headers: Record<string, unknown>
        body: string
        url: string
    }[] = []
    const server = createServer((req, res) => {
        void (async () => {
            const body = await readBody(req)
            requests.push({
                headers: req.headers,
                body,
                url: req.url ?? '',
            })
            await handler(req, res, body)
        })()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    servers.push({
        close: () =>
            new Promise<void>((resolve) => {
                server.closeAllConnections()
                server.close(() => {
                    resolve()
                })
            }),
    })
    const address = server.address() as AddressInfo
    return { origin: `http://127.0.0.1:${String(address.port)}`, requests }
}

const provideNode = <A, E>(
    effect: Effect.Effect<A, E, any>,
    options: {
        readonly platformSecret?: string | null
        readonly nodeId?: string
    } = {}
) => {
    const nodeState = {
        state: () =>
            Effect.succeed({
                config: {
                    platformSecret:
                        options.platformSecret === undefined
                            ? 'platform-secret'
                            : options.platformSecret,
                    nodeId: options.nodeId ?? 'node-a',
                },
            }),
    }
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(
                NodeState,
                nodeState as unknown as NodeState['Service']
            ),
            Effect.provideService(NodeIdentity, {
                nodeId: options.nodeId ?? 'node-a',
            })
        ) as Effect.Effect<A, E>
    )
}

const failure = async <A>(
    effect: Effect.Effect<A, unknown, any>,
    options: {
        readonly platformSecret?: string | null
        readonly nodeId?: string
    } = {}
): Promise<RuntimeGatewayError> => {
    const outcome = await provideNode(
        Effect.match(effect, {
            onFailure: (error) => ({ ok: false as const, error }),
            onSuccess: (value) => ({ ok: true as const, value }),
        }),
        options
    )
    if (outcome.ok) throw new Error('expected failure')
    expect(outcome.error).toBeInstanceOf(RuntimeGatewayError)
    return outcome.error as RuntimeGatewayError
}

describe('RuntimeGatewayAppInstanceVerifier', () => {
    it('POSTs the token with a signed node assertion and validates the output schema', async () => {
        const domain = await startDomainServer((req, res) => {
            const assertion = req.headers[GATEWAY_NODE_ASSERTION_HEADER]
            expect(typeof assertion).toBe('string')
            expect(req.headers['x-request-id']).toBe('req-verify-1')
            res.setHeader('content-type', 'application/json')
            res.end(
                JSON.stringify({
                    ok: true,
                    appInstanceId: '00000000-0000-4000-8000-000000000011',
                    label: 'external-app',
                    kind: 'external',
                    scopes: ['app-instance:heartbeat', 'logs.read'],
                    tokenGeneration: 3,
                    expiresAt: '2027-01-01T00:00:00.000Z',
                })
            )
        })
        const verifier = new RuntimeGatewayAppInstanceVerifierLive({
            origin: domain.origin,
            timeoutMs: 2_000,
        })
        const result = await provideNode(
            verifier.verify({
                token: 'opaque-app-token',
                requestId: 'req-verify-1',
            })
        )
        expect(result).toEqual({
            ok: true,
            instance: {
                appInstanceId: '00000000-0000-4000-8000-000000000011',
                label: 'external-app',
                kind: 'external',
                scopes: ['app-instance:heartbeat', 'logs.read'],
                tokenGeneration: 3,
                expiresAt: '2027-01-01T00:00:00.000Z',
            },
        })
        expect(domain.requests).toHaveLength(1)
        const request = domain.requests[0]
        expect(request?.url).toBe('/app/v1/runtime/gateway/app-instance/verify')
        expect(JSON.parse(request?.body ?? '{}')).toEqual({
            token: 'opaque-app-token',
        })
        const assertion = request?.headers[
            GATEWAY_NODE_ASSERTION_HEADER
        ] as string
        const verified = verifyGatewayNodeAssertion(
            assertion,
            'platform-secret'
        )
        expect(verified.ok).toBe(true)
        if (verified.ok) {
            expect(verified.claims).toMatchObject({
                nodeId: 'node-a',
                requestId: 'req-verify-1',
                aud: 'runtime',
            })
        }
    })

    it('returns typed refusals and maps malformed/unavailable responses to 503', async () => {
        const refusedDomain = await startDomainServer((_req, res) => {
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ ok: false, reason: 'revoked' }))
        })
        const refused = new RuntimeGatewayAppInstanceVerifierLive({
            origin: refusedDomain.origin,
        })
        expect(
            await provideNode(refused.verify({ token: 'app-token' }))
        ).toEqual({ ok: false, reason: 'revoked' })

        const invalidDomain = await startDomainServer((_req, res) => {
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ ok: true, appInstanceId: 'not-a-uuid' }))
        })
        const invalid = new RuntimeGatewayAppInstanceVerifierLive({
            origin: invalidDomain.origin,
        })
        const schemaError = await failure(
            invalid.verify({ token: 'app-token' })
        )
        expect(schemaError).toMatchObject({
            status: 503,
            code: 'UNAVAILABLE',
            reason: 'gateway_app_instance_verifier_unavailable',
            dependency: 'runtime-domain',
        })
        expect(schemaError.manualPath).toContain(
            '/app/v1/runtime/gateway/app-instance/verify'
        )

        const down = new RuntimeGatewayAppInstanceVerifierLive({
            origin: 'http://127.0.0.1:1',
            timeoutMs: 300,
        })
        const downError = await failure(down.verify({ token: 'app-token' }))
        expect(downError).toMatchObject({
            status: 503,
            reason: 'gateway_app_instance_verifier_unavailable',
            dependency: 'runtime-domain',
        })
        expect(JSON.stringify(downError)).not.toContain('app-token')

        const missingSecret = new RuntimeGatewayAppInstanceVerifierLive({
            origin: refusedDomain.origin,
        })
        const secretError = await failure(
            missingSecret.verify({ token: 'x' }),
            { platformSecret: null }
        )
        expect(secretError).toMatchObject({
            status: 503,
            reason: 'gateway_app_instance_verifier_unavailable',
        })
    })

    it('supports an injectable fake and is exposed as a Context service tag', async () => {
        const fake = createRuntimeGatewayAppInstanceVerifierFake({
            ok: false,
            reason: 'expired',
        })
        const effect = Effect.gen(function* () {
            const verifier = yield* RuntimeGatewayAppInstanceVerifier
            return yield* verifier.verify({ token: 'anything' })
        })
        const result = await Effect.runPromise(
            effect.pipe(
                Effect.provideService(RuntimeGatewayAppInstanceVerifier, fake)
            ) as Effect.Effect<unknown>
        )
        expect(result).toEqual({ ok: false, reason: 'expired' })
        const shape: RuntimeGatewayAppInstanceVerifierShape = {
            verify: () =>
                Effect.sync(() => ({ ok: false, reason: 'no' })) as never,
        }
        expect(typeof shape.verify).toBe('function')
    })
})
