import { Cause, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import { platformSecretSealedReference } from '@deployer/runtime-app-contracts/modules/platform-secret-bindings/index'
import type { RuntimeAppAuditEventInsert } from '@deployer/schema/global/runtime/runtime-app-audit'
import type {
    RuntimeAppStepUpProofInsert,
    RuntimeAppStepUpProofRow,
} from '@deployer/schema/global/runtime/runtime-app-platform-secret-bindings'
import type {
    RuntimeAppSecretGrantRow,
    RuntimeAppSecretLeaseInsert,
    RuntimeAppSecretLeaseRow,
} from '@deployer/schema/global/runtime/runtime-app-secrets'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    RuntimeAppPlatformSecretBindingsRepository,
    type RuntimeAppPlatformSecretBindingsRepositoryShape,
    type RuntimePlatformSecretBindingRecord,
    type RuntimePlatformSecretRecord,
    type RuntimePlatformSecretVersionRecord,
} from './runtime-app.platform-secret-bindings.repository'
import {
    bindingMatchesClaims,
    effectivePlatformSecretBindingStatus,
    encodeBindingCursor,
} from './runtime-app.platform-secret-bindings.rules'
import {
    RuntimeAppPlatformSecretBindingsService,
    type RuntimeAppPlatformSecretBindingsServiceShape,
} from './runtime-app.platform-secret-bindings.service'
import {
    RuntimeAppStepUpService,
    type RuntimeAppStepUpServiceShape,
} from './runtime-app.step-up.service'

const SECRET_KEY = 'test-platform-secret'
const NOW = new Date('2026-01-02T00:00:00.000Z')
const ORG = '00000000-0000-4000-8000-000000000001'
const OTHER_ORG = '00000000-0000-4000-8000-000000000099'
const PROJECT = '00000000-0000-4000-8000-000000000002'
const ENV = '00000000-0000-4000-8000-000000000003'
const SVC = '00000000-0000-4000-8000-000000000004'
const OTHER_SVC = '00000000-0000-4000-8000-000000000005'
const DEPLOYMENT = 'dep-1'
const BINDING_ID = '00000000-0000-4000-8000-000000000010'
const OTHER_BINDING_ID = '00000000-0000-4000-8000-000000000011'
const GRANT_ID = '00000000-0000-4000-8000-000000000020'
const SECRET_ID = '00000000-0000-4000-8000-000000000030'
const VERSION_2_ID = '00000000-0000-4000-8000-000000000042'
const VERSION_3_ID = '00000000-0000-4000-8000-000000000043'
const SECRET_VALUE = 'top-secret-value-2'

function claims(
    overrides: Partial<WorkloadAssertionClaims> = {}
): WorkloadAssertionClaims {
    return {
        v: 1,
        kind: 'workload-delegation',
        aud: 'runtime',
        sub: 'wl_1',
        serviceId: SVC,
        deploymentId: DEPLOYMENT,
        node: 'node_a',
        projectId: PROJECT,
        organizationId: ORG,
        environment: 'production',
        environmentId: ENV,
        scopes: ['secrets.metadata', 'secrets.read', 'secrets.write'],
        act: 'node-agent',
        jti: 'jti_1',
        requestId: 'req_1',
        traceparent: null,
        iat: 0,
        exp: 4_102_444_800,
        ...overrides,
    }
}

const baseGrant: RuntimeAppSecretGrantRow = {
    id: GRANT_ID,
    organizationId: ORG,
    projectId: null,
    environmentId: null,
    serviceId: null,
    secretRef: 'platform-secret:DATABASE_URL',
    allowRead: true,
    allowRotate: true,
    allowWrite: false,
    stepUpRequired: true,
    deploymentId: null,
    pathPrefix: null,
    expiresAt: null,
    revokedAt: null,
    rotationIntervalSeconds: null,
    revision: 1,
    createdBy: null,
    createdAt: NOW,
    updatedAt: NOW,
}

const baseSecret: RuntimePlatformSecretRecord = {
    id: SECRET_ID,
    organizationId: ORG,
    projectId: null,
    environmentId: null,
    key: 'DATABASE_URL',
    kind: 'secret',
    currentVersion: 2,
}

const versions: RuntimePlatformSecretVersionRecord[] = [
    {
        id: '00000000-0000-4000-8000-000000000041',
        secretId: SECRET_ID,
        version: 1,
        kind: 'secret',
        value: 'old-secret-value-1',
        status: 'retired',
        retiredAt: NOW,
    },
    {
        id: VERSION_2_ID,
        secretId: SECRET_ID,
        version: 2,
        kind: 'secret',
        value: SECRET_VALUE,
        status: 'active',
        retiredAt: null,
    },
]

function bindingFixture(
    overrides: Partial<RuntimePlatformSecretBindingRecord> = {}
): RuntimePlatformSecretBindingRecord {
    const createdAt =
        overrides.createdAt ?? new Date('2026-01-01T00:00:00.000Z')
    const versionMode = overrides.versionMode ?? 'pinned'
    const pinnedVersion =
        overrides.pinnedVersion === undefined
            ? versionMode === 'pinned'
                ? 2
                : null
            : overrides.pinnedVersion
    const platformSecretId = overrides.platformSecretId ?? SECRET_ID
    const platformSecretKey = overrides.platformSecretKey ?? 'DATABASE_URL'
    const base: RuntimePlatformSecretBindingRecord = {
        id: BINDING_ID,
        organizationId: ORG,
        projectId: PROJECT,
        environmentId: ENV,
        environment: 'production',
        serviceId: SVC,
        deploymentId: null,
        workloadId: null,
        grantId: GRANT_ID,
        platformSecretId,
        platformSecretKey,
        versionMode,
        pinnedVersion,
        sealedReference: platformSecretSealedReference({
            platformSecretId,
            platformSecretKey,
            versionMode,
            pinnedVersion,
        }),
        status: 'active',
        expiresAt: null,
        rotatedAt: null,
        revision: 1,
        createdBy: 'admin',
        revokedBy: null,
        revokedAt: null,
        metadata: {},
        createdAt,
        updatedAt: createdAt,
        ...overrides,
        // Keep the sealed reference derived unless explicitly overridden.
        ...(overrides.sealedReference === undefined
            ? {
                  sealedReference: platformSecretSealedReference({
                      platformSecretId,
                      platformSecretKey,
                      versionMode,
                      pinnedVersion,
                  }),
              }
            : {}),
    }
    return base
}

type World = {
    bindings: RuntimePlatformSecretBindingRecord[]
    grants: RuntimeAppSecretGrantRow[]
    secrets: RuntimePlatformSecretRecord[]
    versions: RuntimePlatformSecretVersionRecord[]
    leases: RuntimeAppSecretLeaseInsert[]
    audits: RuntimeAppAuditEventInsert[]
    proofs: Map<string, RuntimeAppStepUpProofRow>
    repository: RuntimeAppPlatformSecretBindingsRepositoryShape
    stepUp: RuntimeAppStepUpServiceShape
    service: RuntimeAppPlatformSecretBindingsServiceShape
}

function makeWorld(
    seed: {
        bindings?: RuntimePlatformSecretBindingRecord[]
        grants?: RuntimeAppSecretGrantRow[]
        secrets?: RuntimePlatformSecretRecord[]
        versions?: RuntimePlatformSecretVersionRecord[]
    } = {}
): World {
    const bindings = seed.bindings ?? [bindingFixture()]
    const grants = seed.grants ?? [baseGrant]
    const secrets = seed.secrets ?? [baseSecret]
    const versionRows = seed.versions ?? versions
    const leases: RuntimeAppSecretLeaseInsert[] = []
    const audits: RuntimeAppAuditEventInsert[] = []
    const proofs = new Map<string, RuntimeAppStepUpProofRow>()

    const repository: RuntimeAppPlatformSecretBindingsRepositoryShape = {
        listBindings: (scopeClaims, query) => {
            let rows = bindings.filter((row) =>
                bindingMatchesClaims(row, scopeClaims)
            )
            if (query.status !== undefined) {
                rows = rows.filter(
                    (row) =>
                        effectivePlatformSecretBindingStatus(row, query.now) ===
                        query.status
                )
            }
            rows = [...rows].sort((left, right) => {
                const diff =
                    right.createdAt.getTime() - left.createdAt.getTime()
                if (diff !== 0) return diff
                return right.id < left.id ? -1 : right.id > left.id ? 1 : 0
            })
            if (query.cursor !== null) {
                const cursor = query.cursor
                rows = rows.filter((row) => {
                    const created = row.createdAt.getTime()
                    const cursorCreated = cursor.createdAt.getTime()
                    return (
                        created < cursorCreated ||
                        (created === cursorCreated && row.id < cursor.id)
                    )
                })
            }
            return Promise.resolve(rows.slice(0, query.limit))
        },
        findBindingById: (scopeClaims, id) =>
            Promise.resolve(
                bindings.find(
                    (row) =>
                        row.id === id && bindingMatchesClaims(row, scopeClaims)
                ) ?? null
            ),
        findBindingByKey: (scopeClaims, key, now) =>
            Promise.resolve(
                [...bindings]
                    .filter(
                        (row) =>
                            row.platformSecretKey === key &&
                            bindingMatchesClaims(row, scopeClaims) &&
                            !(
                                row.status === 'active' &&
                                row.expiresAt !== null &&
                                row.expiresAt.getTime() <= now.getTime()
                            )
                    )
                    .sort((left, right) => {
                        const leftDeployment =
                            left.deploymentId === null ? 1 : 0
                        const rightDeployment =
                            right.deploymentId === null ? 1 : 0
                        if (leftDeployment !== rightDeployment) {
                            return leftDeployment - rightDeployment
                        }
                        return (
                            right.createdAt.getTime() -
                            left.createdAt.getTime()
                        )
                    })[0] ?? null
            ),
        expireExpiredBindings: ({ now, limit }) => {
            const due = bindings
                .filter(
                    (
                        row
                    ): row is RuntimePlatformSecretBindingRecord & {
                        readonly expiresAt: Date
                    } =>
                        row.status === 'active' &&
                        row.expiresAt !== null &&
                        row.expiresAt.getTime() <= now.getTime()
                )
                .sort(
                    (left, right) =>
                        left.expiresAt.getTime() - right.expiresAt.getTime()
                )
                .slice(0, limit)
            for (const row of due) {
                const index = bindings.indexOf(row)
                if (index >= 0) {
                    bindings[index] = {
                        ...row,
                        status: 'expired',
                        updatedAt: now,
                    }
                }
            }
            return Promise.resolve(
                due.map((row) => ({
                    id: row.id,
                    organizationId: row.organizationId,
                    projectId: row.projectId,
                    environmentId: row.environmentId,
                    environment: row.environment,
                    serviceId: row.serviceId,
                    deploymentId: row.deploymentId,
                    workloadId: row.workloadId,
                    platformSecretKey: row.platformSecretKey,
                    expiresAt: row.expiresAt,
                }))
            )
        },
        findGrantById: (grantId, organizationId) =>
            Promise.resolve(
                grants.find(
                    (grant) =>
                        grant.id === grantId &&
                        grant.organizationId === organizationId
                ) ?? null
            ),
        findPlatformSecretById: (id, organizationId) =>
            Promise.resolve(
                secrets.find(
                    (secret) =>
                        secret.id === id &&
                        secret.organizationId === organizationId
                ) ?? null
            ),
        findPlatformSecretVersion: (secretId, version) =>
            Promise.resolve(
                versionRows.find(
                    (row) =>
                        row.secretId === secretId && row.version === version
                ) ?? null
            ),
        insertLease: (input) => {
            leases.push(input)
            const row: RuntimeAppSecretLeaseRow = {
                id: input.id ?? '00000000-0000-4000-8000-0000000000aa',
                organizationId: input.organizationId,
                projectId: input.projectId ?? null,
                environmentId: input.environmentId ?? null,
                environment: input.environment ?? null,
                serviceId: input.serviceId,
                deploymentId: input.deploymentId,
                workloadId: input.workloadId,
                secretRef: input.secretRef,
                secretKind: input.secretKind,
                secretVersion: input.secretVersion ?? null,
                bindingId: input.bindingId ?? null,
                action: input.action,
                status: input.status ?? 'active',
                issuedAt: input.issuedAt ?? NOW,
                expiresAt: input.expiresAt,
                revokedAt: input.revokedAt ?? null,
                usedAt: input.usedAt ?? null,
                reason: input.reason ?? null,
                metadata: input.metadata ?? null,
                createdAt: input.createdAt ?? NOW,
            }
            return Promise.resolve(row)
        },
        recordAudit: (event) => {
            audits.push(event)
            return Promise.resolve()
        },
        insertStepUpProof: (input: RuntimeAppStepUpProofInsert) => {
            const row: RuntimeAppStepUpProofRow = {
                id: input.id ?? '00000000-0000-4000-8000-0000000000bb',
                organizationId: input.organizationId,
                projectId: input.projectId ?? null,
                environmentId: input.environmentId ?? null,
                serviceId: input.serviceId,
                deploymentId: input.deploymentId,
                workloadId: input.workloadId,
                credentialJti: input.credentialJti ?? null,
                principalHash: input.principalHash,
                action: input.action,
                resourceRef: input.resourceRef,
                tokenHash: input.tokenHash,
                nonce: input.nonce,
                status: input.status ?? 'issued',
                issuedAt: input.issuedAt ?? NOW,
                expiresAt: input.expiresAt,
                usedAt: input.usedAt ?? null,
                revokedAt: input.revokedAt ?? null,
                metadata: input.metadata ?? {},
            }
            proofs.set(row.tokenHash, row)
            return Promise.resolve(row)
        },
        findStepUpProofByTokenHash: (tokenHash) =>
            Promise.resolve(proofs.get(tokenHash) ?? null),
        consumeStepUpProof: ({ id, now }) => {
            for (const [hash, row] of proofs) {
                if (
                    row.id === id &&
                    row.status === 'issued' &&
                    row.expiresAt.getTime() > now.getTime()
                ) {
                    proofs.set(hash, { ...row, status: 'used', usedAt: now })
                    return Promise.resolve(true)
                }
            }
            return Promise.resolve(false)
        },
    }
    const stepUp = new RuntimeAppStepUpService.live({
        now: () => NOW,
        ttlSeconds: 60,
    })
    const service = new RuntimeAppPlatformSecretBindingsService.live({
        now: () => NOW,
        readTtlSeconds: 300,
    })
    return {
        bindings,
        grants,
        secrets,
        versions: versionRows,
        leases,
        audits,
        proofs,
        repository,
        stepUp,
        service,
    }
}

function run<A, E>(
    world: World,
    effect: Effect.Effect<
        A,
        E,
        | RuntimeAppPlatformSecretBindingsRepository
        | RuntimeAppStepUpService
        | PlatformSecret
    >
) {
    return Effect.runPromise(
        Effect.exit(
            effect.pipe(
                Effect.provideService(
                    RuntimeAppPlatformSecretBindingsRepository,
                    world.repository
                ),
                Effect.provideService(RuntimeAppStepUpService, world.stepUp),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed(SECRET_KEY),
                    accepted: () => Effect.succeed([SECRET_KEY]),
                })
            )
        )
    )
}

function failureOf<A, E>(exit: Awaited<ReturnType<typeof run<A, E>>>) {
    if (exit._tag !== 'Failure') throw new Error('Expected failure')
    return Cause.squash(exit.cause)
}

async function resolveWithFreshProof(
    world: World,
    options: {
        bindingId?: string
        ref?: string
        claims?: WorkloadAssertionClaims
        action?: 'secret.resolve' | 'secret.bind' | 'secret.reveal'
        resourceRef?: string
    } = {}
) {
    const scopeClaims = options.claims ?? claims()
    const bindingId = options.bindingId ?? BINDING_ID
    const issued = await run(
        world,
        world.stepUp.issue(scopeClaims, {
            action: options.action ?? 'secret.resolve',
            resourceRef: options.resourceRef ?? bindingId,
        })
    )
    if (issued._tag !== 'Success') throw new Error('failed to issue proof')
    const input = {
        ...(options.bindingId !== undefined
            ? { bindingId: options.bindingId }
            : options.ref === undefined
              ? { bindingId: BINDING_ID }
              : {}),
        ...(options.ref !== undefined ? { ref: options.ref } : {}),
        stepUpProof: issued.value.proof,
    }
    return run(world, world.service.resolve(scopeClaims, input))
}

describe('RuntimeAppPlatformSecretBindingsService.list', () => {
    it('lists own-scope metadata with computed expiry and no sealed reference or value', async () => {
        const own = bindingFixture({
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
        })
        const expired = bindingFixture({
            id: '00000000-0000-4000-8000-000000000012',
            createdAt: new Date('2026-01-01T00:00:01.000Z'),
            expiresAt: new Date(NOW.getTime() - 1_000),
        })
        const revoked = bindingFixture({
            id: OTHER_BINDING_ID,
            createdAt: new Date('2026-01-01T00:00:02.000Z'),
            status: 'revoked',
        })
        const foreign = bindingFixture({
            id: '00000000-0000-4000-8000-000000000013',
            organizationId: OTHER_ORG,
        })
        const otherService = bindingFixture({
            id: '00000000-0000-4000-8000-000000000014',
            serviceId: OTHER_SVC,
        })
        const otherDeployment = bindingFixture({
            id: '00000000-0000-4000-8000-000000000015',
            deploymentId: 'dep-other',
        })
        const world = makeWorld({
            bindings: [
                own,
                expired,
                revoked,
                foreign,
                otherService,
                otherDeployment,
            ],
        })
        const result = await run(
            world,
            world.service.list(claims(), { limit: 20 })
        )
        expect(result._tag).toBe('Success')
        if (result._tag !== 'Success') return
        expect(result.value.bindings.map((binding) => binding.id)).toEqual([
            revoked.id,
            expired.id,
            own.id,
        ])
        expect(result.value.bindings[1]).toMatchObject({
            status: 'expired',
        })
        expect(result.value.bindings[1]).not.toHaveProperty('sealedReference')
        expect(result.value.nextCursor).toBeNull()
        expect(result.value.generatedAt).toBe(NOW.toISOString())
        const serialized = JSON.stringify(result.value)
        expect(serialized).not.toContain('sealedReference')
        expect(serialized).not.toContain('sealedReferenceCiphertext')
        expect(serialized).not.toContain(SECRET_VALUE)
        expect(serialized).not.toContain(
            platformSecretSealedReference({
                platformSecretId: SECRET_ID,
                platformSecretKey: 'DATABASE_URL',
                versionMode: 'pinned',
                pinnedVersion: 2,
            })
        )

        const filtered = await run(
            world,
            world.service.list(claims(), { limit: 20, status: 'expired' })
        )
        expect(filtered._tag).toBe('Success')
        if (filtered._tag === 'Success') {
            expect(filtered.value.bindings).toHaveLength(1)
            expect(filtered.value.bindings[0]?.id).toBe(expired.id)
        }
    })

    it('paginates with an opaque cursor and rejects malformed cursors', async () => {
        const rows = [1, 2, 3].map((index) =>
            bindingFixture({
                id: `00000000-0000-4000-8000-00000000002${String(index)}`,
                platformSecretKey: `KEY_${String(index)}`,
                createdAt: new Date(`2026-01-0${String(index)}T00:00:00.000Z`),
            })
        )
        const world = makeWorld({ bindings: rows })
        const first = await run(
            world,
            world.service.list(claims(), { limit: 2 })
        )
        expect(first._tag).toBe('Success')
        if (first._tag !== 'Success') return
        expect(first.value.bindings.map((b) => b.id)).toEqual([
            rows[2]!.id,
            rows[1]!.id,
        ])
        expect(first.value.nextCursor).not.toBeNull()
        const second = await run(
            world,
            world.service.list(claims(), {
                limit: 2,
                cursor: first.value.nextCursor!,
            })
        )
        expect(second._tag).toBe('Success')
        if (second._tag !== 'Success') return
        expect(second.value.bindings.map((b) => b.id)).toEqual([rows[0]!.id])
        expect(second.value.nextCursor).toBeNull()

        const encoded = encodeBindingCursor({
            createdAt: rows[1]!.createdAt,
            id: rows[1]!.id,
        })
        const decodedAgain = await run(
            world,
            world.service.list(claims(), { limit: 2, cursor: encoded })
        )
        expect(decodedAgain._tag).toBe('Success')

        const badCursor = await run(
            world,
            world.service.list(claims(), { limit: 2, cursor: 'not-a-cursor' })
        )
        expect(badCursor._tag).toBe('Failure')
        expect(failureOf(badCursor)).toMatchObject({
            statusCode: 400,
            reason: 'invalid_cursor',
        })
    })
})

describe('RuntimeAppPlatformSecretBindingsService.resolve', () => {
    it('resolves an active pinned binding with a single-use proof, lease and value-free audit', async () => {
        const world = makeWorld()
        const result = await resolveWithFreshProof(world)
        expect(result._tag).toBe('Success')
        if (result._tag !== 'Success') return
        expect(result.value).toMatchObject({
            bindingId: BINDING_ID,
            ref: 'platform-secret:DATABASE_URL',
            secretKind: 'secret',
            value: SECRET_VALUE,
            platformSecretId: SECRET_ID,
            platformSecretKey: 'DATABASE_URL',
            version: 2,
            versionId: VERSION_2_ID,
            resolvedAt: NOW.toISOString(),
            lease: {
                action: 'read',
                status: 'used',
                issuedAt: NOW.toISOString(),
                expiresAt: new Date(NOW.getTime() + 300_000).toISOString(),
                usedAt: NOW.toISOString(),
                revokedAt: null,
            },
        })
        expect(world.leases).toHaveLength(1)
        expect(world.leases[0]).toMatchObject({
            organizationId: ORG,
            serviceId: SVC,
            deploymentId: DEPLOYMENT,
            workloadId: 'wl_1',
            secretRef: 'platform-secret:DATABASE_URL',
            secretKind: 'platform_secret',
            secretVersion: 2,
            bindingId: BINDING_ID,
            action: 'read',
            status: 'used',
            metadata: {
                platformSecretId: SECRET_ID,
                versionId: VERSION_2_ID,
            },
        })
        const leaseAudit = world.audits.find(
            (audit) =>
                audit.action === 'secret_binding.resolve' &&
                audit.outcome === 'allowed'
        )
        expect(leaseAudit).toMatchObject({
            resourceType: 'secret_binding',
            resourceId: BINDING_ID,
            leaseId: result.value.lease.id,
            metadata: {
                platformSecretId: SECRET_ID,
                platformSecretKey: 'DATABASE_URL',
                version: 2,
                versionId: VERSION_2_ID,
            },
        })
        expect(JSON.stringify(world.audits)).not.toContain(SECRET_VALUE)
        expect(JSON.stringify(world.leases)).not.toContain(SECRET_VALUE)
        expect(JSON.stringify([...world.proofs.values()])).not.toContain(
            SECRET_VALUE
        )
    })

    it('rejects reused proofs, wrong action/resource and wrong principal', async () => {
        const world = makeWorld()
        const issued = await run(
            world,
            world.stepUp.issue(claims(), {
                action: 'secret.resolve',
                resourceRef: BINDING_ID,
            })
        )
        if (issued._tag !== 'Success') throw new Error('issue failed')
        const first = await run(
            world,
            world.service.resolve(claims(), {
                bindingId: BINDING_ID,
                stepUpProof: issued.value.proof,
            })
        )
        expect(first._tag).toBe('Success')
        const replay = await run(
            world,
            world.service.resolve(claims(), {
                bindingId: BINDING_ID,
                stepUpProof: issued.value.proof,
            })
        )
        expect(failureOf(replay)).toMatchObject({
            statusCode: 409,
            reason: 'step_up_replayed',
        })

        const bindProof = await run(
            world,
            world.stepUp.issue(claims(), {
                action: 'secret.bind',
                resourceRef: BINDING_ID,
            })
        )
        if (bindProof._tag !== 'Success') throw new Error('issue failed')
        const wrongAction = await run(
            world,
            world.service.resolve(claims(), {
                bindingId: BINDING_ID,
                stepUpProof: bindProof.value.proof,
            })
        )
        expect(failureOf(wrongAction)).toMatchObject({
            statusCode: 403,
            reason: 'step_up_action_mismatch',
        })

        const principalProof = await run(
            world,
            world.stepUp.issue(claims(), {
                action: 'secret.resolve',
                resourceRef: BINDING_ID,
            })
        )
        if (principalProof._tag !== 'Success') {
            throw new Error('issue failed')
        }
        const wrongPrincipal = await run(
            world,
            world.service.resolve(claims({ deploymentId: 'dep-2' }), {
                bindingId: BINDING_ID,
                stepUpProof: principalProof.value.proof,
            })
        )
        expect(failureOf(wrongPrincipal)).toMatchObject({
            statusCode: 403,
            reason: 'step_up_wrong_principal',
        })
    })

    it('resolves by platform-secret ref and validates when both inputs are given', async () => {
        const world = makeWorld()
        const byRef = await resolveWithFreshProof(world, {
            ref: 'platform-secret:DATABASE_URL',
            bindingId: undefined,
        })
        expect(byRef._tag).toBe('Success')
        if (byRef._tag === 'Success') {
            expect(byRef.value.bindingId).toBe(BINDING_ID)
        }
        const bothMatch = await resolveWithFreshProof(world, {
            bindingId: BINDING_ID,
            ref: 'platform-secret:DATABASE_URL',
        })
        expect(bothMatch._tag).toBe('Success')

        const mismatch = await resolveWithFreshProof(world, {
            bindingId: BINDING_ID,
            ref: 'platform-secret:OTHER_KEY',
        })
        expect(failureOf(mismatch)).toMatchObject({
            statusCode: 400,
            reason: 'invalid_binding_ref',
        })
    })

    it('prefers a valid active binding over an expired stored-active row by ref', async () => {
        const valid = bindingFixture({
            id: BINDING_ID,
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            expiresAt: new Date(NOW.getTime() + 60_000),
        })
        const expired = bindingFixture({
            id: '00000000-0000-4000-8000-0000000000e2',
            createdAt: new Date('2026-01-03T00:00:00.000Z'),
            expiresAt: new Date(NOW.getTime() - 1_000),
        })
        const world = makeWorld({ bindings: [expired, valid] })
        const result = await resolveWithFreshProof(world, {
            ref: 'platform-secret:DATABASE_URL',
            bindingId: undefined,
        })
        expect(result._tag).toBe('Success')
        if (result._tag === 'Success') {
            expect(result.value.bindingId).toBe(BINDING_ID)
        }
    })

    it('hides an expired stored-active row from ref lookup but keeps explicit id expiry refusal', async () => {
        const world = makeWorld({
            bindings: [
                bindingFixture({
                    id: BINDING_ID,
                    expiresAt: new Date(NOW.getTime()),
                }),
            ],
        })
        const byRef = await resolveWithFreshProof(world, {
            ref: 'platform-secret:DATABASE_URL',
            bindingId: undefined,
        })
        expect(failureOf(byRef)).toMatchObject({
            statusCode: 404,
            reason: 'binding_not_found',
        })
        const byId = await resolveWithFreshProof(world)
        expect(failureOf(byId)).toMatchObject({
            statusCode: 412,
            reason: 'binding_expired',
        })
    })

    it('hides bindings outside the workload tenant, project, environment or deployment scope', async () => {
        const foreign = bindingFixture({
            id: '00000000-0000-4000-8000-00000000003a',
            organizationId: OTHER_ORG,
        })
        const otherDeployment = bindingFixture({
            id: '00000000-0000-4000-8000-00000000003b',
            deploymentId: 'dep-other',
        })
        const otherEnvironment = bindingFixture({
            id: '00000000-0000-4000-8000-00000000003c',
            environmentId: '00000000-0000-4000-8000-000000000097',
        })
        const otherProject = bindingFixture({
            id: '00000000-0000-4000-8000-00000000003d',
            projectId: '00000000-0000-4000-8000-000000000098',
        })
        const world = makeWorld({
            bindings: [
                foreign,
                otherDeployment,
                otherEnvironment,
                otherProject,
            ],
        })
        const list = await run(
            world,
            world.service.list(claims(), { limit: 20 })
        )
        expect(list._tag).toBe('Success')
        if (list._tag === 'Success') {
            expect(list.value.bindings).toEqual([])
        }
        const hidden = [
            foreign,
            otherDeployment,
            otherEnvironment,
            otherProject,
        ]
        for (const binding of hidden) {
            const hiddenResult = await run(
                world,
                world.service.resolve(claims(), {
                    bindingId: binding.id,
                    stepUpProof: 'v1.invalid.proof.value',
                })
            )
            expect(failureOf(hiddenResult)).toMatchObject({
                statusCode: 404,
                reason: 'binding_not_found',
            })
        }
        const unknownRef = await resolveWithFreshProof(world, {
            bindingId: undefined,
            ref: 'platform-secret:UNKNOWN',
        })
        expect(failureOf(unknownRef)).toMatchObject({
            statusCode: 404,
            reason: 'binding_not_found',
        })
        const audit = world.audits.find(
            (event) => event.reason === 'binding_not_found'
        )
        expect(audit?.metadata).toBeNull()
        const serialized = JSON.stringify({
            audits: world.audits,
            bindings: list._tag === 'Success' ? list.value : null,
        })
        expect(serialized).not.toContain(SECRET_VALUE)
        expect(serialized).not.toContain('DATABASE_URL')
    })

    it('fails closed for revoked, expired and grant-precondition bindings', async () => {
        const cases: {
            name: string
            binding: RuntimePlatformSecretBindingRecord
            grants?: RuntimeAppSecretGrantRow[]
            statusCode: number
            reason: string
            details?: Record<string, unknown>
        }[] = [
            {
                name: 'revoked binding',
                binding: bindingFixture({ status: 'revoked' }),
                statusCode: 412,
                reason: 'binding_revoked',
                details: { dependency: null, manualPath: null },
            },
            {
                name: 'expired computed binding',
                binding: bindingFixture({
                    expiresAt: new Date(NOW.getTime() - 1_000),
                }),
                statusCode: 412,
                reason: 'binding_expired',
                details: { dependency: null, manualPath: null },
            },
            {
                name: 'missing grant id',
                binding: bindingFixture({ grantId: null }),
                statusCode: 412,
                reason: 'grant_required',
            },
            {
                name: 'missing grant row',
                binding: bindingFixture(),
                grants: [],
                statusCode: 412,
                reason: 'grant_unavailable',
            },
            {
                name: 'revoked grant',
                binding: bindingFixture(),
                grants: [{ ...baseGrant, revokedAt: NOW }],
                statusCode: 403,
                reason: 'grant_denied',
            },
            {
                name: 'expired grant',
                binding: bindingFixture(),
                grants: [
                    {
                        ...baseGrant,
                        expiresAt: new Date(NOW.getTime() - 1),
                    },
                ],
                statusCode: 403,
                reason: 'grant_denied',
            },
            {
                name: 'read-denied grant',
                binding: bindingFixture(),
                grants: [{ ...baseGrant, allowRead: false }],
                statusCode: 403,
                reason: 'grant_denied',
            },
            {
                name: 'scope-mismatched grant',
                binding: bindingFixture(),
                grants: [{ ...baseGrant, serviceId: OTHER_SVC }],
                statusCode: 403,
                reason: 'grant_denied',
            },
            {
                name: 'grant ref does not cover platform secret',
                binding: bindingFixture(),
                grants: [
                    { ...baseGrant, secretRef: 'platform-secret:OTHER_SECRET' },
                ],
                statusCode: 403,
                reason: 'grant_denied',
            },
            {
                name: 'grant scoped to other project',
                binding: bindingFixture(),
                grants: [
                    {
                        ...baseGrant,
                        projectId: '00000000-0000-4000-8000-000000000098',
                    },
                ],
                statusCode: 403,
                reason: 'grant_denied',
            },
            {
                name: 'grant scoped to other environment',
                binding: bindingFixture(),
                grants: [
                    {
                        ...baseGrant,
                        environmentId: '00000000-0000-4000-8000-000000000097',
                    },
                ],
                statusCode: 403,
                reason: 'grant_denied',
            },
        ]
        for (const testCase of cases) {
            const world = makeWorld({
                bindings: [testCase.binding],
                ...(testCase.grants === undefined
                    ? {}
                    : { grants: testCase.grants }),
            })
            const result = await resolveWithFreshProof(world)
            const error = failureOf(result)
            expect(error, testCase.name).toMatchObject({
                statusCode: testCase.statusCode,
                reason: testCase.reason,
                ...(testCase.details === undefined
                    ? {}
                    : { details: expect.objectContaining(testCase.details) }),
            })
            expect(world.leases, testCase.name).toHaveLength(0)
            expect(JSON.stringify(world.audits)).not.toContain(SECRET_VALUE)
            expect(JSON.stringify(world.audits)).not.toContain('"value"')
        }
    })

    it('accepts a grant pathPrefix covering the platform secret ref', async () => {
        const world = makeWorld({
            grants: [
                {
                    ...baseGrant,
                    secretRef: 'platform-secret:OTHER',
                    pathPrefix: 'platform-secret:DATA',
                },
            ],
        })
        const result = await resolveWithFreshProof(world)
        expect(result._tag).toBe('Success')
    })

    it('fails closed for missing/rotated/retired secrets and tampered references', async () => {
        const cases: {
            name: string
            binding: RuntimePlatformSecretBindingRecord
            secrets?: RuntimePlatformSecretRecord[]
            versions?: RuntimePlatformSecretVersionRecord[]
            statusCode: number
            reason: string
            details?: Record<string, unknown>
        }[] = [
            {
                name: 'missing platform secret',
                binding: bindingFixture(),
                secrets: [],
                statusCode: 412,
                reason: 'platform_secret_unavailable',
                details: {
                    dependency: 'platform-secrets',
                    manualPath: 'Operator settings → Secrets',
                },
            },
            {
                name: 'key mismatch',
                binding: bindingFixture({ platformSecretKey: 'RENAMED_URL' }),
                statusCode: 412,
                reason: 'binding_invalid',
            },
            {
                name: 'missing version',
                binding: bindingFixture({ pinnedVersion: 7 }),
                secrets: [{ ...baseSecret, currentVersion: 7 }],
                statusCode: 412,
                reason: 'platform_secret_version_unavailable',
                details: { dependency: 'platform-secrets' },
            },
            {
                name: 'retired version',
                binding: bindingFixture({
                    versionMode: 'latest',
                    pinnedVersion: null,
                }),
                secrets: [{ ...baseSecret, currentVersion: 1 }],
                statusCode: 412,
                reason: 'platform_secret_retired',
                details: { dependency: 'platform-secrets' },
            },
            {
                name: 'tampered sealed reference',
                binding: bindingFixture({
                    sealedReference:
                        'platform-secret:00000000-0000-4000-8000-000000000030:v1:DATABASE_URL',
                }),
                statusCode: 412,
                reason: 'binding_reference_invalid',
            },
            {
                name: 'pinned version rotated',
                binding: bindingFixture({
                    versionMode: 'pinned',
                    pinnedVersion: 2,
                }),
                secrets: [{ ...baseSecret, currentVersion: 3 }],
                statusCode: 412,
                reason: 'platform_secret_rotated',
                details: {
                    pinnedVersion: 2,
                    currentVersion: 3,
                    dependency: 'platform-secret-binding',
                    manualPath: 'Update the binding to the rotated version',
                },
            },
        ]
        for (const testCase of cases) {
            const world = makeWorld({
                bindings: [testCase.binding],
                ...(testCase.secrets === undefined
                    ? {}
                    : { secrets: testCase.secrets }),
                ...(testCase.versions === undefined
                    ? {}
                    : { versions: testCase.versions }),
            })
            const result = await resolveWithFreshProof(world)
            expect(failureOf(result), testCase.name).toMatchObject({
                statusCode: testCase.statusCode,
                reason: testCase.reason,
                ...(testCase.details === undefined
                    ? {}
                    : { details: expect.objectContaining(testCase.details) }),
            })
            expect(world.leases, testCase.name).toHaveLength(0)
            expect(JSON.stringify(world.audits)).not.toContain(SECRET_VALUE)
        }
    })

    it('latest mode resolves the current active version after rotation', async () => {
        const latestBinding = bindingFixture({
            versionMode: 'latest',
            pinnedVersion: null,
        })
        const world = makeWorld({
            bindings: [latestBinding],
            secrets: [{ ...baseSecret, currentVersion: 3 }],
            versions: [
                ...versions,
                {
                    id: VERSION_3_ID,
                    secretId: SECRET_ID,
                    version: 3,
                    kind: 'string',
                    value: 'rotated-value-3',
                    status: 'active',
                    retiredAt: null,
                },
            ],
        })
        const result = await resolveWithFreshProof(world)
        expect(result._tag).toBe('Success')
        if (result._tag !== 'Success') return
        expect(result.value).toMatchObject({
            version: 3,
            versionId: VERSION_3_ID,
            value: 'rotated-value-3',
            secretKind: 'string',
        })
        expect(world.leases[0]).toMatchObject({ secretVersion: 3 })
    })
})

describe('runtime binding rules', () => {
    it('computes effective expired status without mutating stored status', () => {
        const row = bindingFixture({
            status: 'active',
            expiresAt: new Date(NOW.getTime() - 1),
        })
        expect(effectivePlatformSecretBindingStatus(row, NOW)).toBe('expired')
        expect(row.status).toBe('active')
    })
})
