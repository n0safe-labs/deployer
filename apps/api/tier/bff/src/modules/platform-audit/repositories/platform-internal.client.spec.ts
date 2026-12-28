import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { identityGovernanceInternalContract } from '@deployer/identity-contracts'
import { orchestratorPlatformInternalContract } from '@deployer/orchestrator-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { verifySystemActorClaimWithReason } from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import { ServiceClients } from '@deployer/shared/server'

import {
    callIdentityGovernance,
    callOrchestratorPlatform,
} from './platform-internal.client'

const SECRET = 'test-platform-secret-value'
const EXPIRED_NOW = new Date(Date.now() + 5 * 60 * 1000)

type CapturedCall = {
    readonly name: string
    readonly contract: unknown
    readonly token: string
}

function setup(options: {
    readonly secret?: string | null
    readonly rejectSecretWith?: Error
    readonly withClients?: boolean
    readonly withSecret?: boolean
} = {}) {
    const captured: CapturedCall[] = []
    const orchestratorClient = { service: 'orchestrator' }
    const identityClient = { service: 'identity' }
    const systemActorEffectFor = vi.fn(
        (name: string, contract: unknown, token: string) => {
            captured.push({ name, contract, token })
            return name === 'orchestrator'
                ? orchestratorClient
                : identityClient
        }
    )
    const get = vi.fn(() =>
        options.rejectSecretWith !== undefined
            ? Effect.fail(options.rejectSecretWith)
            : Effect.succeed(
                  options.secret === undefined ? SECRET : options.secret
              )
    )

    const provide = <A, E>(
        effect: Effect.Effect<A, E, ServiceClients | PlatformSecret>
    ): Effect.Effect<A, E, never> => {
        let provided: Effect.Effect<
            A,
            E,
            ServiceClients | PlatformSecret
        > = effect
        if (options.withClients !== false) {
            provided = provided.pipe(
                Effect.provideService(ServiceClients, {
                    systemActorEffectFor,
                } as unknown as ServiceClients['Service'])
            )
        }
        if (options.withSecret !== false) {
            provided = provided.pipe(
                Effect.provideService(PlatformSecret, {
                    get,
                    accepted: () => Effect.succeed([]),
                } as unknown as PlatformSecret['Service'])
            )
        }
        return provided as Effect.Effect<A, E, never>
    }

    return {
        captured,
        orchestratorClient,
        identityClient,
        systemActorEffectFor,
        get,
        provide,
    }
}

function flip<A, E>(
    effect: Effect.Effect<A, E, never>
): Promise<E> {
    return Effect.runPromise(Effect.flip(effect))
}

const expectRejectedClaims = (token: string, audience: string) => {
    expect(
        verifySystemActorClaimWithReason(token, SECRET, audience)
    ).toMatchObject({ ok: true })
    expect(
        verifySystemActorClaimWithReason(token, SECRET, 'other')
    ).toMatchObject({ ok: false, reason: 'wrong-audience' })
    expect(
        verifySystemActorClaimWithReason(token, 'wrong-secret', audience)
    ).toMatchObject({ ok: false, reason: 'bad-signature' })
    expect(
        verifySystemActorClaimWithReason(
            token,
            SECRET,
            audience,
            EXPIRED_NOW
        )
    ).toMatchObject({ ok: false, reason: 'expired' })
    const [payload, signature] = token.split('.')
    const badSignature = `${payload}.${(signature ?? '').slice(0, -1)}${
        signature?.endsWith('A') ? 'B' : 'A'
    }`
    expect(
        verifySystemActorClaimWithReason(badSignature, SECRET, audience)
    ).toMatchObject({ ok: false, reason: 'bad-signature' })
    expect(
        verifySystemActorClaimWithReason('not-a-token', SECRET, audience)
    ).toMatchObject({ ok: false, reason: 'malformed' })
    expect(
        verifySystemActorClaimWithReason('', SECRET, audience)
    ).toMatchObject({ ok: false, reason: 'missing-token' })
    expect(
        verifySystemActorClaimWithReason(token, '', audience)
    ).toMatchObject({ ok: false, reason: 'no-secret' })
}

describe('callOrchestratorPlatform', () => {
    it('signs a fresh svc-bff claim for aud orchestrator and calls the orchestrator contract', async () => {
        const fake = setup()
        const result = await Effect.runPromise(
            fake.provide(
                callOrchestratorPlatform((client) =>
                    Effect.succeed(
                        client ===
                            (fake.orchestratorClient as unknown as typeof client)
                    )
                )
            )
        )

        expect(result).toBe(true)
        expect(fake.get).toHaveBeenCalledTimes(1)
        expect(fake.captured).toHaveLength(1)
        const call = fake.captured[0]
        expect(call?.name).toBe('orchestrator')
        expect(call?.contract).toBe(orchestratorPlatformInternalContract)
        const verified = verifySystemActorClaimWithReason(
            call?.token ?? '',
            SECRET,
            'orchestrator'
        )
        expect(verified).toMatchObject({
            ok: true,
            claim: { source: 'svc-bff', aud: 'orchestrator' },
        })
        expectRejectedClaims(call?.token ?? '', 'orchestrator')
    })

    it('fails before calling the peer when the secret is missing, blank or unreadable', async () => {
        for (const options of [
            { secret: null },
            { secret: '' },
            { secret: '   ' },
        ]) {
            const fake = setup(options)
            const failure = await flip(
                fake.provide(callOrchestratorPlatform(() => Effect.void))
            )
            expect(failure).toBeInstanceOf(StorageFailure)
            expect(fake.systemActorEffectFor).not.toHaveBeenCalled()
            expect(JSON.stringify(failure)).not.toContain('test-platform')
        }

        const leak = 'hunter2-secret-in-store-error'
        const fake = setup({
            rejectSecretWith: new Error(`secret store failed: ${leak}`),
        })
        const failure = await flip(
            fake.provide(callOrchestratorPlatform(() => Effect.void))
        )
        expect(failure).toBeInstanceOf(StorageFailure)
        expect(JSON.stringify(failure)).not.toContain(leak)
        expect(String((failure as { cause?: unknown }).cause)).not.toContain(
            leak
        )
        expect(fake.systemActorEffectFor).not.toHaveBeenCalled()
    })

    it('fails as StorageFailure when ServiceClients or PlatformSecret is absent', async () => {
        for (const options of [
            { withClients: false },
            { withSecret: false },
            { withClients: false, withSecret: false },
        ]) {
            const fake = setup(options)
            const failure = await flip(
                fake.provide(callOrchestratorPlatform(() => Effect.void))
            )
            expect(failure).toBeInstanceOf(StorageFailure)
            expect(fake.systemActorEffectFor).not.toHaveBeenCalled()
        }
    })

    it('wraps downstream failures as StorageFailure without losing the original cause', async () => {
        const fake = setup()
        const downstream = new Error('orchestrator refused')
        const failure = await flip(
            fake.provide(
                callOrchestratorPlatform(() => Effect.fail(downstream))
            )
        )
        expect(failure).toBeInstanceOf(StorageFailure)
        expect((failure as { cause?: unknown }).cause).toBe(downstream)
    })
})

describe('callIdentityGovernance', () => {
    it('signs a fresh svc-bff claim for aud identity and calls the identity governance contract', async () => {
        const fake = setup()
        const result = await Effect.runPromise(
            fake.provide(
                callIdentityGovernance((client) =>
                    Effect.succeed(
                        client ===
                            (fake.identityClient as unknown as typeof client)
                    )
                )
            )
        )

        expect(result).toBe(true)
        expect(fake.get).toHaveBeenCalledTimes(1)
        expect(fake.captured).toHaveLength(1)
        const call = fake.captured[0]
        expect(call?.name).toBe('identity')
        expect(call?.contract).toBe(identityGovernanceInternalContract)
        const verified = verifySystemActorClaimWithReason(
            call?.token ?? '',
            SECRET,
            'identity'
        )
        expect(verified).toMatchObject({
            ok: true,
            claim: { source: 'svc-bff', aud: 'identity' },
        })
        expectRejectedClaims(call?.token ?? '', 'identity')
    })

    it('fails before calling identity when the secret is missing', async () => {
        const fake = setup({ secret: null })
        const failure = await flip(
            fake.provide(callIdentityGovernance(() => Effect.void))
        )
        expect(failure).toBeInstanceOf(StorageFailure)
        expect(fake.systemActorEffectFor).not.toHaveBeenCalled()
    })
})
