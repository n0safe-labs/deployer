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

import { apiKeyCredential, permissionsOfStatement } from '@deployer/auth/authz'
import {
    apiTokenVerifier,
    authenticate,
    Unauthenticated,
    type ApiTokenRecord,
} from '@deployer/auth/server/credentials'
import {
    clearRoleSnapshot,
    installRoleSnapshot,
} from '@deployer/shared/core/authz/role-catalog'
import { AuthCoreService } from '@deployer/shared/core/modules/auth/services/auth-core.service'

import { DatabasePort } from '@identity/core/database/database.port'
import { AuditService } from '@identity/modules/audit/audit.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import {
    ApiKeyRepository,
    type ApiKeyRepositoryShape,
} from './api-key.repository'
import { ApiKeyService } from './api-key.service'

/**
 * The mint → authenticate chain, at the identity seam.
 *
 * Production authentication today is Better Auth's api-key plugin
 * (`useApiKey` in `@deployer/auth/server`, `enableSessionForAPIKeys`): the
 * BFF session resolver turns a presented `dk_…` key into a capped session
 * using the row this service annotates. `apiTokenVerifier` is the other
 * verifier `packages/auth` ships for the same rows and has no production
 * caller yet; this spec proves it against a resolver built the same way the
 * session resolver's credential reader builds its ceiling
 * (`apiKeyCredential` over the stored metadata + statement), so the day a
 * host wires the verifier, a minted key is known to authenticate through it.
 */

type FakeKeyRow = {
    readonly id: string
    readonly rawKey: string
    readonly userId: string
    name: string
    enabled: boolean
    revokedAt: Date | null
    expiresAt: Date | null
    readonly metadata: Record<string, unknown>
    readonly statement: Record<string, string[]>
}

const OWNER_PERMISSIONS = ['project:read', 'user:create'] as const

const store = new Map<string, FakeKeyRow>()
let counter = 0

const createApiKey = vi.fn(
    async (input: {
        body: {
            name: string
            userId: string
            expiresIn: number
            permissions: Record<string, string[]>
            metadata: Record<string, unknown>
        }
    }) => {
        counter += 1
        const id = `k${String(counter)}`
        const rawKey = `dk_chain_secret_${String(counter)}`
        const expiresAt = new Date(Date.now() + input.body.expiresIn * 1000)
        store.set(id, {
            id,
            rawKey,
            userId: input.body.userId,
            name: input.body.name,
            enabled: true,
            revokedAt: null,
            expiresAt,
            metadata: input.body.metadata,
            statement: input.body.permissions,
        })
        return {
            id,
            name: input.body.name,
            start: rawKey.slice(0, 10),
            expiresAt,
            createdAt: new Date(),
            enabled: true,
            key: rawKey,
        }
    }
)

const repo = {
    list: vi.fn(),
    findById: vi.fn(),
    findPlatformRole: vi.fn((name: string) =>
        Effect.succeed(
            name === 'viewer'
                ? { rank: 0, permissions: ['project:read'] }
                : null
        )
    ),
    updateCredentials: vi.fn(
        (
            id: string,
            ownerId: string,
            patch: {
                name?: string
                enabled?: boolean
                revokedAt?: Date | null
                expiresAt?: Date | null
            }
        ) => {
            const row = store.get(id)
            if (row === undefined || row.userId !== ownerId) {
                return Effect.succeed('missing' as const)
            }
            if (patch.name !== undefined) row.name = patch.name
            const mutable = row as {
                -readonly [K in keyof FakeKeyRow]: FakeKeyRow[K]
            }
            if (patch.enabled !== undefined) mutable.enabled = patch.enabled
            if (patch.revokedAt !== undefined)
                mutable.revokedAt = patch.revokedAt
            if (patch.expiresAt !== undefined)
                mutable.expiresAt = patch.expiresAt
            return Effect.succeed('updated' as const)
        }
    ),
}

const audit = { record: vi.fn(() => Effect.void) }

const run = <A, E>(
    use: (
        keys: ApiKeyService['Service']
    ) => Effect.Effect<
        A,
        E,
        | Ambient
        | ApiKeyRepository
        | AuditService
        | AuthCoreService
        | StepUpService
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
                Layer.succeed(CurrentActor, Actor.user('a1', 'admin')),
                Layer.succeed(Correlation, { id: 'test' }),
                Layer.succeed(HttpRequest, systemRequest),
                Layer.succeed(DatabasePort, {} as never),
                Layer.succeed(AuditService, audit as never),
                Layer.succeed(AuthCoreService, {
                    api: { createApiKey },
                } as never),
                Layer.succeed(StepUpService, {
                    assertCritical: () => Effect.void,
                    status: () => Effect.die(new Error('unused')),
                } as unknown as StepUpService['Service'])
            )
        )
    )

/**
 * The host-side bridge a token-verifier deployment would supply: find the
 * row by the presented secret (Better Auth compares hashes; this fake holds
 * the issued value), refuse disabled/revoked rows, and shape the record the
 * verifier needs from the row's recorded ceiling.
 */
const resolve = (token: string): Promise<ApiTokenRecord | null> => {
    const row = [...store.values()].find(
        (candidate) => candidate.rawKey === token
    )
    if (row === undefined || !row.enabled || row.revokedAt !== null) {
        return Promise.resolve(null)
    }
    const permissions = permissionsOfStatement(row.statement)
    return Promise.resolve({
        tokenId: row.id,
        owner: {
            id: row.userId,
            role: 'admin',
            permissions: [
                ...OWNER_PERMISSIONS,
            ] as unknown as ApiTokenRecord['owner']['permissions'],
        },
        constraints: {
            kind: 'pat',
            permissions:
                permissions as unknown as ApiTokenRecord['constraints']['permissions'],
            ...(row.expiresAt === null ? {} : { expiresAt: row.expiresAt }),
        },
        credential: apiKeyCredential({
            metadata: row.metadata,
            permissions,
        }),
    })
}

const verifier = () => apiTokenVerifier({ resolve })
const mint = () =>
    Effect.runPromise(
        run((keys) =>
            keys.create({
                name: 'ci',
                role: 'viewer',
                expiresInDays: 30,
                scope: {
                    type: 'environment',
                    projectId: 'p1',
                    environmentId: 'e1',
                },
            })
        )
    )

describe('a minted key authenticates', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        store.clear()
        counter = 0
        installRoleSnapshot(1, [
            { name: 'admin', permissions: ['project:read', 'user:create'] },
            { name: 'viewer', permissions: ['project:read'] },
        ])
    })

    afterEach(() => {
        clearRoleSnapshot()
    })

    it('authenticates through both header spellings, capped to the key ceiling, without leaking the secret', async () => {
        const issued = await mint()
        expect(issued.key.startsWith('dk_')).toBe(true)
        expect(JSON.stringify(issued.apiKey)).not.toContain(issued.key)

        for (const headers of [
            new Headers({ 'x-api-key': issued.key }),
            new Headers({ authorization: `Bearer ${issued.key}` }),
        ]) {
            const actor = await verifier().verify({ headers })
            expect(actor).not.toBeNull()
            expect(actor).toMatchObject({
                id: 'a1',
                principal: 'user',
                credential: 'api_token',
                credentialId: issued.apiKey.id,
                assurance: { aal: 0 },
                credentialCeiling: {
                    role: 'viewer',
                    scope: {
                        type: 'environment',
                        projectId: 'p1',
                        environmentId: 'e1',
                    },
                    permissions: ['project:read'],
                },
            })
            expect(actor?.ceiling).toMatchObject({
                kind: 'scoped',
                permissions: ['project:read'],
            })
            expect(JSON.stringify(actor)).not.toContain(issued.key)
            expect(JSON.stringify(actor)).not.toContain('dk_')
        }
    })

    it('refuses a wrong key through the verifier and through authenticate()', async () => {
        const issued = await mint()

        await expect(
            verifier().verify({
                headers: new Headers({ 'x-api-key': 'dk_wrong_value' }),
            })
        ).resolves.toBeNull()
        await expect(
            verifier().verify({
                headers: new Headers({
                    authorization: 'Bearer dk_wrong_value',
                }),
            })
        ).resolves.toBeNull()
        await expect(
            authenticate(
                { headers: new Headers({ 'x-api-key': 'dk_wrong_value' }) },
                [verifier()]
            )
        ).rejects.toBeInstanceOf(Unauthenticated)
        // The real key still works after the refusals above.
        expect(
            await verifier().verify({
                headers: new Headers({ 'x-api-key': issued.key }),
            })
        ).not.toBeNull()
    })

    it('stops authenticating after the service revokes it', async () => {
        const issued = await mint()

        await Effect.runPromise(run((keys) => keys.revoke(issued.apiKey.id)))

        for (const headers of [
            new Headers({ 'x-api-key': issued.key }),
            new Headers({ authorization: `Bearer ${issued.key}` }),
        ]) {
            await expect(verifier().verify({ headers })).resolves.toBeNull()
        }
    })

    it('stops authenticating once its expiry has passed', async () => {
        const issued = await mint()
        const expiresAt = issued.apiKey.expiresAt
        expect(expiresAt).not.toBeNull()

        const actor = await verifier().verify({
            headers: new Headers({ 'x-api-key': issued.key }),
            now: new Date((expiresAt as Date).getTime() + 1000),
        })
        expect(actor).toBeNull()
    })
})
