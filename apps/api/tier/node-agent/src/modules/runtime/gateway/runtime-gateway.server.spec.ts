import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import {
    createServer as createHttpServer,
    request as httpRequest,
    type IncomingHttpHeaders,
    type IncomingMessage,
    type ServerResponse,
} from 'node:http'
import { request as httpsRequest } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import { UnixAuthError } from '@deployer/effect-unix'
import {
    runtimeGatewaySessionSchema,
    runtimeGatewayTokenExchangeSchema,
} from '@deployer/runtime-app-contracts'

import { openRuntimeGovernanceStore } from '../../../local/runtime-audit-store/runtime-audit-store'
import {
    RuntimeGatewayStore,
    openRuntimeGatewayStore,
} from '../../../local/runtime-audit-store/runtime-gateway-store'
import { RuntimeAuditService } from '../services/runtime-audit.service'

import {
    RuntimeGatewayAppInstanceVerifier,
    type RuntimeGatewayAppInstanceVerifierShape,
} from './runtime-gateway.app-instance-verifier'
import { resolveRuntimeGatewayConfig } from './runtime-gateway.rules'
import {
    RuntimeGatewayServer,
    RuntimeGatewayServerLifecycle,
} from './runtime-gateway.server'
import {
    RuntimeGatewayService,
    RuntimeGatewayServiceImpl,
} from './runtime-gateway.service'

const CERT_PEM = `-----BEGIN CERTIFICATE-----
MIIC6DCCAdCgAwIBAgIUX4cKv0Qz4Bt1Ynx7/Q9FiRfSUYMwDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJbG9jYWxob3N0MB4XDTI2MTIxODEzNDkyMloXDTM2MTIx
NTEzNDkyMlowFDESMBAGA1UEAwwJbG9jYWxob3N0MIIBIjANBgkqhkiG9w0BAQEF
AAOCAQ8AMIIBCgKCAQEAxlAEIt36YT+40YcK2g/Wys3ClRpttjPutDMTfdSIBcri
27nosKjnUAhEzewArKzi2lFy4YDWTYrcSv73KxXdzC0v7u61zLpfZtjPLv6B3f77
TTDs2iZRefRVyyYmLcr6jdIIWovuX/zp6IladH0WcipDre8OA6fnSN/0iN6bLAI5
3/nph1Jc7mKuG17l6FOnEDr00M8cXKQVn2eQ1W08WPRUES3HsBGxuSMngSGHswHg
ZDp1T7bFbr7a7D9xrL9ymcexdtaVA7howvlY1gK7BXzLVMItSyA3V6zK8PsL+0kO
fV2TdfU3a2ZOoLUgCHEgFUOUPau78XRgaTgY4uJarwIDAQABozIwMDAdBgNVHQ4E
FgQUNA5uveXCc8p0LUnk5AGOV53emNEwDwYDVR0TAQH/BAUwAwEB/zANBgkqhkiG
9w0BAQsFAAOCAQEAN/pqy0moNhzv3lfA6oFIfPvhCKbxT8kwJyXIxNVOaRk9BSOj
cvqav+l0lAK8w3erkn9aHvhQ+Z7KuV2zwTp6LcKGcBdrn2gGSsOZuyYCaNSKoIAG
UxTfbgLSxtFRAygf1I8TyuepNSm9adRrCJEPt5bpyWsEFjNBSxqJfUuBV/h0dfE5
Mwbue5T0LcGcpuL3vBeM1hWqkLWUjEMgmcO6+aH9JdIVjFeePEvgSuJCN8ov2Hjk
pckRV0OW2uJCMAQ1Jk5ecRWnS7rpIT0xFaspK5M/3wAb3vGIuFLbogS6gD0F1QUW
E0FLOSRek0ZGLhnmha4PyxZffJGfjsbLs6pMJw==
-----END CERTIFICATE-----
`

const KEY_PEM = `-----BEGIN PRIVATE KEY-----
MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQDGUAQi3fphP7jR
hwraD9bKzcKVGm22M+60MxN91IgFyuLbueiwqOdQCETN7ACsrOLaUXLhgNZNitxK
/vcrFd3MLS/u7rXMul9m2M8u/oHd/vtNMOzaJlF59FXLJiYtyvqN0ghai+5f/Ono
iVp0fRZyKkOt7w4Dp+dI3/SI3pssAjnf+emHUlzuYq4bXuXoU6cQOvTQzxxcpBWf
Z5DVbTxY9FQRLcewEbG5IyeBIYezAeBkOnVPtsVuvtrsP3Gsv3KZx7F21pUDuGjC
+VjWArsFfMtUwi1LIDdXrMrw+wv7SQ59XZN19TdrZk6gtSAIcSAVQ5Q9q7vxdGBp
OBji4lqvAgMBAAECggEADlwV6JZtPmR4VAe0w/R4p6e9isFmp1ZcVwUJyMc+cDjw
M1vjWwNn+HYY0VZg+B/ur0NNj8GeAvBmojGTITYMoO+2tFTpqiDmrpJNckgwjCwd
80lzJRq4NJ36JmMlSZSUjvdh7niKcr3kDBgCCkRSf0LLMsmIGMCsMS0yTkTcNJP1
0fv0lbGzOcfenwh2thmmzFzyNtSp4DgqaqSdAITNQQC8/dGv19aQ/k/GwzxMraiV
eLTWn+0Cio89xN3K168qb8vkIYne/YisSGeACVhYnTu4PbU18FHuHTCfwUsrdEhg
UejhRQQdEDx0cyfcfDvkY2nJt1cJe0LZw89U5eO9pQKBgQD+GE7Ts+1fUVvbNH0P
x723Szm7WJAHQLBvQ5lHKOvkASYm6busfFZ6tnsgDmGCI4hKYMbTJDY5JVPvZ4d2
/xY6jY2VZt6h045DZKwbd/w9tAeraCX05Q0eaHJKTTjhfRXl+oIxf/jsa2oB9+uj
BMCWrdTZ2zG+DEYueYHm1MeSmwKBgQDHzKS3RxDkt+ncNnmE2ru0RDkN5Lz0NWKO
HsqclNxPXx2O2M9er92WZKlR3araRWuNlQ/Q2IazGNnlVfimJYBSS2FAUVnOYA9K
c7P0rwEfxZW8gYfEVSSGhNyIJIEYC8ozeUVSl4hb64oBUWetSnI5Ahzbt1+mG/i0
08oeB30ffQKBgFSeQboMxHMmxAFXFILp0Ms2uQ4j6ysPJvKWv3fML+ppW4w/8Gj7
q00Ici51u5E8RgoG+o+cEparUK18e8dsIbn0I/9qF6AqtMjKwOoQ5iaiSp+Renp4
wQqsW8tUtimZn25MI4lahcot50qqhoVucrh7QVQfxAv3SHP3sQPvPlsbAoGBAMBx
aCXwGWFzk5k8Dwfb9vfGzn2HWEiQMwFYvybaauk4YCv6wKIfGnuFMWFc9PeP7exN
KxKpu/Q9d4Lhr8G4VUTuvhlJQgr5k0DO+QIwnhCQK42J5c9BgxDeX9vx7TXQBU5W
/GJ0+i4vTJnAYvASyLoIQuuOUF6aio8Bf6g05luxAoGBAJfPBk32cIxqVZvOXAp/
ID6V4bH/7YJ/ZXRtFEEKPyuwEDZ4gHUWejAW6d3sKjhVsyHFwXNWyqsPEIBqhMCd
WxJAfjWsEkgugcjdZhJ15Hh3mb/qG/Otte+zliX9vo4Zr0w19YlZCJaVGDxXQjhf
sKMUb0MF9lQ7dtFVEMF+1yFE
-----END PRIVATE KEY-----
`

const dirs: string[] = []
const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) {
        try {
            await cleanup()
        } catch {
            // ignore
        }
    }
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

const freshDir = (prefix = 'runtime-gateway-server-') => {
    const dir = mkdtempSync(join(tmpdir(), prefix))
    dirs.push(dir)
    return dir
}

type RawResponse = {
    readonly status: number
    readonly headers: IncomingHttpHeaders
    readonly body: Buffer
    readonly text: string
    readonly json: () => unknown
}

function rawRequest(
    url: string,
    options: {
        readonly method?: string
        readonly headers?: Record<string, string>
        readonly body?: string | Buffer
        readonly rejectUnauthorized?: boolean
    } = {}
): Promise<RawResponse> {
    return new Promise((resolve, reject) => {
        const target = new URL(url)
        const requestFn =
            target.protocol === 'https:' ? httpsRequest : httpRequest
        const req = requestFn(
            {
                hostname: target.hostname,
                port: target.port,
                path: `${target.pathname}${target.search}`,
                method: options.method ?? 'GET',
                headers: options.headers,
                ...(target.protocol === 'https:'
                    ? {
                          rejectUnauthorized:
                              options.rejectUnauthorized ?? false,
                      }
                    : {}),
            },
            (res) => {
                const chunks: Buffer[] = []
                res.on('data', (chunk: Buffer) => chunks.push(chunk))
                res.on('end', () => {
                    const body = Buffer.concat(chunks)
                    const text = body.toString('utf8')
                    resolve({
                        status: res.statusCode ?? 0,
                        headers: res.headers,
                        body,
                        text,
                        json: () => JSON.parse(text) as unknown,
                    })
                })
            }
        )
        req.on('error', reject)
        if (options.body !== undefined) req.write(options.body)
        req.end()
    })
}

type UpstreamRequestRecord = {
    readonly method: string
    readonly url: string
    readonly headers: IncomingHttpHeaders
    readonly body: string
}

type UpstreamHandler = (
    req: IncomingMessage,
    res: ServerResponse,
    body: string
) => void | Promise<void>

async function startUpstream(handler?: UpstreamHandler) {
    const socketDir = freshDir('rgw-')
    const socketPath = join(socketDir, 'runtime.sock')
    const requests: UpstreamRequestRecord[] = []
    let currentHandler: UpstreamHandler =
        handler ??
        ((_req, res) => {
            res.setHeader('content-type', 'application/json')
            res.setHeader('x-upstream', 'yes')
            res.end(JSON.stringify({ ok: true, fromUpstream: true }))
        })
    const server = createHttpServer((req, res) => {
        const chunks: Buffer[] = []
        req.on('data', (chunk: Buffer) => chunks.push(chunk))
        req.on('end', () => {
            const body = Buffer.concat(chunks).toString('utf8')
            requests.push({
                method: req.method ?? 'GET',
                url: req.url ?? '',
                headers: req.headers,
                body,
            })
            void Promise.resolve(currentHandler(req, res, body)).catch(() => {
                if (!res.headersSent) {
                    res.statusCode = 500
                    res.end('upstream error')
                } else if (!res.destroyed) {
                    res.destroy()
                }
            })
        })
    })
    await new Promise<void>((resolve) =>
        server.listen(socketPath, () => {
            resolve()
        })
    )
    cleanups.push(
        () =>
            new Promise<void>((resolve) => {
                server.closeAllConnections()
                server.close(() => {
                    resolve()
                })
            })
    )
    return {
        socketPath,
        requests,
        setHandler: (h: UpstreamHandler) => {
            currentHandler = h
        },
        close: () =>
            new Promise<void>((resolve) => {
                server.closeAllConnections()
                server.close(() => {
                    resolve()
                })
            }),
    }
}

const workloadPrincipal = {
    workloadId: 'wl-1',
    serviceId: 'svc-api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: 'org-1',
    node: 'node-1',
    scopes: ['identity', 'logs.read', 'config.read'],
    expiresAt: 2_000_000_000_000,
}

const appVerifier: RuntimeGatewayAppInstanceVerifierShape = {
    verify: (input) =>
        Effect.succeed(
            input.token === 'app-token'
                ? {
                      ok: true as const,
                      instance: {
                          appInstanceId: '00000000-0000-4000-8000-000000000011',
                          label: 'external-app',
                          kind: 'external' as const,
                          scopes: ['logs.read'],
                          tokenGeneration: 1,
                          expiresAt: '2027-01-01T00:00:00.000Z',
                      },
                  }
                : { ok: false as const, reason: 'unknown' }
        ),
}

async function startGateway(
    overrides: {
        readonly env?: Record<string, string>
        readonly tlsCertFile?: string
        readonly tlsKeyFile?: string
        readonly upstream?: Awaited<ReturnType<typeof startUpstream>>
        readonly upstreamSocketPath?: string
        readonly onUpstreamClosed?: () => void
        readonly readTlsFiles?: ConstructorParameters<
            typeof RuntimeGatewayServer
        >[0] extends infer O
            ? O extends { readonly readTlsFiles?: infer F }
                ? F
                : never
            : never
    } = {}
) {
    const upstream = overrides.upstream ?? (await startUpstream())
    const config = {
        ...resolveRuntimeGatewayConfig({
            RUNTIME_GATEWAY_ENABLED: 'true',
            RUNTIME_GATEWAY_ALLOW_INSECURE_LOOPBACK_DEV: 'true',
            RUNTIME_GATEWAY_LISTEN_HOST: '127.0.0.1',
            RUNTIME_GATEWAY_LISTEN_PORT: '8443',
            RUNTIME_GATEWAY_AUDIENCE: 'runtime-gateway',
            ...overrides.env,
        }),
        listenPort: 0,
        ...(overrides.tlsCertFile === undefined
            ? {}
            : { tlsCertFile: overrides.tlsCertFile }),
        ...(overrides.tlsKeyFile === undefined
            ? {}
            : { tlsKeyFile: overrides.tlsKeyFile }),
    }
    const storeDir = freshDir()
    const store = await openRuntimeGatewayStore(storeDir)
    const governance = await openRuntimeGovernanceStore(freshDir())
    const audit = new RuntimeAuditService.live(governance)
    const service = new RuntimeGatewayServiceImpl({
        config,
        workloadVerifier: {
            verify: (input) => {
                if (input.token === 'header.payload.signature') {
                    return Effect.succeed(workloadPrincipal)
                }
                return Effect.fail(
                    new UnixAuthError({
                        status: 401,
                        code: 'WORKLOAD_TOKEN_SIGNATURE_INVALID',
                        message: 'bad signature',
                    })
                )
            },
        },
        now: () => 1_700_000_000_000,
        nodeId: 'node-1',
    })
    const run = <A, E>(effect: Effect.Effect<A, E, any>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(RuntimeGatewayStore, store),
                Effect.provideService(RuntimeGatewayService, service),
                Effect.provideService(
                    RuntimeGatewayAppInstanceVerifier,
                    appVerifier
                ),
                Effect.provideService(RuntimeAuditService, audit)
            ) as Effect.Effect<A, E>
        )
    const server = new RuntimeGatewayServer({
        config,
        service,
        run,
        upstreamSocketPath: overrides.upstreamSocketPath ?? upstream.socketPath,
        now: () => 1_700_000_000_000,
        nodeId: 'node-1',
        ...(overrides.onUpstreamClosed === undefined
            ? {}
            : { onUpstreamClosed: overrides.onUpstreamClosed }),
        ...(overrides.readTlsFiles === undefined
            ? {}
            : { readTlsFiles: overrides.readTlsFiles }),
    })
    cleanups.push(async () => {
        await server.stop()
    })
    cleanups.push(async () => {
        await run(store.close())
        await run(governance.close())
    })
    if (overrides.upstream === undefined) {
        cleanups.push(() => upstream.close())
    }
    const started = await server.start()
    const auditEvents = async () => run(audit.events())
    return {
        server,
        service,
        store,
        audit,
        config,
        run,
        upstream,
        started,
        auditEvents,
    }
}

describe('RuntimeGatewayServer lifecycle and TLS', () => {
    it('stays disabled when the enable flag is off', async () => {
        const server = new RuntimeGatewayServer({
            config: resolveRuntimeGatewayConfig({}),
        })
        const result = await server.start()
        expect(result).toEqual({
            ok: false,
            refusal: null,
        })
        expect(server.state()).toBe('disabled')
        expect(server.refusal()).toBeNull()
        await server.stop()
        expect(server.state()).toBe('disabled')
    })

    it('refuses plaintext without TLS config, records refusal and logs without crashing', async () => {
        const server = new RuntimeGatewayServer({
            config: {
                ...resolveRuntimeGatewayConfig({
                    RUNTIME_GATEWAY_ENABLED: 'true',
                    RUNTIME_GATEWAY_LISTEN_PORT: '8443',
                }),
                listenPort: 0,
            },
        })
        const logs: string[] = []
        const lifecycle = new RuntimeGatewayServerLifecycle(server, {
            logger: { warn: (message) => logs.push(message) },
        })
        await expect(
            lifecycle.onApplicationBootstrap()
        ).resolves.toBeUndefined()
        expect(lifecycle.state()).toBe('refused')
        const refusal = lifecycle.refusal()
        expect(refusal).toMatchObject({
            code: 'gateway_tls_unavailable',
            dependency: 'gateway-tls',
        })
        expect(refusal?.missing).toEqual([
            'RUNTIME_GATEWAY_TLS_CERT_FILE',
            'RUNTIME_GATEWAY_TLS_KEY_FILE',
        ])
        expect(refusal?.manualPath).toContain('RUNTIME_GATEWAY_TLS_CERT_FILE')
        expect(refusal?.manualPath).toContain('RUNTIME_GATEWAY_TLS_KEY_FILE')
        expect(refusal?.manualPath).toContain('reverse proxy')
        expect(logs).toHaveLength(1)
        expect(logs[0]).toContain('gateway_tls_unavailable')
        expect(logs[0]).toContain('RUNTIME_GATEWAY_TLS_CERT_FILE')
        await lifecycle.onModuleDestroy()
        expect(lifecycle.state()).toBe('stopped')
    })

    it('refuses TLS when configured certificate/key files cannot be read', async () => {
        const server = new RuntimeGatewayServer({
            config: {
                ...resolveRuntimeGatewayConfig({
                    RUNTIME_GATEWAY_ENABLED: 'true',
                    RUNTIME_GATEWAY_TLS_CERT_FILE: '/nonexistent/cert.pem',
                    RUNTIME_GATEWAY_TLS_KEY_FILE: '/nonexistent/key.pem',
                }),
                listenPort: 0,
            },
        })
        const result = await server.start()
        expect(result.ok).toBe(false)
        if (result.ok) throw new Error('expected refusal')
        expect(result.refusal).toMatchObject({
            code: 'gateway_tls_unavailable',
            dependency: 'gateway-tls',
            missing: [
                'RUNTIME_GATEWAY_TLS_CERT_FILE',
                'RUNTIME_GATEWAY_TLS_KEY_FILE',
            ],
        })
        expect(server.state()).toBe('refused')
        expect(
            result.refusal?.manualPath?.includes(
                'RUNTIME_GATEWAY_TLS_CERT_FILE'
            )
        ).toBe(true)
    })

    it('refuses invalid PEM material as gateway_tls_unavailable', async () => {
        const dir = freshDir()
        const certFile = join(dir, 'cert.pem')
        const keyFile = join(dir, 'key.pem')
        writeFileSync(certFile, 'not a cert', { mode: 0o600 })
        writeFileSync(keyFile, 'not a key', { mode: 0o600 })
        chmodSync(certFile, 0o600)
        const server = new RuntimeGatewayServer({
            config: {
                ...resolveRuntimeGatewayConfig({
                    RUNTIME_GATEWAY_ENABLED: 'true',
                    RUNTIME_GATEWAY_TLS_CERT_FILE: certFile,
                    RUNTIME_GATEWAY_TLS_KEY_FILE: keyFile,
                }),
                listenPort: 0,
            },
        })
        const result = await server.start()
        expect(result.ok).toBe(false)
        if (result.ok) throw new Error('expected refusal')
        expect(result.refusal).toMatchObject({
            code: 'gateway_tls_unavailable',
            dependency: 'gateway-tls',
            missing: [
                'RUNTIME_GATEWAY_TLS_CERT_FILE',
                'RUNTIME_GATEWAY_TLS_KEY_FILE',
            ],
        })
    })

    it('serves HTTPS when certificate and key are configured', async () => {
        const dir = freshDir()
        const certFile = join(dir, 'cert.pem')
        const keyFile = join(dir, 'key.pem')
        writeFileSync(certFile, CERT_PEM, { mode: 0o600 })
        writeFileSync(keyFile, KEY_PEM, { mode: 0o600 })
        const g = await startGateway({
            env: {
                RUNTIME_GATEWAY_ALLOW_INSECURE_LOOPBACK_DEV: 'false',
            },
            tlsCertFile: certFile,
            tlsKeyFile: keyFile,
        })
        expect(g.started.ok).toBe(true)
        if (!g.started.ok) throw new Error('expected listener')
        expect(g.started.mode).toBe('tls')
        expect(g.started.url).toMatch(/^https:\/\//)
        const health = await rawRequest(`${g.started.url}/health`, {
            rejectUnauthorized: false,
        })
        expect(health.status).toBe(200)
        expect(health.json()).toEqual({
            ok: true,
            service: 'runtime-gateway',
            tls: true,
        })
        expect(g.server.tls()).toBe(true)
        await g.server.stop()
        expect(g.server.state()).toBe('stopped')
    })

    it('serves plaintext only on explicit loopback dev and reports tls:false', async () => {
        const g = await startGateway()
        expect(g.started.ok).toBe(true)
        if (!g.started.ok) throw new Error('expected listener')
        expect(g.started.mode).toBe('insecure_loopback_dev')
        const health = await rawRequest(`${g.started.url}/health`)
        expect(health.status).toBe(200)
        expect(health.json()).toEqual({
            ok: true,
            service: 'runtime-gateway',
            tls: false,
        })
    })
})

describe('RuntimeGatewayServer HTTP endpoints', () => {
    it('handles token exchange, session view, revoke and error envelopes with audit rows', async () => {
        const g = await startGateway()
        if (!g.started.ok) throw new Error('expected listener')
        const base = g.started.url

        const exchangedRes = await rawRequest(`${base}/api/v1/gateway/token`, {
            method: 'POST',
            headers: {
                authorization: 'Bearer header.payload.signature',
                'content-type': 'application/json',
                'x-request-id': 'req-http-1',
            },
            body: JSON.stringify({
                audience: 'runtime-gateway',
                scopes: ['logs.read'],
                ttlSeconds: 120,
                nonce: 'http-nonce-1',
            }),
        })
        expect(exchangedRes.status).toBe(200)
        expect(exchangedRes.headers['cache-control']).toBe('no-store')
        const parsedExchange = runtimeGatewayTokenExchangeSchema.safeParse(
            exchangedRes.json()
        )
        expect(parsedExchange.success).toBe(true)
        const exchanged = parsedExchange.success
            ? parsedExchange.data
            : (() => {
                  throw new Error('invalid exchange')
              })()
        expect(exchanged.token).toMatch(/^dgs_/)
        expect(exchanged.scopes).toEqual(['logs.read'])

        const missingToken = await rawRequest(`${base}/api/v1/gateway/token`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}',
        })
        expect(missingToken.status).toBe(401)
        expect(missingToken.json()).toMatchObject({
            code: 'UNAUTHENTICATED',
            reason: 'gateway_auth_failed',
            requestId: expect.any(String),
            details: { cause: 'token_missing' },
        })

        const badJson = await rawRequest(`${base}/api/v1/gateway/token`, {
            method: 'POST',
            headers: {
                authorization: 'Bearer header.payload.signature',
                'content-type': 'application/json',
            },
            body: '{not json',
        })
        expect(badJson.status).toBe(400)
        expect(badJson.json()).toMatchObject({
            code: 'INVALID_ARGUMENT',
            reason: 'invalid_argument',
        })

        const badSchema = await rawRequest(`${base}/api/v1/gateway/token`, {
            method: 'POST',
            headers: {
                authorization: 'Bearer header.payload.signature',
                'content-type': 'application/json',
            },
            body: JSON.stringify({ ttlSeconds: 5 }),
        })
        expect(badSchema.status).toBe(400)

        const badToken = await rawRequest(`${base}/api/v1/gateway/token`, {
            method: 'POST',
            headers: {
                authorization: 'Bearer h.b.s',
                'content-type': 'application/json',
            },
            body: '{}',
        })
        expect(badToken.status).toBe(401)
        expect(badToken.json()).toMatchObject({
            code: 'UNAUTHENTICATED',
            reason: 'gateway_auth_failed',
            details: { cause: 'WORKLOAD_TOKEN_SIGNATURE_INVALID' },
        })

        const appExchange = await rawRequest(`${base}/api/v1/gateway/token`, {
            method: 'POST',
            headers: {
                authorization: 'Bearer app-token',
                'content-type': 'application/json',
            },
            body: '{}',
        })
        expect(appExchange.status).toBe(200)
        const appBody = appExchange.json() as {
            token: string
            principalKind: string
            scopes: string[]
        }
        expect(appBody).toMatchObject({
            principalKind: 'app_instance',
            scopes: ['logs.read'],
        })

        const sessionRes = await rawRequest(`${base}/api/v1/gateway/session`, {
            headers: { authorization: `Bearer ${exchanged.token}` },
        })
        expect(sessionRes.status).toBe(200)
        const parsedSession = runtimeGatewaySessionSchema.safeParse(
            sessionRes.json()
        )
        expect(parsedSession.success).toBe(true)
        expect(sessionRes.text).not.toContain(exchanged.token)

        const sessionMissing = await rawRequest(
            `${base}/api/v1/gateway/session`
        )
        expect(sessionMissing.status).toBe(401)
        expect(sessionMissing.json()).toMatchObject({
            code: 'UNAUTHENTICATED',
            reason: 'gateway_session_invalid',
        })

        const sessionInvalid = await rawRequest(
            `${base}/api/v1/gateway/session`,
            { headers: { authorization: 'Bearer dgs_invalid' } }
        )
        expect(sessionInvalid.status).toBe(401)

        const revokeRes = await rawRequest(`${base}/api/v1/gateway/revoke`, {
            method: 'POST',
            headers: {
                authorization: `Bearer ${exchanged.token}`,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ sessionId: exchanged.sessionId }),
        })
        expect(revokeRes.status).toBe(200)
        expect(revokeRes.json()).toMatchObject({
            revoked: 1,
            sessionIds: [exchanged.sessionId],
        })
        const afterRevoke = await rawRequest(`${base}/api/v1/gateway/session`, {
            headers: { authorization: `Bearer ${exchanged.token}` },
        })
        expect(afterRevoke.status).toBe(401)
        expect(afterRevoke.json()).toMatchObject({
            reason: 'gateway_session_revoked',
        })

        const events = await g.auditEvents()
        expect(
            events.some(
                (e) =>
                    e.action === 'gateway.tokenExchange' &&
                    e.decision === 'allowed'
            )
        ).toBe(true)
        expect(
            events.some(
                (e) =>
                    e.action === 'gateway.tokenExchange' &&
                    e.decision === 'denied'
            )
        ).toBe(true)
        expect(
            events.some(
                (e) =>
                    e.action === 'gateway.session' && e.decision === 'allowed'
            )
        ).toBe(true)
        expect(
            events.some(
                (e) => e.action === 'gateway.revoke' && e.decision === 'allowed'
            )
        ).toBe(true)
        const serialized = JSON.stringify(events)
        expect(serialized).not.toContain(exchanged.token)
        expect(serialized).not.toContain('header.payload.signature')
        expect(serialized).not.toContain('app-token')
        expect(serialized).not.toContain('http-nonce-1')
    })

    it('enforces the inbound body limit on token exchange and revoke', async () => {
        const g = await startGateway({
            env: { RUNTIME_GATEWAY_BODY_LIMIT_BYTES: '64' },
        })
        if (!g.started.ok) throw new Error('expected listener')
        const bigBody = JSON.stringify({
            nonce: 'x'.repeat(500),
        })
        const res = await rawRequest(`${g.started.url}/api/v1/gateway/token`, {
            method: 'POST',
            headers: {
                authorization: 'Bearer header.payload.signature',
                'content-type': 'application/json',
            },
            body: bigBody,
        })
        expect(res.status).toBe(413)
        expect(res.json()).toMatchObject({
            code: 'PAYLOAD_TOO_LARGE',
            reason: 'payload_too_large',
        })

        const exchanged = await g.run(
            g.service.exchange({
                token: 'header.payload.signature',
                input: {},
                requestId: 'req-size',
            })
        )
        const revokeRes = await rawRequest(
            `${g.started.url}/api/v1/gateway/revoke`,
            {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${exchanged.token}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ all: true, pad: 'x'.repeat(500) }),
            }
        )
        expect(revokeRes.status).toBe(413)
    })

    it('returns 404 for non-gateway paths', async () => {
        const g = await startGateway()
        if (!g.started.ok) throw new Error('expected listener')
        const res = await rawRequest(`${g.started.url}/nope`)
        expect(res.status).toBe(404)
        expect(res.json()).toMatchObject({ code: 'NOT_FOUND' })
    })
})

describe('RuntimeGatewayServer proxy', () => {
    it('proxies workload session requests to the Unix socket with sanitized headers and app-instance refusal', async () => {
        const g = await startGateway({
            env: {
                RUNTIME_GATEWAY_TRUST_PROXY_HEADERS: 'false',
            },
        })
        if (!g.started.ok) throw new Error('expected listener')
        const exchanged = await g.run(
            g.service.exchange({
                token: 'header.payload.signature',
                input: { scopes: ['logs.read'] },
                requestId: 'req-proxy',
            })
        )
        const proxyRes = await rawRequest(`${g.started.url}/api/v1/meta`, {
            headers: {
                authorization: `Bearer ${exchanged.token}`,
                'x-custom': 'kept',
                connection: 'keep-alive, x-hop',
                'x-hop': 'secret',
                'x-forwarded-for': '203.0.113.7',
                'x-forwarded-proto': 'https',
                'x-forwarded-host': 'spoofed.example.com',
            },
        })
        expect(proxyRes.status).toBe(200)
        expect(proxyRes.json()).toEqual({ ok: true, fromUpstream: true })
        expect(proxyRes.headers['x-upstream']).toBe('yes')
        const upstreamReq = g.upstream.requests.at(-1)
        expect(upstreamReq?.method).toBe('GET')
        expect(upstreamReq?.url).toBe('/api/v1/meta')
        expect(upstreamReq?.headers.authorization).toBe(
            `Bearer ${exchanged.token}`
        )
        expect(upstreamReq?.headers['x-custom']).toBe('kept')
        expect(upstreamReq?.headers['x-hop']).toBeUndefined()
        expect(upstreamReq?.headers['x-forwarded-for']).toBeUndefined()
        expect(upstreamReq?.headers['x-forwarded-proto']).toBeUndefined()
        expect(upstreamReq?.headers['x-forwarded-host']).toBeUndefined()
        expect(
            JSON.stringify(upstreamReq?.headers ?? {}).includes(
                'header.payload.signature'
            )
        ).toBe(false)

        const appSession = await g.run(
            g.service.exchange({
                token: 'app-token',
                input: {},
                requestId: 'req-app-proxy',
            })
        )
        const appProxy = await rawRequest(`${g.started.url}/api/v1/meta`, {
            headers: { authorization: `Bearer ${appSession.token}` },
        })
        expect(appProxy.status).toBe(403)
        expect(appProxy.json()).toMatchObject({
            code: 'PERMISSION_DENIED',
            reason: 'gateway_workload_principal_required',
        })
        expect(g.upstream.requests).toHaveLength(1)

        const noAuth = await rawRequest(`${g.started.url}/api/v1/meta`)
        expect(noAuth.status).toBe(401)
        const events = await g.auditEvents()
        expect(
            events.some(
                (e) =>
                    e.decision === 'denied' &&
                    e.errorCode === 'gateway_workload_principal_required'
            )
        ).toBe(true)
    })

    it('streams request bodies through the proxy to the Unix socket', async () => {
        const g = await startGateway()
        if (!g.started.ok) throw new Error('expected listener')
        const exchanged = await g.run(
            g.service.exchange({
                token: 'header.payload.signature',
                input: {},
                requestId: 'req-proxy-post',
            })
        )
        const payload = JSON.stringify({ event: 'deploy', n: 1 })
        const res = await rawRequest(`${g.started.url}/api/v1/logs/emit`, {
            method: 'POST',
            headers: {
                authorization: `Bearer ${exchanged.token}`,
                'content-type': 'application/json',
            },
            body: payload,
        })
        expect(res.status).toBe(200)
        const upstreamReq = g.upstream.requests.at(-1)
        expect(upstreamReq?.method).toBe('POST')
        expect(upstreamReq?.url).toBe('/api/v1/logs/emit')
        expect(upstreamReq?.body).toBe(payload)
        expect(upstreamReq?.headers['content-type']).toBe('application/json')
    })

    it('forwards trusted proxy headers only when explicitly enabled', async () => {
        const g = await startGateway({
            env: { RUNTIME_GATEWAY_TRUST_PROXY_HEADERS: 'true' },
        })
        if (!g.started.ok) throw new Error('expected listener')
        const exchanged = await g.run(
            g.service.exchange({
                token: 'header.payload.signature',
                input: {},
                requestId: 'req-trust',
            })
        )
        const res = await rawRequest(`${g.started.url}/api/v1/meta`, {
            headers: {
                authorization: `Bearer ${exchanged.token}`,
                'x-forwarded-for': '203.0.113.7, 10.0.0.1',
                'x-forwarded-proto': 'https',
                'x-forwarded-host': 'gateway.example.com',
            },
        })
        expect(res.status).toBe(200)
        const upstreamReq = g.upstream.requests.at(-1)
        expect(upstreamReq?.headers['x-forwarded-for']).toBe(
            '203.0.113.7, 10.0.0.1'
        )
        expect(upstreamReq?.headers['x-forwarded-proto']).toBe('https')
        expect(upstreamReq?.headers['x-forwarded-host']).toBe(
            'gateway.example.com'
        )
    })

    it('maps a missing upstream socket to a typed 503 and non-stream timeouts to 504', async () => {
        const missing = await startGateway({
            upstreamSocketPath: join(tmpdir(), 'does-not-exist-runtime.sock'),
        })
        if (!missing.started.ok) throw new Error('expected listener')
        const session = await missing.run(
            missing.service.exchange({
                token: 'header.payload.signature',
                input: {},
                requestId: 'req-upstream-down',
            })
        )
        const down = await rawRequest(`${missing.started.url}/api/v1/meta`, {
            headers: { authorization: `Bearer ${session.token}` },
        })
        expect(down.status).toBe(503)
        expect(down.json()).toMatchObject({
            code: 'UNAVAILABLE',
            reason: 'gateway_upstream_unavailable',
        })

        const upstream = await startUpstream()
        upstream.setHandler((_req, res) => {
            const timer = setTimeout(() => {
                if (!res.writableEnded) {
                    res.setHeader('content-type', 'application/json')
                    res.end('{"late":true}')
                }
            }, 500)
            res.on('close', () => {
                clearTimeout(timer)
            })
        })
        const slow = await startGateway({
            upstream,
            env: { RUNTIME_GATEWAY_REQUEST_TIMEOUT_MS: '80' },
        })
        if (!slow.started.ok) throw new Error('expected listener')
        const slowSession = await slow.run(
            slow.service.exchange({
                token: 'header.payload.signature',
                input: {},
                requestId: 'req-timeout',
            })
        )
        const timeout = await rawRequest(`${slow.started.url}/api/v1/meta`, {
            headers: { authorization: `Bearer ${slowSession.token}` },
        })
        expect(timeout.status).toBe(504)
        expect(timeout.json()).toMatchObject({
            code: 'DEADLINE_EXCEEDED',
            reason: 'gateway_upstream_timeout',
        })
    })

    it('passes SSE frames through byte-for-byte and preserves SSE headers', async () => {
        const upstream = await startUpstream()
        const frames = [
            'event: log\ndata: {"line":1}\n\n',
            ': heartbeat\n\n',
            'event: log\ndata: line-a\ndata: line-b\n\n',
        ]
        upstream.setHandler((_req, res) => {
            res.writeHead(200, {
                'content-type': 'text/event-stream; charset=utf-8',
                'cache-control': 'no-cache, no-transform',
                'x-custom-sse': 'kept',
            })
            res.write(frames[0])
            setTimeout(() => res.write(frames[1]), 20)
            setTimeout(() => {
                res.write(frames[2])
                res.end()
            }, 40)
        })
        const g = await startGateway({ upstream })
        if (!g.started.ok) throw new Error('expected listener')
        const session = await g.run(
            g.service.exchange({
                token: 'header.payload.signature',
                input: {},
                requestId: 'req-sse',
            })
        )
        const started = Date.now()
        const res = await rawRequest(
            `${g.started.url}/api/v1/logs/stream?follow=1`,
            { headers: { authorization: `Bearer ${session.token}` } }
        )
        expect(Date.now() - started).toBeGreaterThanOrEqual(30)
        expect(res.status).toBe(200)
        expect(String(res.headers['content-type'])).toContain(
            'text/event-stream'
        )
        expect(res.headers['cache-control']).toBe('no-cache, no-transform')
        expect(res.headers['x-custom-sse']).toBe('kept')
        expect(res.headers['x-accel-buffering']).toBe('no')
        expect(res.text).toBe(frames.join(''))
        expect(g.upstream.requests.at(-1)?.url).toBe(
            '/api/v1/logs/stream?follow=1'
        )
    })

    it('ends an SSE response when upstream goes silent past the silence timeout', async () => {
        const upstream = await startUpstream()
        let upstreamClosed = 0
        upstream.setHandler((_req, res) => {
            res.writeHead(200, {
                'content-type': 'text/event-stream',
                'cache-control': 'no-cache',
            })
            res.write('event: log\ndata: first\n\n')
            res.on('close', () => {
                upstreamClosed += 1
            })
            // never ends
        })
        const g = await startGateway({
            upstream,
            env: { RUNTIME_GATEWAY_SSE_SILENCE_TIMEOUT_MS: '120' },
            onUpstreamClosed: () => undefined,
        })
        if (!g.started.ok) throw new Error('expected listener')
        const session = await g.run(
            g.service.exchange({
                token: 'header.payload.signature',
                input: {},
                requestId: 'req-sse-silence',
            })
        )
        const started = Date.now()
        const res = await rawRequest(`${g.started.url}/api/v1/logs/stream`, {
            headers: { authorization: `Bearer ${session.token}` },
        })
        expect(Date.now() - started).toBeLessThan(2_000)
        expect(res.status).toBe(200)
        expect(res.text).toBe('event: log\ndata: first\n\n')
        await new Promise((resolve) => setTimeout(resolve, 80))
        expect(upstreamClosed).toBeGreaterThanOrEqual(1)
    })

    it('keeps an SSE stream alive while frames arrive and resets the silence timer', async () => {
        const upstream = await startUpstream()
        upstream.setHandler((_req, res) => {
            res.writeHead(200, { 'content-type': 'text/event-stream' })
            let count = 0
            const interval = setInterval(() => {
                count += 1
                res.write(`event: log\ndata: frame-${String(count)}\n\n`)
                if (count === 4) {
                    clearInterval(interval)
                    res.end()
                }
            }, 30)
            res.on('close', () => {
                clearInterval(interval)
            })
        })
        const g = await startGateway({
            upstream,
            env: { RUNTIME_GATEWAY_SSE_SILENCE_TIMEOUT_MS: '120' },
        })
        if (!g.started.ok) throw new Error('expected listener')
        const session = await g.run(
            g.service.exchange({
                token: 'header.payload.signature',
                input: {},
                requestId: 'req-sse-alive',
            })
        )
        const res = await rawRequest(`${g.started.url}/api/v1/logs/stream`, {
            headers: { authorization: `Bearer ${session.token}` },
        })
        expect(res.status).toBe(200)
        expect(res.text).toBe(
            [1, 2, 3, 4]
                .map((n) => `event: log\ndata: frame-${String(n)}\n\n`)
                .join('')
        )
    })

    it('cancels the upstream SSE request when the client disconnects', async () => {
        const upstream = await startUpstream()
        let upstreamClosed = 0
        upstream.setHandler((_req, res) => {
            res.writeHead(200, { 'content-type': 'text/event-stream' })
            res.write('event: log\ndata: start\n\n')
            const interval = setInterval(() => {
                if (!res.destroyed && !res.writableEnded) {
                    res.write('event: log\ndata: tick\n\n')
                }
            }, 20)
            res.on('close', () => {
                clearInterval(interval)
                upstreamClosed += 1
            })
        })
        const g = await startGateway({ upstream })
        if (!g.started.ok) throw new Error('expected listener')
        const session = await g.run(
            g.service.exchange({
                token: 'header.payload.signature',
                input: {},
                requestId: 'req-sse-cancel',
            })
        )
        const target = new URL(`${g.started.url}/api/v1/logs/stream`)
        await new Promise<void>((resolve) => {
            const req = httpRequest(
                {
                    hostname: target.hostname,
                    port: target.port,
                    path: target.pathname,
                    headers: {
                        authorization: `Bearer ${session.token}`,
                    },
                },
                (res) => {
                    res.once('data', () => {
                        req.destroy()
                        res.destroy()
                        resolve()
                    })
                }
            )
            req.on('error', () => {
                // expected after destroy
            })
            req.end()
        })
        const deadline = Date.now() + 1_500
        while (upstreamClosed === 0 && Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 20))
        }
        expect(upstreamClosed).toBeGreaterThanOrEqual(1)
    })

    it('preserves large SSE payloads across many chunks for a slow client', async () => {
        const upstream = await startUpstream()
        const frames: string[] = []
        for (let i = 0; i < 30; i += 1) {
            frames.push(
                `event: log\ndata: ${'x'.repeat(2_000)}-${String(i)}\n\n`
            )
        }
        upstream.setHandler((_req, res) => {
            res.writeHead(200, { 'content-type': 'text/event-stream' })
            let index = 0
            const pump = () => {
                if (index >= frames.length) {
                    res.end()
                    return
                }
                const frame = frames[index]
                index += 1
                if (frame !== undefined) res.write(frame)
                setTimeout(pump, 2)
            }
            pump()
        })
        const g = await startGateway({ upstream })
        if (!g.started.ok) throw new Error('expected listener')
        const session = await g.run(
            g.service.exchange({
                token: 'header.payload.signature',
                input: {},
                requestId: 'req-sse-slow',
            })
        )
        const target = new URL(`${g.started.url}/api/v1/logs/stream`)
        const received = await new Promise<string>((resolve, reject) => {
            const req = httpRequest(
                {
                    hostname: target.hostname,
                    port: target.port,
                    path: target.pathname,
                    headers: {
                        authorization: `Bearer ${session.token}`,
                    },
                },
                (res) => {
                    const chunks: Buffer[] = []
                    let paused = false
                    res.on('data', (chunk: Buffer) => {
                        chunks.push(chunk)
                        if (!paused) {
                            paused = true
                            res.pause()
                            setTimeout(() => res.resume(), 15)
                        }
                    })
                    res.on('end', () => {
                        resolve(Buffer.concat(chunks).toString('utf8'))
                    })
                    res.on('error', reject)
                }
            )
            req.on('error', reject)
            req.end()
        })
        expect(received).toBe(frames.join(''))
    })
})
