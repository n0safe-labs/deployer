import * as http from 'node:http'

import express from 'express'
import { afterEach, describe, expect, it } from 'vitest'

import { createSetupAuthProxy, SETUP_AUTH_PREFIX } from './setup-auth-proxy'

import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * The wizard's last step signs in through this proxy, and a mistake here shows
 * up as a 404 or a missing cookie on `setup.<host>` — not as a proxy error. The
 * proxy had no coverage (SETUP-033), so these tests pin the three properties
 * that matter: only `/api/auth` is proxied, the upstream sees its own Host, and
 * every `Set-Cookie` survives.
 */
const servers: Server[] = []

afterEach(async () => {
    await Promise.all(
        servers
            .splice(0)
            .map(
                (server) =>
                    new Promise<void>((resolve) =>
                        server.close(() => resolve())
                    )
            )
    )
})

async function listen(server: Server): Promise<number> {
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    return (server.address() as AddressInfo).port
}

function makeUpstream(): http.Server {
    return http.createServer((req, res) => {
        const chunks: Buffer[] = []
        req.on('data', (chunk: Buffer) => chunks.push(chunk))
        req.on('end', () => {
            res.statusCode = 201
            res.setHeader('content-type', 'application/json')
            // Two cookies: a merged object header would collapse them to one.
            res.setHeader('set-cookie', [
                'session=one; Path=/',
                'session=two; Path=/',
            ])
            res.end(
                JSON.stringify({
                    path: req.url,
                    method: req.method,
                    host: req.headers.host,
                    body: Buffer.concat(chunks).toString('utf8'),
                })
            )
        })
    })
}

async function listenProxy(target: string): Promise<string> {
    const app = express()
    app.use(express.json())
    app.use(createSetupAuthProxy(target))
    app.use((_req, res) => {
        res.status(418).json({ passthrough: true })
    })
    const server = http.createServer(app)
    const port = await listen(server)
    return `http://127.0.0.1:${port}`
}

describe('createSetupAuthProxy', () => {
    it('leaves paths outside /api/auth to the next handler', async () => {
        const upstream = makeUpstream()
        const upstreamPort = await listen(upstream)
        const base = await listenProxy(`http://127.0.0.1:${upstreamPort}`)

        const response = await fetch(`${base}/setup/state`)

        expect(response.status).toBe(418)
        expect(await response.json()).toEqual({ passthrough: true })
    })

    it('forwards the auth path, its body and the upstream Host, and keeps every Set-Cookie', async () => {
        const upstream = makeUpstream()
        const upstreamPort = await listen(upstream)
        const base = await listenProxy(`http://127.0.0.1:${upstreamPort}`)

        const response = await fetch(
            `${base}${SETUP_AUTH_PREFIX}/sign-in/email`,
            {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ email: 'admin@example.com' }),
            }
        )

        expect(response.status).toBe(201)
        const cookies = response.headers.get('set-cookie') ?? ''
        expect(cookies).toContain('session=one')
        expect(cookies).toContain('session=two')
        expect(await response.json()).toMatchObject({
            path: `${SETUP_AUTH_PREFIX}/sign-in/email`,
            method: 'POST',
            // The upstream builds absolute callback URLs from this header, so it
            // must NOT see the setup host the browser dialled.
            host: `127.0.0.1:${upstreamPort}`,
            body: JSON.stringify({ email: 'admin@example.com' }),
        })
    })

    it('answers 503 (not a hang) when the API is not up yet', async () => {
        // Bind then close: the port is real but nothing listens on it.
        const probe = http.createServer()
        const port = await listen(probe)
        await new Promise<void>((resolve) => probe.close(() => resolve()))

        const base = await listenProxy(`http://127.0.0.1:${port}`)
        const response = await fetch(`${base}${SETUP_AUTH_PREFIX}/session`)

        expect(response.status).toBe(503)
        expect(await response.json()).toMatchObject({
            message: expect.stringContaining('not reachable yet'),
        })
    })
})
