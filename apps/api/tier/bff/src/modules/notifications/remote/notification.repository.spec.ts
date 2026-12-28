import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { identityNotificationsInternalContract } from '@deployer/identity-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { verifySystemActorClaim } from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import { ServiceClients } from '@deployer/shared/server'

import { NotificationRepository } from './notification.repository'

const SECRET = 'platform-secret'
const NOW = new Date('2026-12-01T00:00:00.000Z')

const CHANNEL_ROW = {
    id: 'channel-1',
    scope: 'platform' as const,
    projectId: null,
    kind: 'gotify' as const,
    name: 'Ops push',
    target: 'https://gotify.example.com',
    signingSecret: null,
    secrets: null,
    config: {},
    eventTypes: [],
    enabled: true,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
}

function provideDeps(options: {
    readonly listChannels?: (
        input: unknown
    ) => Effect.Effect<unknown, unknown>
    readonly recordDelivery?: (
        input: unknown
    ) => Effect.Effect<unknown, unknown>
    readonly secret?: string | null
}) {
    const listChannels = vi.fn(
        options.listChannels ??
            (() => Effect.fail(new Error('unexpected listChannels')))
    )
    const recordDelivery = vi.fn(
        options.recordDelivery ??
            (() => Effect.fail(new Error('unexpected recordDelivery')))
    )
    const getSecret = vi.fn(() =>
        Effect.succeed(options.secret === undefined ? SECRET : options.secret)
    )
    const systemActorEffectFor = vi.fn(
        (_name: string, _contract: unknown, _token: string) => ({
            listChannels,
            recordDelivery,
        })
    )
    return {
        listChannels,
        recordDelivery,
        getSecret,
        systemActorEffectFor,
        provide: <A, E>(effect: Effect.Effect<A, E>) =>
            effect.pipe(
                Effect.provideService(ServiceClients, {
                    systemActorEffectFor,
                } as unknown as ServiceClients['Service']),
                Effect.provideService(PlatformSecret, {
                    get: getSecret,
                    accepted: () => Effect.succeed([]),
                } as unknown as PlatformSecret['Service'])
            ),
    }
}

const claimOf = (fake: ReturnType<typeof provideDeps>) => {
    const token = fake.systemActorEffectFor.mock.calls[0]?.[2] ?? ''
    return verifySystemActorClaim(token, SECRET, 'identity')
}

describe('NotificationRepository remote adapter', () => {
    it('calls identity with a fresh svc-bff claim and maps channel dates', async () => {
        const fake = provideDeps({
            listChannels: () => Effect.succeed([CHANNEL_ROW]),
        })

        const rows = await Effect.runPromise(
            new NotificationRepository.live()
                .listChannels(null)
                .pipe(fake.provide)
        )

        expect(rows).toEqual([
            {
                ...CHANNEL_ROW,
                createdAt: NOW,
                updatedAt: NOW,
            },
        ])
        expect(rows[0]?.createdAt).toBeInstanceOf(Date)
        expect(rows[0]?.updatedAt).toBeInstanceOf(Date)
        expect(fake.listChannels).toHaveBeenCalledWith({ projectId: null })
        expect(fake.systemActorEffectFor).toHaveBeenCalledWith(
            'identity',
            identityNotificationsInternalContract,
            expect.any(String)
        )
        expect(claimOf(fake)).toMatchObject({
            source: 'svc-bff',
            aud: 'identity',
        })
        expect(fake.getSecret).toHaveBeenCalledTimes(1)
    })

    it('maps a delivery record with omitted optional fields defaulted', async () => {
        const fake = provideDeps({
            recordDelivery: () => Effect.void,
        })

        await Effect.runPromise(
            new NotificationRepository.live()
                .recordDelivery({
                    eventId: 'event-1',
                    channelId: 'channel-1',
                    incidentId: null,
                    status: 'failed',
                })
                .pipe(fake.provide)
        )

        expect(fake.recordDelivery).toHaveBeenCalledWith({
            eventId: 'event-1',
            channelId: 'channel-1',
            incidentId: null,
            ruleId: null,
            status: 'failed',
            statusCode: null,
            error: null,
            attempts: null,
        })
    })

    it('wraps identity failures as StorageFailure', async () => {
        const fake = provideDeps({
            listChannels: () => Effect.fail(new Error('identity down')),
        })

        const exit = await Effect.runPromiseExit(
            new NotificationRepository.live()
                .listChannels(null)
                .pipe(fake.provide)
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
    })

    it('fails as StorageFailure before calling identity when the secret is missing', async () => {
        const fake = provideDeps({ secret: null })

        const exit = await Effect.runPromiseExit(
            new NotificationRepository.live()
                .listChannels(null)
                .pipe(fake.provide)
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
        expect(fake.systemActorEffectFor).not.toHaveBeenCalled()
        expect(fake.listChannels).not.toHaveBeenCalled()
    })
})
