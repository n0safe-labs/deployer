import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { SecretsProvidersClientsPort } from '../secrets-providers.clients.port'

import { SecretsProvidersService } from './secrets-providers.service'

const VIEW = {
    type: 'vault' as const,
    configured: false,
    enabled: false,
    name: '',
    address: '',
    namespace: null,
    mount: 'secret',
    authMethod: 'token' as const,
    roleId: null,
    hasToken: false,
    hasRoleSecretId: false,
    hasCaCertificate: false,
    insecure: false,
    configError: null,
    updatedAt: null,
    updatedBy: null,
}

const HEALTH = {
    provider: 'vault' as const,
    configured: true,
    enabled: true,
    ok: true,
    message: 'Connected to HashiCorp Vault 1.18.2',
    version: '1.18.2',
    latencyMs: 12,
    checkedAt: '2026-12-08T10:00:00.000Z',
}

function makeService(runtime: Record<string, unknown>) {
    const effectFor = vi.fn(() => runtime)
    const service = provideTo(new SecretsProvidersService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(SecretsProvidersClientsPort, {
                effectFor,
            } as never)
        )
    )
    return { service, effectFor, runtime }
}

describe('the secrets-provider forwarding surface', () => {
    it('forwards list, get and status with the provider in params', async () => {
        const runtime = {
            list: vi.fn(() => Effect.succeed({ providers: [VIEW] })),
            get: vi.fn(() => Effect.succeed(VIEW)),
            status: vi.fn(() => Effect.succeed(HEALTH)),
        }
        const { service, effectFor } = makeService(runtime)

        await expect(Effect.runPromise(service.list())).resolves.toEqual({
            providers: [VIEW],
        })
        await expect(Effect.runPromise(service.get('vault'))).resolves.toBe(
            VIEW
        )
        await expect(Effect.runPromise(service.status('vault'))).resolves.toBe(
            HEALTH
        )

        expect(effectFor).toHaveBeenCalledWith('runtime', expect.anything())
        expect(runtime.list).toHaveBeenCalledWith({})
        expect(runtime.get).toHaveBeenCalledWith({
            params: { provider: 'vault' },
        })
        expect(runtime.status).toHaveBeenCalledWith({
            params: { provider: 'vault' },
        })
    })

    it('forwards the exact write body and path for save, rotate and delete', async () => {
        const runtime = {
            upsert: vi.fn(() => Effect.succeed(VIEW)),
            rotate: vi.fn(() => Effect.succeed(VIEW)),
            delete: vi.fn(() =>
                Effect.succeed({ provider: 'vault', deleted: true })
            ),
        }
        const { service } = makeService(runtime)
        const body = {
            type: 'vault' as const,
            enabled: true,
            name: 'vault',
            address: 'https://vault.test',
            mount: 'secret',
            authMethod: 'token' as const,
            token: 'new-token',
        }

        await expect(
            Effect.runPromise(service.upsert('vault', body))
        ).resolves.toBe(VIEW)
        await expect(
            Effect.runPromise(
                service.rotate('vault', { type: 'vault', token: 'rotated' })
            )
        ).resolves.toBe(VIEW)
        await expect(
            Effect.runPromise(service.remove('vault'))
        ).resolves.toEqual({ provider: 'vault', deleted: true })

        expect(runtime.upsert).toHaveBeenCalledWith({
            params: { provider: 'vault' },
            body,
        })
        expect(runtime.rotate).toHaveBeenCalledWith({
            params: { provider: 'vault' },
            body: { type: 'vault', token: 'rotated' },
        })
        expect(runtime.delete).toHaveBeenCalledWith({
            params: { provider: 'vault' },
        })
    })

    it('forwards test and key previews without inventing a value', async () => {
        const runtime = {
            test: vi.fn(() => Effect.succeed(HEALTH)),
            keys: vi.fn(() =>
                Effect.succeed({
                    provider: 'infisical',
                    path: '/prod',
                    keys: ['A', 'B'],
                    fetchedAt: '2026-12-08T10:00:00.000Z',
                })
            ),
        }
        const { service } = makeService(runtime)

        await expect(Effect.runPromise(service.test('vault'))).resolves.toBe(
            HEALTH
        )
        await expect(
            Effect.runPromise(service.keys('infisical', { path: '/prod' }))
        ).resolves.toMatchObject({ keys: ['A', 'B'] })

        expect(runtime.test).toHaveBeenCalledWith({
            params: { provider: 'vault' },
        })
        expect(runtime.keys).toHaveBeenCalledWith({
            params: { provider: 'infisical' },
            body: { path: '/prod' },
        })
    })
})

describe('platform named-secret forwarding surface', () => {
    const SECRET = {
        id: '11111111-1111-4111-8111-111111111111',
        organizationId: 'org-default',
        projectId: null,
        environmentId: null,
        key: 'DATABASE_PASSWORD',
        kind: 'secret' as const,
        description: null,
        currentVersion: 1,
        metadata: {},
        createdBy: 'user-1',
        updatedBy: 'user-1',
        createdAt: '2026-12-09T12:00:00.000Z',
        updatedAt: '2026-12-09T12:00:00.000Z',
        rowVersion: 1,
    }

    it('forwards list/create/get/update/rotate/history/delete to the runtime contract', async () => {
        const runtime = {
            list: vi.fn(() => Effect.succeed({ secrets: [SECRET], total: 1 })),
            create: vi.fn(() => Effect.succeed(SECRET)),
            get: vi.fn(() => Effect.succeed(SECRET)),
            update: vi.fn(() => Effect.succeed(SECRET)),
            rotate: vi.fn(() => Effect.succeed(SECRET)),
            history: vi.fn(() =>
                Effect.succeed({ secretId: SECRET.id, versions: [] })
            ),
            delete: vi.fn(() => Effect.succeed({ deleted: true })),
        }
        const effectFor = vi.fn(() => runtime)
        const service = provideTo(
            new SecretsProvidersService.live(),
            (effect) =>
                effect.pipe(
                    Effect.provideService(SecretsProvidersClientsPort, {
                        effectFor,
                    } as never)
                )
        )

        await expect(
            Effect.runPromise(
                service.listPlatformSecrets({ limit: 50, offset: 0 })
            )
        ).resolves.toEqual({ secrets: [SECRET], total: 1 })
        await expect(
            Effect.runPromise(
                service.createPlatformSecret({
                    key: 'DATABASE_PASSWORD',
                    kind: 'secret',
                    value: 'v',
                })
            )
        ).resolves.toEqual(SECRET)
        await expect(
            Effect.runPromise(service.getPlatformSecret(SECRET.id))
        ).resolves.toEqual(SECRET)
        await expect(
            Effect.runPromise(
                service.updatePlatformSecret(SECRET.id, { value: 'next' })
            )
        ).resolves.toEqual(SECRET)
        await expect(
            Effect.runPromise(
                service.rotatePlatformSecret(SECRET.id, { value: 'rotated' })
            )
        ).resolves.toEqual(SECRET)
        await expect(
            Effect.runPromise(service.historyPlatformSecret(SECRET.id))
        ).resolves.toEqual({ secretId: SECRET.id, versions: [] })
        await expect(
            Effect.runPromise(service.removePlatformSecret(SECRET.id))
        ).resolves.toEqual({ deleted: true })

        expect(runtime.get).toHaveBeenCalledWith({
            params: { secretId: SECRET.id },
        })
        expect(runtime.rotate).toHaveBeenCalledWith({
            params: { secretId: SECRET.id },
            body: { value: 'rotated' },
        })
        expect(runtime.delete).toHaveBeenCalledWith({
            params: { secretId: SECRET.id },
        })
    })

    it('refuses reveal without critical step-up and forwards when stepped up', async () => {
        const runtime = {
            reveal: vi.fn(() =>
                Effect.succeed({
                    id: SECRET.id,
                    key: SECRET.key,
                    kind: 'secret' as const,
                    version: 1,
                    value: 'revealed-value',
                    revealedAt: '2026-12-09T12:00:00.000Z',
                })
            ),
        }
        const make = (critical: boolean) => {
            const identity = {
                status: vi.fn(() => Effect.succeed({ critical })),
            }
            const effectFor = vi.fn((service: string) =>
                service === 'identity' ? identity : runtime
            )
            const service = provideTo(
                new SecretsProvidersService.live(),
                (effect) =>
                    effect.pipe(
                        Effect.provideService(SecretsProvidersClientsPort, {
                            effectFor,
                        } as never)
                    )
            )
            return { service, identity }
        }
        const refused = make(false)
        await expect(
            Effect.runPromise(refused.service.revealPlatformSecret(SECRET.id))
        ).rejects.toMatchObject({ _tag: 'SecretRotationStepUpRequired' })
        expect(runtime.reveal).not.toHaveBeenCalled()

        const allowed = make(true)
        await expect(
            Effect.runPromise(allowed.service.revealPlatformSecret(SECRET.id))
        ).resolves.toMatchObject({ value: 'revealed-value' })
        expect(allowed.identity.status).toHaveBeenCalledWith({})
        expect(runtime.reveal).toHaveBeenCalledWith({
            params: { secretId: SECRET.id },
        })
    })
})
