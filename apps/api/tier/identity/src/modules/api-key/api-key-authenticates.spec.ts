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
    tokenRefusal,
    Unauthenticated,
    type ApiTokenRecord,
} from '@deployer/auth/server'
import {
    clearRoleSnapshot,
    installRoleSnapshot,
} from '@deployer/shared/core/authz/role-catalog/role-catalog'
import { AuthCoreService } from '@deployer/shared/core/modules/auth/services/auth-core.service'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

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
    ipAllowlist: string[]
    readonly metadata: Record<string, unknown>
    readonly statement: Record<string, string[]>
}

const OWNER_PERMISSIONS = ['project:read', 'user:create'] as const

const store = new Map<string, FakeKeyRow>()
let counter = 0

const createApiKey = vi.fn(
    (input: {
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
            ipAllowlist: [],
            metadata: input.body.metadata,
            statement: input.body.permissions,
        })
        return Promise.resolve({
            id,
            name: input.body.name,
            start: rawKey.slice(0, 10),
            expiresAt,
            createdAt: new Date(),
            enabled: true,
            key: rawKey,
        })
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
                ipAllowlist?: readonly string[]
            }
        ) => {
            const row = store.get(id)
            if (row?.userId !== ownerId) {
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
            if (patch.ipAllowlist !== undefined)
                mutable.ipAllowlist = [...patch.ipAllowlist]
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
        | DatabasePort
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
            permissions: [...OWNER_PERMISSIONS],
        },
        constraints: {
            kind: 'pat',
            permissions:
                permissions as unknown as ApiTokenRecord['constraints']['permissions'],
            ipAllowlist: row.ipAllowlist,
            ...(row.expiresAt === null ? {} : { expiresAt: row.expiresAt }),
        },
        credential: apiKeyCredential({
            metadata: row.metadata,
            permissions,
        }),
    })
}

const verifier = () => apiTokenVerifier({ resolve })
const mint = (ipAllowlist?: readonly string[]) =>
    Effect.runPromise(
        run((keys) =>
            keys.create({
                name: 'ci',
                role: 'viewer',
                expiresInDays: 30,
                ...(ipAllowlist === undefined ? {} : { ipAllowlist }),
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
            now: new Date(expiresAt!.getTime() + 1000),
        })
        expect(actor).toBeNull()
    })

    it('enforces the persisted ipAllowlist and exposes typed refusal codes', async () => {
        const issued = await mint(['10.1.2.3', '2001:db8::/32'])
        expect(issued.apiKey.ipAllowlist).toEqual([
            '10.1.2.3/32',
            '2001:db8::/32',
        ])

        const headers = new Headers({ 'x-api-key': issued.key })
        expect(await verifier().verify({ headers })).toBeNull()
        expect(
            await verifier().verify({ headers, ip: '192.168.1.10' })
        ).toBeNull()
        expect(
            await verifier().verify({ headers, ip: '::ffff:10.1.2.3' })
        ).not.toBeNull()
        expect(
            await verifier().verify({ headers, ip: '2001:db8::99' })
        ).not.toBeNull()

        const record = await resolve(issued.key)
        expect(record).not.toBeNull()
        expect(
            tokenRefusal({
                constraints: record!.constraints,
                owner: record!.owner,
            })
        ).toMatchObject({ code: 'client_ip_unavailable' })
        expect(
            tokenRefusal({
                constraints: record!.constraints,
                owner: record!.owner,
                ip: '192.168.1.10',
            })
        ).toMatchObject({ code: 'ip_not_allowed' })
        expect(
            tokenRefusal({
                constraints: record!.constraints,
                owner: record!.owner,
                ip: '10.1.2.3',
            })
        ).toBeNull()
    })
})
