import { call } from '@orpc/server'
import { Effect, Redacted } from 'effect'
import { beforeEach, describe, expect, it } from 'vitest'

import type { EffectHostShape } from '@deployer/nest-effect'
import {
    codeProofInput,
    generateX25519KeyPair,
    hmacSha256Base64Url,
} from '@deployer/setup-e2e'

import { openEnvelope } from './envelope-codec'
import { TunnelSessionState, buildTunnelRouter } from './tunnel-router'

import type { SetupSessionClientShape } from '../local/clients/setup-session-client'

const SESSION_ID = 'session-1'
const CLAIM = 'claim-token'
const PAIRING_CODE = '7H4K92PD'

const setup = {
    snapshot: () => Effect.fail(new Error('not used')),
    events: () => Effect.fail(new Error('not used')),
} as unknown as SetupSessionClientShape

const host = {
    runUnwrapped: (effect: Effect.Effect<unknown>) => Effect.runPromise(effect),
    fork: () => () => Promise.resolve(),
} as unknown as EffectHostShape

function createSession(
    options: {
        expiresAt?: number
        pairingCode?: string
    } = {}
): TunnelSessionState {
    const pair = createCliPair()
    return new TunnelSessionState({
        sessionId: SESSION_ID,
        claimToken: Redacted.make(CLAIM),
        pairingCode: options.pairingCode ?? PAIRING_CODE,
        cliPublicKey: pair.publicKey,
        cliPrivateKey: pair.privateKey,
        cliNonce: 'cli-nonce',
        keyMac: 'key-mac',
        claimCommitment: 'commitment',
        fingerprint: 'ab:cd:12:34',
        uiVersion: '1-0',
        protocolVersion: 1,
        deploymentVersion: '0.0.1',
        mode: 'first-run',
        expiresAt: options.expiresAt ?? Date.now() + 60_000,
        browserUrl: 'http://setup.local/s/session-1#s=session-1',
        relayBrowserUrl: 'http://setup.local/s/session-1',
        tunnelUrl: 'ws://relay.local/tunnel',
        tunnelCredential: Redacted.make('tunnel-credential'),
    })
}

// The CLI key pair is generated asynchronously; the session constructor is
// synchronous, so tests generate it before constructing the state.
let cliPair: Awaited<ReturnType<typeof generateX25519KeyPair>> | undefined
function createCliPair() {
    if (cliPair === undefined) {
        throw new Error('the CLI key pair was not prepared')
    }
    return cliPair
}

async function codePayload(input: {
    code?: string
    proofSecret: string
    browserPublicKey: string
    browserNonce: string
}) {
    const code = input.code ?? PAIRING_CODE
    return {
        sessionId: SESSION_ID,
        code,
        browserPublicKey: input.browserPublicKey,
        browserNonce: input.browserNonce,
        proof: await hmacSha256Base64Url(
            input.proofSecret,
            codeProofInput({
                sessionId: SESSION_ID,
                code,
                browserPublicKey: input.browserPublicKey,
                browserNonce: input.browserNonce,
            })
        ),
    }
}

async function browserMaterial() {
    const pair = await generateX25519KeyPair()
    return {
        browserPublicKey: pair.publicKey,
        browserNonce: 'browser-nonce',
    }
}

/**
 * `Router` is a union of procedures and nested routers; the implementation
 * knows the shape but the exported return type deliberately stays generic.
 */
function pairingCodeProcedure(
    router: ReturnType<typeof buildTunnelRouter>
): Parameters<typeof call>[0] {
    return (
        router as unknown as {
            pairing: { code: Parameters<typeof call>[0] }
        }
    ).pairing.code
}

describe('tunnel pairing code fallback', () => {
    beforeEach(async () => {
        cliPair = await generateX25519KeyPair()
    })

    it('completes pairing from the short code and publishes a sealed paired event', async () => {
        const session = createSession()
        const router = buildTunnelRouter({ session, setup, host })
        const browser = await browserMaterial()
        const payload = await codePayload({
            proofSecret: PAIRING_CODE,
            ...browser,
        })

        await expect(
            call(pairingCodeProcedure(router), payload, {
                context: { sessionId: SESSION_ID },
            })
        ).resolves.toEqual({ accepted: true })

        expect(session.paired).toBe(true)
        expect(session.browserPublicKey).toBe(browser.browserPublicKey)
        const e2eKey = session.e2eKey
        if (e2eKey === null) throw new Error('pairing did not derive a key')

        const iterator = session.events.subscribe()
        const next = await iterator.next()
        expect(next.done).toBe(false)
        if (next.done) return
        const inner = await openEnvelope(e2eKey, next.value)
        expect(inner).toEqual({ type: 'paired', sessionId: SESSION_ID })
    })

    it('also accepts a proof keyed by the CLI-held claim', async () => {
        const session = createSession()
        const router = buildTunnelRouter({ session, setup, host })
        const browser = await browserMaterial()
        const payload = await codePayload({
            proofSecret: CLAIM,
            ...browser,
        })

        await expect(
            call(pairingCodeProcedure(router), payload, {
                context: { sessionId: SESSION_ID },
            })
        ).resolves.toEqual({ accepted: true })
        expect(session.paired).toBe(true)
    })

    it('rejects a wrong code and allows the correct code afterwards', async () => {
        const session = createSession()
        const router = buildTunnelRouter({ session, setup, host })
        const browser = await browserMaterial()

        const wrong = await codePayload({
            code: 'AAAA1111',
            proofSecret: 'AAAA1111',
            ...browser,
        })
        await expect(
            call(pairingCodeProcedure(router), wrong, {
                context: { sessionId: SESSION_ID },
            })
        ).resolves.toEqual({ accepted: false })
        expect(session.paired).toBe(false)

        const right = await codePayload({
            proofSecret: PAIRING_CODE,
            ...browser,
        })
        await expect(
            call(pairingCodeProcedure(router), right, {
                context: { sessionId: SESSION_ID },
            })
        ).resolves.toEqual({ accepted: true })
    })

    it('rejects a replay after the session is paired', async () => {
        const session = createSession()
        const router = buildTunnelRouter({ session, setup, host })
        const browser = await browserMaterial()
        const payload = await codePayload({
            proofSecret: PAIRING_CODE,
            ...browser,
        })

        await call(pairingCodeProcedure(router), payload, {
            context: { sessionId: SESSION_ID },
        })
        await expect(
            call(pairingCodeProcedure(router), payload, {
                context: { sessionId: SESSION_ID },
            })
        ).resolves.toEqual({ accepted: false })
    })

    it('rejects an expired session without pairing', async () => {
        const session = createSession({ expiresAt: Date.now() - 1 })
        const router = buildTunnelRouter({ session, setup, host })
        const browser = await browserMaterial()
        const payload = await codePayload({
            proofSecret: PAIRING_CODE,
            ...browser,
        })

        await expect(
            call(pairingCodeProcedure(router), payload, {
                context: { sessionId: SESSION_ID },
            })
        ).resolves.toEqual({ accepted: false })
        expect(session.paired).toBe(false)
    })
})
