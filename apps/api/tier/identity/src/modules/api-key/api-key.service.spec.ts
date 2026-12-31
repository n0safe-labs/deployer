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

import { AuditService } from '@identity/modules/audit/audit.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import {
    ApiKeyForbidden,
    ApiKeyIpAllowlistInvalid,
    ApiKeyNotFound,
} from './api-key.errors'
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
        ipAllowlist: [],
        rotatedFromId: null,
        rotatedToId: null,
        rotationEndsAt: null,
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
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
            ipAllowlist: [],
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

    it('canonicalizes and persists an ipAllowlist, returning it in the view and audit', async () => {
        const issued = await Effect.runPromise(
            run(Actor.user('a1', 'admin'), (keys) =>
                keys.create({
                    ...body,
                    ipAllowlist: [
                        '10.1.2.3',
                        '10.0.0.0/8',
                        '2001:DB8::/32',
                        '10.1.2.3/32',
                    ],
                })
            )
        )

        const canonical = ['10.1.2.3/32', '10.0.0.0/8', '2001:db8::/32']
        expect(issued.apiKey.ipAllowlist).toEqual(canonical)
        expect(repo.updateCredentials).toHaveBeenCalledWith(
            'k1',
            'a1',
            expect.objectContaining({ ipAllowlist: canonical })
        )
        expect(audit.record).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'api-key-created',
                detail: expect.objectContaining({
                    ipAllowlist: canonical,
                    ipAllowlistCount: 3,
                }),
            })
        )
    })

    it('allows an explicit empty ipAllowlist as no restriction', async () => {
        const issued = await Effect.runPromise(
            run(Actor.user('a1', 'admin'), (keys) =>
                keys.create({ ...body, ipAllowlist: [] })
            )
        )

        expect(issued.apiKey.ipAllowlist).toEqual([])
        expect(repo.updateCredentials).toHaveBeenCalledWith(
            'k1',
            'a1',
            expect.objectContaining({ ipAllowlist: [] })
        )
    })

    it('rejects an invalid ipAllowlist before minting with the public refusal token', async () => {
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'admin'), (keys) =>
                    keys.create({
                        ...body,
                        ipAllowlist: ['10.0.0.1/8'],
                    })
                )
            )
        )

        expect(outcome).toBeInstanceOf(ApiKeyIpAllowlistInvalid)
        expect((outcome as ApiKeyIpAllowlistInvalid).publicMessage()).toContain(
            'invalid_ip_allowlist'
        )
        expect(createApiKey).not.toHaveBeenCalled()
        expect(repo.updateCredentials).not.toHaveBeenCalled()
        expect(audit.record).not.toHaveBeenCalled()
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

    it('caps the overlap at the old key expiry when it expires sooner', async () => {
        const expiresAt = new Date(Date.now() + 60 * 60 * 1000)
        repo.findById.mockReturnValue(Effect.succeed(storedKey({ expiresAt })))
        const result = await Effect.runPromise(
            run(Actor.user('a1', 'admin'), (keys) =>
                keys.rotate('k1', { overlapHours: 12 })
            )
        )
        expect(result.rotated.rotationEndsAt?.getTime()).toBe(
            expiresAt.getTime()
        )
        expect(result.rotated.expiresAt?.getTime()).toBe(expiresAt.getTime())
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

    it('preserves the old key allowlist on the replacement and leaves the old row unchanged', async () => {
        repo.findById.mockReturnValue(
            Effect.succeed(storedKey({ ipAllowlist: ['10.0.0.0/8'] }))
        )
        const result = await Effect.runPromise(
            run(Actor.user('a1', 'admin'), (keys) => keys.rotate('k1'))
        )

        expect(result.apiKey.ipAllowlist).toEqual(['10.0.0.0/8'])
        expect(result.rotated.ipAllowlist).toEqual(['10.0.0.0/8'])
        expect(repo.updateCredentials).toHaveBeenCalledWith(
            'k1',
            'a1',
            expect.objectContaining({
                rotatedToId: 'k2',
                rotationEndsAt: result.rotated.rotationEndsAt,
                expiresAt: result.rotated.rotationEndsAt,
            })
        )
        const calls = repo.updateCredentials.mock.calls as unknown as [
            string,
            string,
            Record<string, unknown>,
        ][]
        const oldPatch = calls.find((call) => call[0] === 'k1')?.[2]
        expect(oldPatch).toBeDefined()
        expect(oldPatch).not.toHaveProperty('ipAllowlist')
        expect(audit.record).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'api-key-rotated',
                detail: expect.objectContaining({
                    previousIpAllowlist: ['10.0.0.0/8'],
                    ipAllowlist: ['10.0.0.0/8'],
                    ipAllowlistOverridden: false,
                    ipAllowlistChanged: false,
                }),
            })
        )
    })

    it('applies an explicit ipAllowlist override to the replacement only', async () => {
        repo.findById.mockReturnValue(
            Effect.succeed(storedKey({ ipAllowlist: ['10.0.0.0/8'] }))
        )
        const result = await Effect.runPromise(
            run(Actor.user('a1', 'admin'), (keys) =>
                keys.rotate('k1', {
                    ipAllowlist: ['192.168.1.4', '10.0.0.0/8'],
                })
            )
        )

        expect(result.apiKey.ipAllowlist).toEqual([
            '192.168.1.4/32',
            '10.0.0.0/8',
        ])
        expect(result.rotated.ipAllowlist).toEqual(['10.0.0.0/8'])
        const calls = repo.updateCredentials.mock.calls as unknown as [
            string,
            string,
            Record<string, unknown>,
        ][]
        const oldPatch = calls.find((call) => call[0] === 'k1')?.[2]
        expect(oldPatch).toBeDefined()
        expect(oldPatch).not.toHaveProperty('ipAllowlist')
        expect(audit.record).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'api-key-rotated',
                detail: expect.objectContaining({
                    previousIpAllowlist: ['10.0.0.0/8'],
                    ipAllowlist: ['192.168.1.4/32', '10.0.0.0/8'],
                    ipAllowlistOverridden: true,
                    ipAllowlistChanged: true,
                }),
            })
        )
    })

    it('rejects an invalid rotate ipAllowlist override before minting', async () => {
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'admin'), (keys) =>
                    keys.rotate('k1', { ipAllowlist: ['not-an-ip'] })
                )
            )
        )

        expect(outcome).toBeInstanceOf(ApiKeyIpAllowlistInvalid)
        expect((outcome as ApiKeyIpAllowlistInvalid).publicMessage()).toContain(
            'invalid_ip_allowlist'
        )
        expect(createApiKey).not.toHaveBeenCalled()
        expect(repo.updateCredentials).not.toHaveBeenCalled()
        expect(audit.record).not.toHaveBeenCalled()
    })

    it('denies cross-account/cross-tenant mutations that the repository reports as missing', async () => {
        repo.updateCredentials.mockReturnValue(Effect.succeed('missing'))

        const renamed = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'admin'), (keys) =>
                    keys.rename('other', 'stolen')
                )
            )
        )
        const revoked = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'admin'), (keys) => keys.revoke('other'))
            )
        )
        const rotated = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'admin'), (keys) => keys.rotate('k1'))
            )
        )

        expect(renamed).toBeInstanceOf(ApiKeyNotFound)
        expect(revoked).toBeInstanceOf(ApiKeyNotFound)
        expect(rotated).toBeInstanceOf(ApiKeyNotFound)
        expect(audit.record).not.toHaveBeenCalled()
    })
})
