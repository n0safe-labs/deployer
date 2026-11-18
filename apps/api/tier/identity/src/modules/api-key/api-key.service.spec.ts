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

import {
    clearRoleSnapshot,
    installRoleSnapshot,
} from '@deployer/shared/core/authz/role-catalog'
import { AuthCoreService } from '@deployer/shared/core/modules/auth/services/auth-core.service'

import { DatabasePort } from '@identity/core/database/database.port'
import { AuditService } from '@identity/modules/audit/audit.service'

import { ApiKeyForbidden } from './api-key.errors'
import {
    ApiKeyRepository,
    type ApiKeyRepositoryShape,
} from './api-key.repository'
import { ApiKeyService } from './api-key.service'

const body = { name: 'ci', role: 'viewer', expiresInDays: 30 }

describe('ApiKeyService.create', () => {
    const repo = {
        list: vi.fn(),
        remove: vi.fn(),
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
        >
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
                    Layer.succeed(AuthCoreService, auth as never)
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
})
