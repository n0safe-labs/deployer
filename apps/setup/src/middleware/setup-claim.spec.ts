import * as http from 'node:http'

import express from 'express'
import { afterEach, describe, expect, it } from 'vitest'

import {
    createSetupClaimGuard,
    generateClaimToken,
    SETUP_CLAIM_COOKIE,
    SETUP_CLAIM_HEADER,
    type SetupClaimState,
} from './setup-claim'

import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * SETUP-003: the operator claim token is what stands between the internet and a
 * wizard that mints the first super-admin. These tests pin the contract the
 * installer and the roadmap promise: a claim link exchanges for a cookie, the
 * mutating/probing paths refuse an unclaimed caller, reads stay open, and a
 * successful trigger retires the link.
 */
const TOKEN = 'test-claim-token-0123456789'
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

async function listenGuard(
    state?: SetupClaimState
): Promise<{ base: string; state: SetupClaimState }> {
    const effective = state ?? { completed: false }
    const app = express()
    app.use(express.json())
    app.use(createSetupClaimGuard(TOKEN, effective))
    app.use((req, res) => {
        if (req.path === '/setup/trigger') {
            res.status(201).json({ accepted: true })
            return
        }
        res.status(418).json({ passthrough: true })
    })
    const port = await listen(http.createServer(app))
    return { base: `http://127.0.0.1:${port}`, state: effective }
}

describe('createSetupClaimGuard', () => {
    it('leaves read-only and non-setup paths anonymous', async () => {
        const { base } = await listenGuard()

        for (const path of [
            '/setup/state',
            '/setup/health',
            '/setup/stream',
            '/',
        ]) {
            const response = await fetch(`${base}${path}`)
            expect(response.status, path).toBe(418)
        }
    })

    it('refuses /setup/trigger and a probe without a claim', async () => {
        const { base } = await listenGuard()

        for (const path of ['/setup/trigger', '/setup/probe/database']) {
            const response = await fetch(`${base}${path}`, { method: 'POST' })
            expect(response.status, path).toBe(401)
            expect(await response.json()).toMatchObject({
                message: expect.stringContaining('claim token'),
            })
        }
    })

    it('accepts the claim header and the exchanged cookie', async () => {
        const { base } = await listenGuard()

        // Exchange BEFORE the trigger: a successful trigger retires the link.
        const exchanged = await fetch(`${base}/?claim=${TOKEN}`, {
            redirect: 'manual',
        })
        expect(exchanged.status).toBe(302)
        const cookie = exchanged.headers.get('set-cookie') ?? ''
        expect(cookie).toContain(`${SETUP_CLAIM_COOKIE}=${TOKEN}`)
        expect(cookie).toContain('HttpOnly')

        const withHeader = await fetch(`${base}/setup/trigger`, {
            method: 'POST',
            headers: { [SETUP_CLAIM_HEADER]: TOKEN },
        })
        expect(withHeader.status).toBe(201)

        const withCookie = await fetch(`${base}/setup/trigger`, {
            method: 'POST',
            headers: { cookie: `${SETUP_CLAIM_COOKIE}=${TOKEN}` },
        })
        expect(withCookie.status).toBe(201)
    })

    it('refuses a wrong claim instead of downgrading to anonymous', async () => {
        const { base } = await listenGuard()

        const wrongLink = await fetch(`${base}/?claim=not-the-token-000000`, {
            redirect: 'manual',
        })
        expect(wrongLink.status).toBe(401)

        const wrongHeader = await fetch(`${base}/setup/trigger`, {
            method: 'POST',
            headers: { [SETUP_CLAIM_HEADER]: 'not-the-token-000000' },
        })
        expect(wrongHeader.status).toBe(401)
    })

    it('retires the claim link after a successful trigger but keeps the run retryable', async () => {
        const { base, state } = await listenGuard()

        const trigger = await fetch(`${base}/setup/trigger`, {
            method: 'POST',
            headers: { [SETUP_CLAIM_HEADER]: TOKEN },
        })
        expect(trigger.status).toBe(201)
        expect(state.completed).toBe(true)

        const reuse = await fetch(`${base}/?claim=${TOKEN}`, {
            redirect: 'manual',
        })
        expect(reuse.status).toBe(410)

        // The cookie still works: a retry of a failed stage is legitimate.
        const retry = await fetch(`${base}/setup/trigger`, {
            method: 'POST',
            headers: { cookie: `${SETUP_CLAIM_COOKIE}=${TOKEN}` },
        })
        expect(retry.status).toBe(201)
    })

    it('redeems the claim link ONCE and keeps the run retryable', async () => {
        const { base, state } = await listenGuard()

        const first = await fetch(`${base}/?claim=${TOKEN}`, {
            redirect: 'manual',
        })
        expect(first.status).toBe(302)
        expect(state.exchanged).toBe(true)

        // A leaked link cannot re-claim a run that is already in progress.
        const replay = await fetch(`${base}/?claim=${TOKEN}`, {
            redirect: 'manual',
        })
        expect(replay.status).toBe(410)

        // The cookie/header the first exchange got is the run's bearer, so a
        // failed stage can still be retried.
        const retry = await fetch(`${base}/setup/trigger`, {
            method: 'POST',
            headers: { [SETUP_CLAIM_HEADER]: TOKEN },
        })
        expect(retry.status).toBe(201)
    })

    it('refuses an EXPIRED claim on the link and on the mutating paths', async () => {
        const { base } = await listenGuard({
            completed: false,
            expiresAt: Date.now() - 1,
        })

        const link = await fetch(`${base}/?claim=${TOKEN}`, {
            redirect: 'manual',
        })
        expect(link.status).toBe(410)

        const trigger = await fetch(`${base}/setup/trigger`, {
            method: 'POST',
            headers: { [SETUP_CLAIM_HEADER]: TOKEN },
        })
        expect(trigger.status).toBe(410)

        // The page still renders: the operator must be able to see why it is over.
        const page = await fetch(`${base}/setup/state`)
        expect(page.status).toBe(418)
    })

    it('generates a URL-safe token and refuses a short one', () => {
        const generated = generateClaimToken()
        expect(generated).toMatch(/^[A-Za-z0-9_-]{16,}$/)
        expect(generated).not.toBe(generateClaimToken())

        expect(() => createSetupClaimGuard('short')).toThrow(/at least 16/)
    })
})
