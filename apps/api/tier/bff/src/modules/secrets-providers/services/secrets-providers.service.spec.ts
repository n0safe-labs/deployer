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
    const bindEffect = vi.fn(() => runtime)
    const service = provideTo(new SecretsProvidersService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(SecretsProvidersClientsPort, {
                bindEffect,
            } as never)
        )
    )
    return { service, bindEffect, runtime }
}

describe('the secrets-provider forwarding surface', () => {
    it('forwards list, get and status with the provider in params', async () => {
        const runtime = {
            list: vi.fn(() => Effect.succeed({ providers: [VIEW] })),
            get: vi.fn(() => Effect.succeed(VIEW)),
            status: vi.fn(() => Effect.succeed(HEALTH)),
        }
        const { service, bindEffect } = makeService(runtime)

        await expect(Effect.runPromise(service.list())).resolves.toEqual({
            providers: [VIEW],
        })
        await expect(Effect.runPromise(service.get('vault'))).resolves.toBe(
            VIEW
        )
        await expect(Effect.runPromise(service.status('vault'))).resolves.toBe(
            HEALTH
        )

        expect(bindEffect).toHaveBeenCalledWith('runtime', expect.anything())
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
