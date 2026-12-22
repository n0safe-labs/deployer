import { Cause, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    derivePeerKeyMaterial,
    hashPeerKeyMaterial,
    type RuntimeAppPeerGrant,
    type RuntimeAppPeerKey,
} from '@deployer/bff-contracts/modules/runtime-app/peer'
import type { RuntimeAppAuditEventInsert } from '@deployer/schema/global/runtime/runtime-app-audit'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    RuntimeAppPeerRepository,
    type RuntimeAppPeerRepositoryShape,
    type RuntimeAppPeerKeyTransition,
    type RevokeRuntimeAppPeerGrantRecord,
    type RotateRuntimeAppPeerKeyRecord,
} from '../repositories/runtime-app-peer.repository'
import {
    RuntimeAppPeerGrantInvalidError,
    RuntimeAppPeerGrantNotFoundError,
    RuntimeAppPeerGrantStaleError,
    RuntimeAppPeerKeyNotFoundError,
    RuntimeAppPeerKeyUnavailableError,
} from '../runtime-app-peer.errors'

import {
    RuntimeAppPeerService,
    normalizeKeyOverlapSeconds,
} from './runtime-app-peer.service'

const ORG = currentOrganizationId()
const SOURCE = '11111111-1111-4111-8111-111111111111'
const TARGET = '22222222-2222-4222-8222-222222222222'
const GRANT_ID = '55555555-5555-4555-8555-555555555555'
const NOW = new Date('2026-12-16T00:00:00.000Z')
const SECRET = 'platform-secret-for-peer-keys'

function grantFixture(
    overrides: Partial<RuntimeAppPeerGrant> = {}
): RuntimeAppPeerGrant {
    return {
        id: GRANT_ID,
        organizationId: ORG,
        projectId: null,
        environmentId: null,
        sourceServiceId: SOURCE,
        targetServiceId: TARGET,
        allowedScopes: ['peer.read'],
        allowedAudiences: ['peer'],
        status: 'active',
        enabled: true,
        expiresAt: null,
        createdBy: 'user-1',
        reason: null,
        revision: 1,
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
        ...overrides,
    }
}

function keyFixture(
    overrides: Partial<RuntimeAppPeerKey> = {}
): RuntimeAppPeerKey {
    return {
        id: '33333333-3333-4333-8333-333333333333',
        organizationId: ORG,
        grantId: GRANT_ID,
        sourceServiceId: SOURCE,
        targetServiceId: TARGET,
        keyId: 'pk_existing',
        algorithm: 'hmac-sha256',
        status: 'active',
        generation: 1,
        notBefore: NOW.toISOString(),
        expiresAt: null,
        metadata: null,
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
        ...overrides,
    }
}

function makeWorld(
    options: {
        readonly grant?: RuntimeAppPeerGrant | null
        readonly keys?: readonly RuntimeAppPeerKey[]
        readonly secret?: string | null
    } = {}
) {
    let grant: RuntimeAppPeerGrant | null =
        options.grant === undefined ? grantFixture() : options.grant
    let keys: (RuntimeAppPeerKey & { readonly keyHash?: string })[] = (
        options.keys ?? []
    ).map((key) => ({ ...key }))
    const audits: RuntimeAppAuditEventInsert[] = []
    const revocations: Record<string, unknown>[] = []
    const rotateKey = vi.fn((input: RotateRuntimeAppPeerKeyRecord) =>
        Effect.gen(function* () {
            if (grant?.status !== 'active') {
                return yield* Effect.succeed(null)
            }
            if (grant.revision !== input.expectedRevision) {
                return yield* Effect.succeed(null)
            }
            const updatedGrant: RuntimeAppPeerGrant = {
                ...grant,
                revision: grant.revision + 1,
                updatedAt: input.now.toISOString(),
            }
            keys = keys.map((key) =>
                key.status === 'active'
                    ? {
                          ...key,
                          status:
                              input.overlapSeconds <= 0
                                  ? ('retired' as const)
                                  : ('active' as const),
                          expiresAt:
                              input.overlapSeconds <= 0
                                  ? input.now.toISOString()
                                  : new Date(
                                        input.now.getTime() +
                                            input.overlapSeconds * 1_000
                                    ).toISOString(),
                          updatedAt: input.now.toISOString(),
                      }
                    : key
            )
            const inserted: RuntimeAppPeerKey & { keyHash?: string } = {
                id: '44444444-4444-4444-8444-444444444444',
                organizationId: input.key.organizationId,
                grantId: input.key.grantId,
                sourceServiceId: input.key.sourceServiceId,
                targetServiceId: input.key.targetServiceId,
                keyId: input.key.keyId,
                algorithm: input.key.algorithm,
                status: input.key.status,
                generation: input.key.generation,
                notBefore: input.key.notBefore.toISOString(),
                expiresAt: null,
                metadata: input.key.metadata,
                createdAt: input.key.createdAt.toISOString(),
                updatedAt: input.key.updatedAt.toISOString(),
                keyHash: input.key.keyHash,
            }
            keys.push(inserted)
            grant = updatedGrant
            return { grant: updatedGrant, key: withoutHash(inserted) }
        })
    )
    const retireKey = vi.fn(
        (input: {
            readonly grantId: string
            readonly keyId: string
            readonly now: Date
        }) =>
            Effect.succeed(
                transition(
                    keys,
                    input.keyId,
                    (key) =>
                        key.status === 'retired'
                            ? { ...key }
                            : key.status === 'revoked'
                              ? null
                              : {
                                    ...key,
                                    status: 'retired' as const,
                                    expiresAt: input.now.toISOString(),
                                    updatedAt: input.now.toISOString(),
                                },
                    (key) => {
                        keys = keys.map((entry) =>
                            entry.keyId === key.keyId ? key : entry
                        )
                    },
                    { mutate: false }
                )
            )
    )
    const revokeKey = vi.fn(
        (input: {
            readonly grantId: string
            readonly keyId: string
            readonly actorId: string
            readonly reason: string | null
            readonly now: Date
        }) => {
            const existing = keys.find(
                (key) =>
                    key.keyId === input.keyId && key.grantId === input.grantId
            )
            if (existing === undefined) {
                return Effect.succeed<RuntimeAppPeerKeyTransition>({
                    status: 'not_found',
                    key: null,
                })
            }
            if (existing.status === 'revoked') {
                return Effect.succeed<RuntimeAppPeerKeyTransition>({
                    status: 'unchanged',
                    key: withoutHash(existing),
                })
            }
            const revoked: RuntimeAppPeerKey = {
                ...withoutHash(existing),
                status: 'revoked',
                updatedAt: input.now.toISOString(),
            }
            keys = keys.map((key) =>
                key.keyId === revoked.keyId ? { ...revoked } : key
            )
            revocations.push({
                organizationId: ORG,
                grantId: input.grantId,
                keyId: revoked.keyId,
                revokedAt: input.now,
                revokedBy: input.actorId,
                reason: input.reason,
                createdAt: input.now,
            })
            return Effect.succeed<RuntimeAppPeerKeyTransition>({
                status: 'updated',
                key: revoked,
            })
        }
    )
    const repository: RuntimeAppPeerRepositoryShape = {
        list: vi.fn(() => Effect.succeed(grant === null ? [] : [grant])),
        findById: vi.fn(() => Effect.succeed(grant)),
        findActivePair: vi.fn(() => Effect.succeed(false)),
        findServiceOwner: vi.fn(() => Effect.succeed(null)),
        findEnvironmentOwner: vi.fn(() => Effect.succeed(null)),
        insert: vi.fn(() => Effect.succeed(grantFixture())),
        revoke: vi.fn((_input: RevokeRuntimeAppPeerGrantRecord) =>
            Effect.succeed(null)
        ),
        listKeys: vi.fn(() =>
            Effect.succeed(keys.map((key) => withoutHash(key)))
        ),
        rotateKey,
        retireKey,
        revokeKey,
        recordAudit: vi.fn((event: RuntimeAppAuditEventInsert) => {
            audits.push(event)
            return Effect.succeed(undefined)
        }),
    }
    const service = new RuntimeAppPeerService.live()
    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            RuntimeAppPeerRepository | DatabasePort | PlatformSecret
        >
    ) =>
        Effect.runPromise(
            Effect.exit(
                effect.pipe(
                    Effect.provideService(
                        RuntimeAppPeerRepository,
                        repository as never
                    ),
                    Effect.provideService(DatabasePort, { db: {} } as never),
                    Effect.provideService(PlatformSecret, {
                        get: () =>
                            Effect.succeed(
                                options.secret === undefined
                                    ? SECRET
                                    : options.secret
                            ),
                        accepted: () =>
                            Effect.succeed(
                                options.secret === undefined ||
                                    options.secret === null
                                    ? []
                                    : [options.secret]
                            ),
                    } as never)
                )
            )
        )
    return {
        service,
        run,
        repository,
        rotateKey,
        retireKey,
        revokeKey,
        audits,
        revocations,
        keys: () => keys,
        grant: () => grant,
    }
}

function withoutHash(
    key: RuntimeAppPeerKey & { readonly keyHash?: string }
): RuntimeAppPeerKey {
    const { keyHash: _hash, ...view } = key
    return view
}

function transition(
    keys: readonly (RuntimeAppPeerKey & { readonly keyHash?: string })[],
    keyId: string,
    next: (key: RuntimeAppPeerKey) => RuntimeAppPeerKey | null,
    apply: (key: RuntimeAppPeerKey) => void,
    _options: { readonly mutate: boolean }
): RuntimeAppPeerKeyTransition {
    const existing = keys.find((key) => key.keyId === keyId)
    if (existing === undefined) {
        return { status: 'not_found', key: null }
    }
    if (existing.status === 'revoked') {
        return { status: 'revoked', key: null }
    }
    if (existing.status === 'retired') {
        return { status: 'unchanged', key: withoutHash(existing) }
    }
    const updated = next(existing)
    if (updated === null) {
        return { status: 'revoked', key: null }
    }
    apply(updated)
    return { status: 'updated', key: updated }
}

describe('RuntimeAppPeerService peer keys', () => {
    it('clamps the overlap window to 0..86400 seconds with a 300s default', () => {
        expect(normalizeKeyOverlapSeconds(undefined)).toBe(300)
        expect(normalizeKeyOverlapSeconds(-5)).toBe(0)
        expect(normalizeKeyOverlapSeconds(90_000)).toBe(86_400)
        expect(normalizeKeyOverlapSeconds(12.9)).toBe(12)
    })

    it('rotates a grant key with generation+1, overlap expiry and an audit event, never exposing the hash', async () => {
        const world = makeWorld({ keys: [keyFixture()] })
        const result = await world.run(
            world.service.rotateKey(
                'user-1',
                GRANT_ID,
                { overlapSeconds: 120, revision: 1, reason: 'scheduled' },
                NOW
            )
        )
        expect(result._tag).toBe('Success')
        if (result._tag !== 'Success') return
        const key = result.value
        expect(key).toMatchObject({
            grantId: GRANT_ID,
            organizationId: ORG,
            algorithm: 'hmac-sha256',
            status: 'active',
            generation: 2,
        })
        expect(key.keyId).toMatch(/^pk_[0-9a-f-]{36}$/)
        expect(key).not.toHaveProperty('keyHash')
        expect(JSON.stringify(key)).not.toContain(SECRET)
        expect(world.rotateKey).toHaveBeenCalledTimes(1)
        const input = world.rotateKey.mock.calls[0]?.[0]
        expect(input?.expectedRevision).toBe(1)
        expect(input?.overlapSeconds).toBe(120)
        expect(input?.key.keyHash).toBe(
            hashPeerKeyMaterial(derivePeerKeyMaterial(SECRET, key.keyId, 2))
        )
        expect(input?.key.keyHash).toHaveLength(64)
        expect(JSON.stringify(input)).not.toContain(SECRET)
        expect(world.grant()?.revision).toBe(2)
        const previous = world
            .keys()
            .find((entry) => entry.keyId === 'pk_existing')
        expect(previous).toMatchObject({
            status: 'active',
            expiresAt: new Date(NOW.getTime() + 120_000).toISOString(),
        })
        const audit = world.audits.find(
            (event) => event.action === 'auth.peer.key.rotate'
        )
        expect(audit).toMatchObject({
            organizationId: ORG,
            serviceId: SOURCE,
            action: 'auth.peer.key.rotate',
            resourceType: 'peer_key',
            resourceId: key.keyId,
            outcome: 'allowed',
            reason: 'scheduled',
        })
        expect(audit?.metadata).toMatchObject({
            actorUserId: 'user-1',
            grantId: GRANT_ID,
            keyId: key.keyId,
            generation: 2,
            overlapSeconds: 120,
            revision: 2,
        })
        expect(JSON.stringify(world.audits)).not.toContain(
            input?.key.keyHash ?? 'missing-hash'
        )
        expect(JSON.stringify(world.audits)).not.toContain(SECRET)
    })

    it('retires previous active keys on a zero-overlap rotation', async () => {
        const world = makeWorld({
            keys: [
                keyFixture(),
                keyFixture({
                    id: '33333333-3333-4333-8333-333333333334',
                    keyId: 'pk_retired',
                    status: 'retired',
                    generation: 2,
                }),
            ],
        })
        const result = await world.run(
            world.service.rotateKey(
                'user-1',
                GRANT_ID,
                { overlapSeconds: 0 },
                NOW
            )
        )
        expect(result._tag).toBe('Success')
        if (result._tag !== 'Success') return
        expect(result.value.generation).toBe(3)
        const previous = world
            .keys()
            .find((entry) => entry.keyId === 'pk_existing')
        expect(previous).toMatchObject({
            status: 'retired',
            expiresAt: NOW.toISOString(),
        })
    })

    it('rejects a stale revision, a revoked grant and a missing platform secret with typed errors', async () => {
        const stale = makeWorld()
        const staleResult = await stale.run(
            stale.service.rotateKey('user-1', GRANT_ID, { revision: 9 }, NOW)
        )
        expect(staleResult._tag).toBe('Failure')
        if (staleResult._tag === 'Failure') {
            expect(Cause.squash(staleResult.cause)).toBeInstanceOf(
                RuntimeAppPeerGrantStaleError
            )
        }
        expect(stale.rotateKey).not.toHaveBeenCalled()

        const revoked = makeWorld({
            grant: grantFixture({ status: 'revoked' }),
        })
        const revokedResult = await revoked.run(
            revoked.service.rotateKey('user-1', GRANT_ID, {}, NOW)
        )
        expect(revokedResult._tag).toBe('Failure')
        if (revokedResult._tag === 'Failure') {
            expect(Cause.squash(revokedResult.cause)).toBeInstanceOf(
                RuntimeAppPeerGrantInvalidError
            )
        }

        const missing = makeWorld({ secret: null })
        const missingResult = await missing.run(
            missing.service.rotateKey('user-1', GRANT_ID, {}, NOW)
        )
        expect(missingResult._tag).toBe('Failure')
        if (missingResult._tag === 'Failure') {
            expect(Cause.squash(missingResult.cause)).toBeInstanceOf(
                RuntimeAppPeerKeyUnavailableError
            )
        }
        expect(missing.rotateKey).not.toHaveBeenCalled()
    })

    it('lists keys for a tenant grant and refuses a missing grant', async () => {
        const world = makeWorld({ keys: [keyFixture()] })
        const listed = await world.run(world.service.listKeys(GRANT_ID, {}))
        expect(listed._tag).toBe('Success')
        if (listed._tag === 'Success') {
            expect(listed.value.keys).toHaveLength(1)
            expect(listed.value.keys[0]).not.toHaveProperty('keyHash')
        }
        const missing = makeWorld({ grant: null })
        const missingResult = await missing.run(
            missing.service.listKeys(GRANT_ID, {})
        )
        expect(missingResult._tag).toBe('Failure')
        if (missingResult._tag === 'Failure') {
            expect(Cause.squash(missingResult.cause)).toBeInstanceOf(
                RuntimeAppPeerGrantNotFoundError
            )
        }
    })

    it('retires idempotently, rejects a revoked key with audit and 404s a missing key', async () => {
        const world = makeWorld({ keys: [keyFixture()] })
        const retired = await world.run(
            world.service.retireKey(
                'user-1',
                GRANT_ID,
                'pk_existing',
                { reason: 'cleanup' },
                NOW
            )
        )
        expect(retired._tag).toBe('Success')
        if (retired._tag === 'Success') {
            expect(retired.value).toMatchObject({
                keyId: 'pk_existing',
                status: 'retired',
                expiresAt: NOW.toISOString(),
            })
        }
        expect(
            world.audits.filter(
                (event) => event.action === 'auth.peer.key.retire'
            )
        ).toHaveLength(1)
        const again = await world.run(
            world.service.retireKey('user-1', GRANT_ID, 'pk_existing', {}, NOW)
        )
        expect(again._tag).toBe('Success')
        expect(
            world.audits.filter(
                (event) => event.action === 'auth.peer.key.retire'
            )
        ).toHaveLength(1)

        const revokedWorld = makeWorld({
            keys: [keyFixture({ status: 'revoked' })],
        })
        const revokedResult = await revokedWorld.run(
            revokedWorld.service.retireKey(
                'user-1',
                GRANT_ID,
                'pk_existing',
                {},
                NOW
            )
        )
        expect(revokedResult._tag).toBe('Failure')
        if (revokedResult._tag === 'Failure') {
            expect(Cause.squash(revokedResult.cause)).toBeInstanceOf(
                RuntimeAppPeerGrantInvalidError
            )
        }

        const missingKey = await world.run(
            world.service.retireKey('user-1', GRANT_ID, 'pk_missing', {}, NOW)
        )
        expect(missingKey._tag).toBe('Failure')
        if (missingKey._tag === 'Failure') {
            expect(Cause.squash(missingKey.cause)).toBeInstanceOf(
                RuntimeAppPeerKeyNotFoundError
            )
        }
        const missingGrantWorld = makeWorld({ grant: null })
        const missingGrant = await missingGrantWorld.run(
            missingGrantWorld.service.retireKey(
                'user-1',
                GRANT_ID,
                'pk_existing',
                {},
                NOW
            )
        )
        expect(missingGrant._tag).toBe('Failure')
        if (missingGrant._tag === 'Failure') {
            expect(Cause.squash(missingGrant.cause)).toBeInstanceOf(
                RuntimeAppPeerGrantNotFoundError
            )
        }
    })

    it('revokes a key, records the revocation row, audits it and is idempotent', async () => {
        const world = makeWorld({ keys: [keyFixture()] })
        const revoked = await world.run(
            world.service.revokeKey(
                'user-2',
                GRANT_ID,
                'pk_existing',
                { reason: 'compromised' },
                NOW
            )
        )
        expect(revoked._tag).toBe('Success')
        if (revoked._tag === 'Success') {
            expect(revoked.value).toMatchObject({
                keyId: 'pk_existing',
                status: 'revoked',
            })
        }
        expect(world.revocations).toEqual([
            {
                organizationId: ORG,
                grantId: GRANT_ID,
                keyId: 'pk_existing',
                revokedAt: NOW,
                revokedBy: 'user-2',
                reason: 'compromised',
                createdAt: NOW,
            },
        ])
        const audit = world.audits.find(
            (event) => event.action === 'auth.peer.key.revoke'
        )
        expect(audit).toMatchObject({
            action: 'auth.peer.key.revoke',
            resourceType: 'peer_key',
            resourceId: 'pk_existing',
            outcome: 'allowed',
            reason: 'compromised',
        })
        expect(audit?.metadata).toMatchObject({
            actorUserId: 'user-2',
            grantId: GRANT_ID,
            keyId: 'pk_existing',
            generation: 1,
        })

        const again = await world.run(
            world.service.revokeKey('user-2', GRANT_ID, 'pk_existing', {}, NOW)
        )
        expect(again._tag).toBe('Success')
        expect(world.revocations).toHaveLength(1)
        expect(
            world.audits.filter(
                (event) => event.action === 'auth.peer.key.revoke'
            )
        ).toHaveLength(1)

        const missing = await world.run(
            world.service.revokeKey('user-2', GRANT_ID, 'pk_missing', {}, NOW)
        )
        expect(missing._tag).toBe('Failure')
        if (missing._tag === 'Failure') {
            expect(Cause.squash(missing.cause)).toBeInstanceOf(
                RuntimeAppPeerKeyNotFoundError
            )
        }
    })
})
