import { Effect, Layer } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
    Actor,
    Correlation,
    CurrentActor,
    HttpRequest,
    systemRequest,
    type Ambient,
} from '@n0safe-labs/effect-core'
import { ForbiddenError } from '@n0safe-labs/errors'

import {
    clearRoleSnapshot,
    installRoleSnapshot,
} from '@deployer/shared/core/authz/role-catalog/role-catalog'
import { AuthCoreService } from '@deployer/shared/core/modules/auth/services/auth-core.service'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { AuditService } from '@identity/modules/audit/audit/audit.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import { ApiKeyForbidden, ApiKeyNotFound } from './api-key.errors'
import {
    ApiKeyRepository,
    type ApiKeyRepositoryShape,
} from './api-key.repository'
import { ApiKeyService } from './api-key.service'

const body = { name: 'ci', role: 'viewer', expiresInDays: 30 }

function storedKey(overrides: Record<string, unknown> = {}) {
    return {
        id: 'k1',
        name: 'ci',
        start: 'dk_abc',
        role: 'viewer',
        permissions: ['project:read'],
        scope: { type: 'platform' as const },
        rotatedFromId: null,
        rotatedToId: null,
        rotationEndsAt: null,
        expiresAt: new Date('2027-01-01T00:00:00Z'),
        createdAt: new Date('2026-11-18T00:00:00Z'),
        lastUsedAt: null,
        enabled: true,
        revokedAt: null,
        ...overrides,
    }
}

describe('ApiKeyService.create', () => {
    const repo = {
        list: vi.fn(),
        findById: vi.fn(),
        updateCredentials: vi.fn(() => Effect.succeed('updated')),
        findPlatformRole: vi.fn(),
    }
    const audit = { record: vi.fn(() => Effect.void) }
    const createApiKey = vi.fn()
    const auth = { api: { createApiKey } }

    beforeEach(() => {
        vi.clearAllMocks()
        installRoleSnapshot(1, [
            { name: 'admin', permissions: ['project:read', 'user:create'] },
            { name: 'viewer', permissions: ['project:read'] },
        ])
        repo.findPlatformRole.mockImplementation(() =>
            Effect.succeed({ rank: 0, permissions: ['project:read'] })
        )
        createApiKey.mockResolvedValue({
            id: 'k1',
            name: 'ci',
            start: 'dk_abc',
            expiresAt: new Date('2026-12-18T00:00:00Z'),
            createdAt: new Date('2026-11-18T00:00:00Z'),
            enabled: true,
            key: 'dk_secret',
        })
    })

    const run = <A, E>(
        actor: Actor,
        use: (
            keys: ApiKeyService['Service']
        ) => Effect.Effect<
            A,
            E,
            | Ambient
            | DatabasePort
            | ApiKeyRepository
            | AuditService
            | AuthCoreService
            | StepUpService
        >,
        stepUp: 'ok' | 'missing' = 'ok'
    ): Effect.Effect<A, E> =>
        Effect.gen(function* () {
            const keys = yield* ApiKeyService
            return yield* use(keys)
        }).pipe(
            Effect.provide(
                Layer.mergeAll(
                    Layer.succeed(
                        ApiKeyService,
                        new ApiKeyService.live(
                            repo as unknown as ApiKeyRepositoryShape
                        )
                    ),
                    Layer.succeed(
                        ApiKeyRepository,
                        repo as unknown as ApiKeyRepositoryShape
                    ),
                    Layer.succeed(CurrentActor, actor),
                    Layer.succeed(Correlation, { id: 'test' }),
                    Layer.succeed(HttpRequest, systemRequest),
                    Layer.succeed(DatabasePort, {} as never),
                    Layer.succeed(AuditService, audit as never),
                    Layer.succeed(AuthCoreService, auth as never),
                    Layer.succeed(StepUpService, {
                        assertCritical: () =>
                            stepUp === 'ok'
                                ? Effect.void
                                : Effect.fail(
                                      new ForbiddenError('step-up required')
                                  ),
                        status: () => Effect.die(new Error('unused')),
                    } as unknown as StepUpService['Service'])
                )
            )
        )

    afterEach(() => {
        clearRoleSnapshot()
    })

    it('mints server-side with the ceiling, the chosen lifetime, and the owner', async () => {
        const issued = await Effect.runPromise(
            run(Actor.user('a1', 'admin'), (keys) => keys.create(body))
        )

        expect(createApiKey).toHaveBeenCalledWith({
            body: {
                name: 'ci',
                userId: 'a1',
                expiresIn: 30 * 24 * 60 * 60,
                permissions: { project: ['read'] },
                metadata: { credentialRole: 'viewer' },
            },
        })
        // The raw key is returned exactly once, and the row carries the ceiling instead of a token.
        expect(issued.key).toBe('dk_secret')
        expect(issued.apiKey).toMatchObject({
            id: 'k1',
            role: 'viewer',
            permissions: ['project:read'],
        })
        expect(JSON.stringify(issued.apiKey)).not.toContain('dk_secret')
        expect(audit.record).toHaveBeenCalledWith(
            expect.objectContaining({ action: 'api-key-created' })
        )
    })

    it('refuses to mint a key without a fresh passkey proof', async () => {
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(
                    Actor.user('a1', 'admin'),
                    (keys) => keys.create(body),
                    'missing'
                )
            )
        )

        expect(outcome).toBeInstanceOf(ApiKeyForbidden)
        expect(outcome).toMatchObject({
            reason: 'step-up required: verify with a passkey and retry',
        })
        expect(createApiKey).not.toHaveBeenCalled()
        expect(audit.record).not.toHaveBeenCalled()
    })

    it('refuses a ceiling at or above the caller’s own role', async () => {
        repo.findPlatformRole.mockImplementationOnce(() =>
            Effect.succeed({ rank: 2, permissions: [] })
        )
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'admin'), (keys) =>
                    keys.create({ ...body, role: 'admin' })
                )
            )
        )
        expect(outcome).toBeInstanceOf(ApiKeyForbidden)
        expect(createApiKey).not.toHaveBeenCalled()
    })

    it('refuses a ceiling holding a permission the caller lacks', async () => {
        repo.findPlatformRole.mockImplementationOnce(() =>
            Effect.succeed({
                rank: 0,
                permissions: ['platform.secret:rotate'],
            })
        )
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'admin'), (keys) =>
                    keys.create({ ...body, role: 'owner' })
                )
            )
        )
        expect(outcome).toBeInstanceOf(ApiKeyForbidden)
        expect(createApiKey).not.toHaveBeenCalled()
    })

    it('labels a project/environment scope on the row and in the metadata', async () => {
        const issued = await Effect.runPromise(
            run(Actor.user('a1', 'admin'), (keys) =>
                keys.create({
                    ...body,
                    scope: {
                        type: 'environment',
                        projectId: 'p1',
                        environmentId: 'e1',
                    },
                })
            )
        )

        expect(createApiKey).toHaveBeenCalledWith({
            body: expect.objectContaining({
                metadata: {
                    credentialRole: 'viewer',
                    credentialScope: {
                        type: 'environment',
                        projectId: 'p1',
                        environmentId: 'e1',
                    },
                },
            }),
        })
        expect(repo.updateCredentials).toHaveBeenCalledWith('k1', 'a1', {
            scopeType: 'environment',
            scopeId: 'e1',
            scopeProjectId: 'p1',
        })
        expect(issued.apiKey.scope).toEqual({
            type: 'environment',
            projectId: 'p1',
            environmentId: 'e1',
        })
        expect(audit.record).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'api-key-created',
                detail: expect.objectContaining({ scope: 'environment' }),
            })
        )
    })
})

describe('ApiKeyService rotation and lifecycle', () => {
    const repo = {
        list: vi.fn(),
        findById: vi.fn(),
        updateCredentials: vi.fn(() => Effect.succeed('updated')),
        findPlatformRole: vi.fn(),
    }
    const audit = { record: vi.fn(() => Effect.void) }
    const createApiKey = vi.fn()
    const auth = { api: { createApiKey } }

    const run = <A, E>(
        actor: Actor,
        use: (
            keys: ApiKeyService['Service']
        ) => Effect.Effect<
            A,
            E,
            | Ambient
            | DatabasePort
            | ApiKeyRepository
            | AuditService
            | AuthCoreService
            | StepUpService
        >,
        stepUp: 'ok' | 'missing' = 'ok'
    ): Effect.Effect<A, E> =>
        Effect.gen(function* () {
            const keys = yield* ApiKeyService
            return yield* use(keys)
        }).pipe(
            Effect.provide(
                Layer.mergeAll(
                    Layer.succeed(
                        ApiKeyService,
                        new ApiKeyService.live(
                            repo as unknown as ApiKeyRepositoryShape
                        )
                    ),
                    Layer.succeed(
                        ApiKeyRepository,
                        repo as unknown as ApiKeyRepositoryShape
                    ),
                    Layer.succeed(CurrentActor, actor),
                    Layer.succeed(Correlation, { id: 'test' }),
                    Layer.succeed(HttpRequest, systemRequest),
                    Layer.succeed(DatabasePort, {} as never),
                    Layer.succeed(AuditService, audit as never),
                    Layer.succeed(AuthCoreService, auth as never),
                    Layer.succeed(StepUpService, {
                        assertCritical: () =>
                            stepUp === 'ok'
                                ? Effect.void
                                : Effect.fail(
                                      new ForbiddenError('step-up required')
                                  ),
                        status: () => Effect.die(new Error('unused')),
                    } as unknown as StepUpService['Service'])
                )
            )
        )

    beforeEach(() => {
        vi.clearAllMocks()
        installRoleSnapshot(1, [
            { name: 'admin', permissions: ['project:read', 'user:create'] },
            { name: 'viewer', permissions: ['project:read'] },
        ])
        repo.findPlatformRole.mockImplementation(() =>
            Effect.succeed({ rank: 0, permissions: ['project:read'] })
        )
        repo.findById.mockReturnValue(Effect.succeed(storedKey()))
        createApiKey.mockResolvedValue({
            id: 'k2',
            name: 'ci',
            start: 'dk_new',
            expiresAt: new Date('2027-03-01T00:00:00Z'),
            createdAt: new Date('2026-12-01T00:00:00Z'),
            enabled: true,
            key: 'dk_new_secret',
        })
    })

    afterEach(() => {
        clearRoleSnapshot()
    })

    it('rotates into a dual-key overlap and caps the old key expiry', async () => {
        const before = Date.now()
        const result = await Effect.runPromise(
            run(Actor.user('a1', 'admin'), (keys) =>
                keys.rotate('k1', { overlapHours: 12 })
            )
        )
        const after = Date.now()

        expect(result.key).toBe('dk_new_secret')
        expect(result.apiKey).toMatchObject({
            id: 'k2',
            role: 'viewer',
            rotatedFromId: 'k1',
        })
        const overlap = result.rotated.rotationEndsAt?.getTime() ?? 0
        expect(overlap).toBeGreaterThanOrEqual(before + 12 * 60 * 60 * 1000)
        expect(overlap).toBeLessThanOrEqual(after + 12 * 60 * 60 * 1000 + 5)
        expect(result.rotated.expiresAt?.getTime()).toBe(overlap)
        expect(result.rotated.rotatedToId).toBe('k2')
        expect(repo.updateCredentials).toHaveBeenCalledWith(
            'k1',
            'a1',
            expect.objectContaining({
                rotatedToId: 'k2',
                rotationEndsAt: result.rotated.rotationEndsAt,
                expiresAt: result.rotated.rotationEndsAt,
            })
        )
        expect(createApiKey).toHaveBeenCalledWith({
            body: expect.objectContaining({
                metadata: { credentialRole: 'viewer' },
            }),
        })
        expect(audit.record).toHaveBeenCalledWith(
            expect.objectContaining({ action: 'api-key-rotated' })
        )
    })

    it('keeps the project/environment scope on the replacement', async () => {
        repo.findById.mockReturnValue(
            Effect.succeed(
                storedKey({
                    scope: {
                        type: 'environment',
                        projectId: 'p1',
                        environmentId: 'e1',
                    },
                })
            )
        )
        const result = await Effect.runPromise(
            run(Actor.user('a1', 'admin'), (keys) => keys.rotate('k1'))
        )
        expect(result.apiKey.scope).toEqual({
            type: 'environment',
            projectId: 'p1',
            environmentId: 'e1',
        })
        expect(createApiKey).toHaveBeenCalledWith({
            body: expect.objectContaining({
                metadata: {
                    credentialRole: 'viewer',
                    credentialScope: {
                        type: 'environment',
                        projectId: 'p1',
                        environmentId: 'e1',
                    },
                },
            }),
        })
    })

    it('refuses to rotate a key whose ceiling now outranks the caller', async () => {
        repo.findById.mockReturnValue(
            Effect.succeed(storedKey({ role: 'owner' }))
        )
        repo.findPlatformRole.mockImplementation(() =>
            Effect.succeed({ rank: 9, permissions: [] })
        )
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'admin'), (keys) => keys.rotate('k1'))
            )
        )
        expect(outcome).toBeInstanceOf(ApiKeyForbidden)
        expect(createApiKey).not.toHaveBeenCalled()
    })

    it('refuses to rotate a key that already has a successor', async () => {
        repo.findById.mockReturnValue(
            Effect.succeed(
                storedKey({
                    rotatedToId: 'k2',
                    rotationEndsAt: new Date(Date.now() + 60 * 60 * 1000),
                })
            )
        )
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'admin'), (keys) => keys.rotate('k1'))
            )
        )
        expect(outcome).toBeInstanceOf(ApiKeyForbidden)
        expect(outcome).toMatchObject({
            reason: 'this key was already rotated; rotate its successor instead',
        })
        expect(createApiKey).not.toHaveBeenCalled()
    })

    it('refuses to rotate after the overlap window has closed', async () => {
        repo.findById.mockReturnValue(
            Effect.succeed(
                storedKey({
                    rotationEndsAt: new Date(Date.now() - 60_000),
                    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                })
            )
        )
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'admin'), (keys) => keys.rotate('k1'))
            )
        )
        expect(outcome).toBeInstanceOf(ApiKeyForbidden)
        expect(outcome).toMatchObject({
            reason: 'the rotation window for this key has ended',
        })
        expect(createApiKey).not.toHaveBeenCalled()
    })

    it('renames a key without touching its secret or ceiling', async () => {
        const renamed = await Effect.runPromise(
            run(Actor.user('a1', 'admin'), (keys) =>
                keys.rename('k1', '  deploy-bot  ')
            )
        )
        expect(renamed.name).toBe('deploy-bot')
        expect(repo.updateCredentials).toHaveBeenCalledWith('k1', 'a1', {
            name: 'deploy-bot',
        })
        expect(createApiKey).not.toHaveBeenCalled()
    })

    it('soft-revokes: disabled, revoked timestamp and expiry in the past', async () => {
        await Effect.runPromise(
            run(Actor.user('a1', 'admin'), (keys) => keys.revoke('k1'))
        )
        const patch = (
            repo.updateCredentials.mock.calls as unknown as [
                string,
                string,
                { enabled: boolean; revokedAt: Date; expiresAt: Date },
            ][]
        )[0]?.[2]
        expect(patch?.enabled).toBe(false)
        expect(patch?.revokedAt).toBeInstanceOf(Date)
        expect(patch?.expiresAt.getTime()).toBeLessThanOrEqual(Date.now())
        expect(audit.record).toHaveBeenCalledWith(
            expect.objectContaining({ action: 'api-key-revoked' })
        )
    })

    it('refuses to rotate without a fresh passkey proof', async () => {
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(
                    Actor.user('a1', 'admin'),
                    (keys) => keys.rotate('k1'),
                    'missing'
                )
            )
        )

        expect(outcome).toBeInstanceOf(ApiKeyForbidden)
        expect(outcome).toMatchObject({
            reason: 'step-up required: verify with a passkey and retry',
        })
        expect(createApiKey).not.toHaveBeenCalled()
        expect(repo.updateCredentials).not.toHaveBeenCalled()
    })

    it('refuses to revoke without a fresh passkey proof', async () => {
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(
                    Actor.user('a1', 'admin'),
                    (keys) => keys.revoke('k1'),
                    'missing'
                )
            )
        )

        expect(outcome).toBeInstanceOf(ApiKeyForbidden)
        expect(repo.updateCredentials).not.toHaveBeenCalled()
        expect(audit.record).not.toHaveBeenCalled()
    })

    it('rotates after a fresh passkey proof', async () => {
        const result = await Effect.runPromise(
            run(Actor.user('a1', 'admin'), (keys) => keys.rotate('k1'), 'ok')
        )

        expect(result.key).toBe('dk_new_secret')
        expect(createApiKey).toHaveBeenCalled()
    })

    it('renames without a passkey proof: a label is not a credential mutation', async () => {
        const renamed = await Effect.runPromise(
            run(
                Actor.user('a1', 'admin'),
                (keys) => keys.rename('k1', 'deploy-bot'),
                'missing'
            )
        )

        expect(renamed.name).toBe('deploy-bot')
        expect(repo.updateCredentials).toHaveBeenCalledWith('k1', 'a1', {
            name: 'deploy-bot',
        })
    })

    it('answers not found for another account’s key id', async () => {
        repo.findById.mockReturnValue(Effect.succeed(null))
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'admin'), (keys) => keys.rotate('other'))
            )
        )
        expect(outcome).toBeInstanceOf(ApiKeyNotFound)
    })
})
