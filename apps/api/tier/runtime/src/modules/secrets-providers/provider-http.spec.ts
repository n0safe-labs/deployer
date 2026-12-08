import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { EgressPolicy } from '@deployer/effect-infra'

import {
    createProviderHttpTransport,
    nodeProviderHttpTransport,
} from './provider-http'

const allowLocal: EgressPolicy = {
    ...EgressPolicy.operatorTarget,
    denyClasses: [],
    timeout: '2 seconds',
}

let server: Bun.Server<undefined>
let base: string

beforeAll(() => {
    server = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        fetch: (request) => {
            const path = new URL(request.url).pathname
            switch (path) {
                case '/ok':
                    return Response.json({ version: '1.18.2' })
                case '/slow':
                    return new Promise<Response>(() => undefined)
                case '/big':
                    return new Response('x'.repeat(1024 * 1024 + 1))
                case '/redirect':
                    return new Response(null, {
                        status: 302,
                        headers: { location: '/ok' },
                    })
                default:
                    return new Response('nope', { status: 404 })
            }
        },
    })
    base = `http://127.0.0.1:${String(server.port)}`
})

afterAll(async () => {
    await server.stop(true)
})

const transport = createProviderHttpTransport({ policy: allowLocal })

const request = (
    path: string,
    overrides: Partial<Parameters<typeof transport>[0]> = {}
) =>
    transport({
        url: `${base}${path}`,
        method: 'GET',
        headers: {},
        caCertificate: null,
        ...overrides,
    })

describe('the provider HTTP boundary', () => {
    it('maps a response to the status and text the provider clients read', async () => {
        const response = await request('/ok')
        expect(response.ok).toBe(true)
        expect(response.status).toBe(200)
        await expect(response.text()).resolves.toContain('1.18.2')
    })

    it('aborts a slow provider at the request deadline', async () => {
        await expect(request('/slow', { timeoutMs: 50 })).rejects.toThrow(
            /Timed out/
        )
    })

    it('aborts the in-flight request when the caller signal aborts', async () => {
        const controller = new AbortController()
        const pending = request('/slow', { signal: controller.signal })
        controller.abort()
        await expect(pending).rejects.toThrow(/aborted/)
    })

    it('refuses an oversized body instead of buffering it', async () => {
        await expect(request('/big')).rejects.toThrow(/Response too large/)
    })

    it('refuses a redirect instead of following it', async () => {
        await expect(request('/redirect')).rejects.toThrow(
            /Redirect not followed/
        )
    })

    it('reports a connection that cannot be opened', async () => {
        await expect(
            transport({
                url: 'http://127.0.0.1:1/',
                method: 'GET',
                headers: {},
                caCertificate: null,
            })
        ).rejects.toThrow(/Connection failed/)
    })

    it('refuses loopback under the production operator policy', async () => {
        await expect(
            nodeProviderHttpTransport({
                url: `${base}/ok`,
                method: 'GET',
                headers: {},
                caCertificate: null,
            })
        ).rejects.toThrow(/network policy/)
    })
})

describe.skipIf(Bun.which('openssl') === null)(
    'the provider HTTP boundary with a custom CA',
    () => {
        let dir = ''
        let tlsServer: Bun.Server<undefined>
        let caPem = ''
        let port = 0

        const generate = async (
            name: string
        ): Promise<{ cert: string; key: string }> => {
            const proc = Bun.spawn(
                [
                    'openssl',
                    'req',
                    '-x509',
                    '-newkey',
                    'rsa:2048',
                    '-nodes',
                    '-days',
                    '1',
                    '-subj',
                    `/CN=${name}`,
                    '-addext',
                    `subjectAltName=DNS:${name}`,
                    '-keyout',
                    `${dir}/${name}.key`,
                    '-out',
                    `${dir}/${name}.crt`,
                ],
                { stdout: 'ignore', stderr: 'ignore' }
            )
            expect(await proc.exited).toBe(0)
            return {
                cert: await Bun.file(`${dir}/${name}.crt`).text(),
                key: await Bun.file(`${dir}/${name}.key`).text(),
            }
        }

        beforeAll(async () => {
            dir = await mkdtemp(join(tmpdir(), 'provider-http-tls-'))
            const certificate = await generate('vault.example.test')
            caPem = certificate.cert
            tlsServer = Bun.serve({
                port: 0,
                hostname: '127.0.0.1',
                tls: { cert: certificate.cert, key: certificate.key },
                fetch: () => Response.json({ version: '1.18.2' }),
            })
            port = tlsServer.port ?? 0
        })

        afterAll(async () => {
            await tlsServer.stop(true)
            await rm(dir, { recursive: true, force: true })
        })

        const tlsTransport = createProviderHttpTransport({
            policy: allowLocal,
            resolve: () => Promise.resolve([{ address: '127.0.0.1' }]),
        })

        const call = (caCertificate: string | null) =>
            tlsTransport({
                url: `https://vault.example.test:${String(port)}/`,
                method: 'GET',
                headers: {},
                caCertificate,
            })

        it('verifies the certificate for the original name with the configured CA', async () => {
            const response = await call(caPem)
            expect(response.ok).toBe(true)
            await expect(response.text()).resolves.toContain('1.18.2')
        })

        it('refuses the same certificate when no CA is configured', async () => {
            await expect(call(null)).rejects.toThrow(/Connection failed/)
        })
    }
)
