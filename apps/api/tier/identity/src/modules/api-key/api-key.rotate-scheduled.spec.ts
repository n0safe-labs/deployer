import { Effect, Layer } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    Actor,
    Correlation,
    CurrentActor,
    HttpRequest,
    systemRequest,
} from '@n0safe-labs/effect-core'

import { AuthCoreService } from '@deployer/shared/core/modules/auth/services/auth-core.service'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AuditService } from '@identity/modules/audit/audit.service'

import { ApiKeyForbidden, ApiKeyInvalid } from './api-key.errors'
import {
    ApiKeyRepository,
    type ApiKeyRepositoryShape,
} from './api-key.repository'
import { ApiKeyService } from './api-key.service'

const key = (overrides: Record<string, unknown> = {}) => ({
    id: 'k1',
    name: 'ci',
    start: 'dk_old',
    role: 'viewer',
    permissions: ['project:read'],
    scope: { type: 'platform' as const },
    ipAllowlist: [],
    rotatedFromId: null,
    rotatedToId: null,
    rotationEndsAt: null,
    expiresAt: new Date('2027-01-01T00:00:00Z'),
    createdAt: new Date('2026-11-18T00:00:00Z'),
    lastUsedAt: null,
    enabled: true,
    revokedAt: null,
    ...overrides,
})

function harness(options: { readonly current?: Record<string, unknown> } = {}) {
    const repo = {
        findForRotation: vi.fn(() =>
            Effect.succeed({
                row: options.current ?? key(),
                ownerId: 'u1',
            })
        ),
        findPlatformRole: vi.fn(() =>
            Effect.succeed({ rank: 0, permissions: ['project:read'] })
        ),
        updateCredentialsForRotation: vi.fn(() => Effect.succeed('updated')),
        updateCredentials: vi.fn(() => Effect.succeed('updated')),
    }
    const audit = { record: vi.fn(() => Effect.void) }
    const createApiKey = vi.fn(() =>
        Promise.resolve({
            id: 'k2',
            name: 'ci',
            start: 'dk_new',
            key: 'dk_new_secret',
            expiresAt: new Date('2027-02-01T00:00:00Z'),
            createdAt: new Date(),
            enabled: true,
        })
    )
    const auth = { api: { createApiKey } }

    const effect = () =>
        new ApiKeyService.live(repo as unknown as ApiKeyRepositoryShape)
            .rotateScheduled('k1')
            .pipe(
                Effect.provide(
                    Layer.mergeAll(
                        Layer.succeed(
                            ApiKeyRepository,
                            repo as unknown as ApiKeyRepositoryShape
                        ),
                        Layer.succeed(CurrentActor, Actor.user('u1', 'admin')),
                        Layer.succeed(Correlation, { id: 'test' }),
                        Layer.succeed(HttpRequest, systemRequest),
                        Layer.succeed(DatabasePort, {} as never),
                        Layer.succeed(AuditService, audit as never),
                        Layer.succeed(AuthCoreService, auth as never)
                    )
                )
            )

    const run = () => Effect.runPromise(effect())

    return { run, effect, repo, audit, createApiKey }
}

describe('ApiKeyService.rotateScheduled', () => {
    it('rotates without step-up and returns the material once', async () => {
        const { run, repo, audit, createApiKey } = harness()
        const issued = await run()
        expect(issued.key).toBe('dk_new_secret')
        expect(issued.apiKey.id).toBe('k2')
        expect(createApiKey).toHaveBeenCalledTimes(1)
        expect(repo.updateCredentialsForRotation).toHaveBeenCalledWith('k1', {
            rotatedToId: 'k2',
            rotationEndsAt: expect.any(Date),
            expiresAt: expect.any(Date),
        })
        expect(audit.record).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'api-key-rotated',
                actorId: 'system:secret-rotation',
                targetId: 'k1',
            })
        )
    })

    it('preserves the ipAllowlist on the scheduled replacement without changing the old row', async () => {
        const { run, repo, audit, createApiKey } = harness({
            current: key({ ipAllowlist: ['10.0.0.0/8'] }),
        })
        const issued = await run()

        expect(issued.apiKey.ipAllowlist).toEqual(['10.0.0.0/8'])
        expect(issued.rotated.ipAllowlist).toEqual(['10.0.0.0/8'])
        const oldPatch = (
            repo.updateCredentialsForRotation.mock.calls as unknown as [
                string,
                Record<string, unknown>,
            ][]
        )[0]?.[1]
        expect(oldPatch).not.toHaveProperty('ipAllowlist')
        expect(createApiKey).toHaveBeenCalledWith({
            body: expect.objectContaining({
                metadata: { credentialRole: 'viewer' },
            }),
        })
        expect(audit.record).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'api-key-rotated',
                detail: expect.objectContaining({
                    previousIpAllowlist: ['10.0.0.0/8'],
                    ipAllowlist: ['10.0.0.0/8'],
                    ipAllowlistOverridden: false,
                    ipAllowlistChanged: false,
                    trigger: 'scheduled',
                }),
            })
        )
    })

    it('keeps the revoked-key rule', async () => {
        const { effect } = harness({
            current: key({ revokedAt: new Date() }),
        })
        const failure = await Effect.runPromise(Effect.flip(effect()))
        expect(failure).toBeInstanceOf(ApiKeyForbidden)
    })

    it('keeps the expired-key rule', async () => {
        const { effect } = harness({
            current: key({ expiresAt: new Date('2020-01-01T00:00:00Z') }),
        })
        const failure = await Effect.runPromise(Effect.flip(effect()))
        expect(failure).toBeInstanceOf(ApiKeyForbidden)
    })

    it('keeps the role-ceiling rule: a legacy key cannot rotate', async () => {
        const { effect } = harness({
            current: key({ role: 'legacy' }),
        })
        const failure = await Effect.runPromise(Effect.flip(effect()))
        expect(failure).toBeInstanceOf(ApiKeyInvalid)
    })

    it('refuses when the key role no longer exists', async () => {
        const { effect, repo } = harness()
        repo.findPlatformRole.mockReturnValue(Effect.succeed(null) as never)
        const failure = await Effect.runPromise(Effect.flip(effect()))
        expect(failure).toBeInstanceOf(ApiKeyInvalid)
    })
})
