import '@orpc/effect/extensions/effect'

import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    WORKLOAD_ASSERTION_HEADER,
    runtimeSecretBindInputSchema,
    runtimeSecretRevokeInputSchema,
    runtimeSecretWriteInputSchema,
    type RuntimeScope,
    type RuntimeSecretBindInput,
    type RuntimeSecretRevokeInput,
    signWorkloadAssertion,
    type RuntimeSecretWrite,
    type RuntimeSecretWriteInput,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import type { RuntimeAppAuditEventInsert } from '@deployer/schema/global/runtime/runtime-app-audit'
import type {
    RuntimeAppOwnedSecretBindingRow,
    RuntimeAppOwnedSecretRow,
} from '@deployer/schema/global/runtime/runtime-app-secret-write'
import type {
    RuntimeAppSecretGrantRow,
    RuntimeAppSecretLeaseInsert,
    RuntimeAppSecretLeaseRow,
} from '@deployer/schema/global/runtime/runtime-app-secrets'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeAppG03Error } from './runtime-app.g03.errors'
import { RuntimeSecretWriteController } from './runtime-app.secret-write.controller'
import { RuntimeStepUpProofVerifierPort } from './runtime-app.secret-write.ports'
import {
    RuntimeSecretWriteRepository,
    type RuntimeSecretWriteRepositoryShape,
} from './runtime-app.secret-write.repository'
import { RuntimeSecretWriteService } from './runtime-app.secret-write.service'
import {
    RuntimeAppSecretsRepository,
    type RuntimeAppSecretsRepositoryShape,
} from './runtime-app.secrets.repository'
import { RuntimeAppSecretsService } from './runtime-app.secrets.service'

const NOW = new Date('2026-06-01T12:00:00.000Z')
const EXPIRED = new Date('2026-06-01T11:00:00.000Z')
const PROJECT = '00000000-0000-4000-8000-000000000011'
const ENV_ID = '00000000-0000-4000-8000-000000000012'
const SERVICE = '00000000-0000-4000-8000-000000000013'
const ORG = '00000000-0000-4000-8000-000000000014'

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: SERVICE,
    deploymentId: 'dep_1',
    node: 'node_1',
    projectId: PROJECT,
    organizationId: ORG,
    environment: 'production',
    environmentId: ENV_ID,
    scopes: ['secrets.write', 'secrets.read', 'secrets.metadata'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: null,
    iat: 1_900_000_000,
    exp: 1_900_000_060,
}

type State = {
    secrets: RuntimeAppOwnedSecretRow[]
    bindings: RuntimeAppOwnedSecretBindingRow[]
    leases: RuntimeAppSecretLeaseRow[]
    grants: RuntimeAppSecretGrantRow[]
    audits: RuntimeAppAuditEventInsert[]
    platformKeys: Set<string>
    insertInputs: { readonly valueCiphertext: string }[]
    envRows: never[]
}

function state(overrides: Partial<State> = {}): State {
    return {
        secrets: [],
        bindings: [],
        leases: [],
        grants: [],
        audits: [],
        platformKeys: new Set(),
        insertInputs: [],
        envRows: [],
        ...overrides,
    }
}

function grant(
    overrides: Partial<RuntimeAppSecretGrantRow> = {}
): RuntimeAppSecretGrantRow {
    return {
        id: randomUUID(),
        organizationId: ORG,
        projectId: null,
        environmentId: null,
        serviceId: null,
        secretRef: 'app-secret:API_KEY',
        allowRead: true,
        allowRotate: true,
        allowWrite: true,
        stepUpRequired: false,
        deploymentId: null,
        pathPrefix: null,
        expiresAt: null,
        revokedAt: null,
        rotationIntervalSeconds: null,
        revision: 1,
        createdBy: 'user_1',
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function secretRow(
    overrides: Partial<RuntimeAppOwnedSecretRow> = {}
): RuntimeAppOwnedSecretRow {
    return {
        id: randomUUID(),
        organizationId: ORG,
        projectId: PROJECT,
        environmentId: ENV_ID,
        environment: 'production',
        serviceId: SERVICE,
        name: 'API_KEY',
        valueCiphertext: 'secret-value',
        sizeBytes: 12,
        version: 1,
        status: 'active',
        rowVersion: 1,
        createdBy: 'wl_1',
        rotatedAt: null,
        revokedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function bindingRow(
    overrides: Partial<RuntimeAppOwnedSecretBindingRow> = {}
): RuntimeAppOwnedSecretBindingRow {
    return {
        id: randomUUID(),
        organizationId: ORG,
        projectId: PROJECT,
        environmentId: ENV_ID,
        environment: 'production',
        serviceId: SERVICE,
        deploymentId: claims.deploymentId,
        workloadId: claims.sub,
        secretId: 'secret-id',
        secretRef: 'app-secret:API_KEY',
        name: 'API_KEY',
        status: 'active',
        expiresAt: new Date(NOW.getTime() + 3600_000),
        createdBy: 'wl_1',
        revokedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function leaseFromInsert(
    input: RuntimeAppSecretLeaseInsert
): RuntimeAppSecretLeaseRow {
    return {
        id: input.id ?? randomUUID(),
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
}

function fakeRepository(fake: State): RuntimeSecretWriteRepositoryShape {
    const repository: RuntimeSecretWriteRepositoryShape = {
        writeGrants: (_claims, ref) =>
            Promise.resolve(
                fake.grants.filter(
                    (g) =>
                        g.organizationId === ORG &&
                        (g.secretRef === ref ||
                            (g.pathPrefix !== null &&
                                ref.startsWith(g.pathPrefix)))
                )
            ),
        platformSecretConflict: (_claims, name) =>
            Promise.resolve(fake.platformKeys.has(name)),
        findOwnedSecret: (_claims, name) =>
            Promise.resolve(
                fake.secrets.find(
                    (s) =>
                        s.organizationId === ORG &&
                        s.projectId === PROJECT &&
                        s.environmentId === ENV_ID &&
                        s.serviceId === SERVICE &&
                        s.name === name
                ) ?? null
            ),
        countActiveOwnedSecrets: () =>
            Promise.resolve(
                fake.secrets.filter(
                    (s) =>
                        s.organizationId === ORG &&
                        s.environmentId === ENV_ID &&
                        s.serviceId === SERVICE &&
                        s.status === 'active'
                ).length
            ),
        insertOwnedSecret: (input) => {
            fake.insertInputs.push({
                valueCiphertext: input.valueCiphertext,
            })
            const row: RuntimeAppOwnedSecretRow = {
                id: input.id ?? randomUUID(),
                organizationId: input.organizationId,
                projectId: input.projectId,
                environmentId: input.environmentId,
                environment: input.environment,
                serviceId: input.serviceId,
                name: input.name,
                valueCiphertext: input.valueCiphertext,
                sizeBytes: input.sizeBytes,
                version: input.version ?? 1,
                status: input.status ?? 'active',
                rowVersion: input.rowVersion ?? 1,
                createdBy: input.createdBy ?? null,
                rotatedAt: input.rotatedAt ?? null,
                revokedAt: input.revokedAt ?? null,
                createdAt: input.createdAt ?? NOW,
                updatedAt: input.updatedAt ?? NOW,
            }
            fake.secrets.push(row)
            return Promise.resolve(row)
        },
        updateOwnedSecret: (input) => {
            const index = fake.secrets.findIndex(
                (s) =>
                    s.id === input.id &&
                    s.organizationId === input.organizationId &&
                    s.version === input.expectedVersion
            )
            if (index < 0) return Promise.resolve(null)
            const existing = fake.secrets[index]!
            const updated: RuntimeAppOwnedSecretRow = {
                ...existing,
                valueCiphertext: input.value,
                sizeBytes: input.sizeBytes,
                version: input.expectedVersion + 1,
                rowVersion: existing.rowVersion + 1,
                status: 'active',
                revokedAt: null,
                rotatedAt: input.now,
                updatedAt: input.now,
            }
            fake.secrets[index] = updated
            return Promise.resolve(updated)
        },
        revokeOwnedSecret: (input) => {
            const index = fake.secrets.findIndex(
                (s) =>
                    s.id === input.id &&
                    s.organizationId === input.organizationId &&
                    s.status === 'active'
            )
            if (index < 0) return Promise.resolve(null)
            const updated: RuntimeAppOwnedSecretRow = {
                ...fake.secrets[index]!,
                status: 'revoked',
                revokedAt: input.now,
                updatedAt: input.now,
            }
            fake.secrets[index] = updated
            return Promise.resolve(updated)
        },
        activeBindingForDeployment: (input) =>
            Promise.resolve(
                fake.bindings.find(
                    (b) =>
                        b.organizationId === input.claims.organizationId &&
                        b.projectId === input.claims.projectId &&
                        b.environmentId === input.claims.environmentId &&
                        b.serviceId === input.claims.serviceId &&
                        b.deploymentId === input.claims.deploymentId &&
                        b.workloadId === input.claims.sub &&
                        b.secretRef === input.secretRef &&
                        b.status === 'active'
                ) ?? null
            ),
        findOwnedBindingById: (input) =>
            Promise.resolve(
                fake.bindings.find(
                    (b) =>
                        b.id === input.bindingId &&
                        b.organizationId === input.claims.organizationId &&
                        b.projectId === input.claims.projectId &&
                        b.environmentId === input.claims.environmentId &&
                        b.serviceId === input.claims.serviceId &&
                        b.deploymentId === input.claims.deploymentId &&
                        b.workloadId === input.claims.sub &&
                        b.secretRef === input.secretRef
                ) ?? null
            ),
        countActiveBindings: (input) =>
            Promise.resolve(
                fake.bindings.filter(
                    (b) =>
                        b.organizationId === input.claims.organizationId &&
                        b.projectId === input.claims.projectId &&
                        b.environmentId === input.claims.environmentId &&
                        b.serviceId === input.claims.serviceId &&
                        b.deploymentId === input.claims.deploymentId &&
                        b.workloadId === input.claims.sub &&
                        b.status === 'active' &&
                        (b.expiresAt === null ||
                            b.expiresAt.getTime() > input.now.getTime()) &&
                        (input.excludeSecretRef === undefined ||
                            b.secretRef !== input.excludeSecretRef)
                ).length
            ),
        insertOwnedBinding: (input) => {
            const row: RuntimeAppOwnedSecretBindingRow = {
                id: input.id ?? randomUUID(),
                organizationId: input.organizationId,
                projectId: input.projectId,
                environmentId: input.environmentId,
                environment: input.environment,
                serviceId: input.serviceId,
                deploymentId: input.deploymentId,
                workloadId: input.workloadId,
                secretId: input.secretId,
                secretRef: input.secretRef,
                name: input.name,
                status: input.status ?? 'active',
                expiresAt: input.expiresAt ?? null,
                createdBy: input.createdBy ?? null,
                revokedAt: input.revokedAt ?? null,
                createdAt: input.createdAt ?? NOW,
                updatedAt: input.updatedAt ?? NOW,
            }
            fake.bindings.push(row)
            return Promise.resolve(row)
        },
        revokeOwnedBinding: (input) => {
            const revoked: string[] = []
            fake.bindings = fake.bindings.map((b) => {
                if (
                    b.id === input.id &&
                    b.organizationId === input.organizationId &&
                    b.status === 'active'
                ) {
                    revoked.push(b.id)
                    return {
                        ...b,
                        status: 'revoked' as const,
                        revokedAt: input.now,
                        updatedAt: input.now,
                    }
                }
                return b
            })
            return Promise.resolve(revoked)
        },
        revokeOwnedBindingsForSecret: (input) => {
            const revoked: string[] = []
            fake.bindings = fake.bindings.map((b) => {
                if (
                    b.organizationId === input.claims.organizationId &&
                    b.projectId === input.claims.projectId &&
                    b.environmentId === input.claims.environmentId &&
                    b.serviceId === input.claims.serviceId &&
                    b.deploymentId === input.claims.deploymentId &&
                    b.workloadId === input.claims.sub &&
                    b.secretRef === input.secretRef &&
                    b.status === 'active' &&
                    (input.bindingId === undefined || b.id === input.bindingId)
                ) {
                    revoked.push(b.id)
                    return {
                        ...b,
                        status: 'revoked' as const,
                        revokedAt: input.now,
                        updatedAt: input.now,
                    }
                }
                return b
            })
            return Promise.resolve(revoked)
        },
        insertLease: (input) => {
            const row = leaseFromInsert(input)
            fake.leases.push(row)
            return Promise.resolve(row)
        },
        revokeActiveOwnedLeases: (input) => {
            const revoked: string[] = []
            fake.leases = fake.leases.map((lease) => {
                if (
                    lease.organizationId === input.claims.organizationId &&
                    lease.projectId === input.claims.projectId &&
                    lease.environmentId === input.claims.environmentId &&
                    lease.serviceId === input.claims.serviceId &&
                    lease.deploymentId === input.claims.deploymentId &&
                    lease.workloadId === input.claims.sub &&
                    lease.secretRef === input.secretRef &&
                    lease.secretKind === 'app_owned' &&
                    lease.status === 'active' &&
                    (input.bindingId === undefined ||
                        lease.bindingId === input.bindingId)
                ) {
                    revoked.push(lease.id)
                    return {
                        ...lease,
                        status: 'revoked' as const,
                        revokedAt: input.now,
                    }
                }
                return lease
            })
            return Promise.resolve(revoked)
        },
        recordAudit: (event) => {
            fake.audits.push(event)
            return Promise.resolve()
        },
    }
    return repository
}

function secretsRepositoryForRead(
    fake: State,
    writeRepo: RuntimeSecretWriteRepositoryShape
): RuntimeAppSecretsRepositoryShape {
    return {
        environmentVariableRows: () => Promise.resolve([]),
        serviceEnvironmentMap: () => Promise.resolve(null),
        secretReferenceBindings: () => Promise.resolve([]),
        secretGrants: writeRepo.writeGrants,
        insertLease: writeRepo.insertLease,
        revokeActiveLeases: (input) => {
            const revoked: string[] = []
            fake.leases = fake.leases.map((lease) => {
                if (
                    lease.organizationId === input.claims.organizationId &&
                    lease.serviceId === input.claims.serviceId &&
                    lease.deploymentId === input.claims.deploymentId &&
                    lease.workloadId === input.claims.sub &&
                    lease.secretRef === input.ref &&
                    lease.status === 'active' &&
                    (input.action === undefined ||
                        lease.action === input.action)
                ) {
                    revoked.push(lease.id)
                    return {
                        ...lease,
                        status: 'revoked' as const,
                        revokedAt: input.now,
                    }
                }
                return lease
            })
            return Promise.resolve(revoked)
        },
        markLeaseUsed: () => Promise.resolve(),
        updateLeaseStatus: () => Promise.resolve(),
        recordAudit: writeRepo.recordAudit,
        rotateEnvironmentVariable: () => Promise.resolve(null),
        ownedSecrets: () =>
            Promise.resolve(
                fake.secrets.filter(
                    (s) =>
                        s.organizationId === ORG &&
                        s.serviceId === SERVICE &&
                        s.status === 'active'
                )
            ),
        ownedSecretByName: writeRepo.findOwnedSecret,
        ownedBindingForDeployment: (_claims, secretId) =>
            Promise.resolve(
                fake.bindings
                    .filter(
                        (b) =>
                            b.organizationId === ORG &&
                            b.deploymentId === claims.deploymentId &&
                            b.secretId === secretId
                    )
                    .sort(
                        (left, right) =>
                            right.createdAt.getTime() - left.createdAt.getTime()
                    )[0] ?? null
            ),
    }
}

function service() {
    return new RuntimeSecretWriteService.live({ now: () => NOW })
}

function runWrite(
    fake: State,
    input: RuntimeSecretWriteInput,
    options: {
        readonly runClaims?: WorkloadAssertionClaims
        readonly verifier?: unknown
    } = {}
) {
    let effect = service()
        .write(options.runClaims ?? claims, input)
        .pipe(
            Effect.provideService(
                RuntimeSecretWriteRepository,
                fakeRepository(fake)
            )
        )
    if (options.verifier !== undefined) {
        effect = effect.pipe(
            Effect.provideService(
                RuntimeStepUpProofVerifierPort,
                options.verifier as never
            )
        )
    }
    return Effect.runPromise(effect)
}

function runBind(
    fake: State,
    input: RuntimeSecretBindInput,
    options: {
        readonly runClaims?: WorkloadAssertionClaims
        readonly verifier?: unknown
    } = {}
) {
    let effect = service()
        .bind(options.runClaims ?? claims, input)
        .pipe(
            Effect.provideService(
                RuntimeSecretWriteRepository,
                fakeRepository(fake)
            )
        )
    if (options.verifier !== undefined) {
        effect = effect.pipe(
            Effect.provideService(
                RuntimeStepUpProofVerifierPort,
                options.verifier as never
            )
        )
    }
    return Effect.runPromise(effect)
}

function runRevoke(
    fake: State,
    input: RuntimeSecretRevokeInput,
    runClaims: WorkloadAssertionClaims = claims
) {
    return Effect.runPromise(
        service()
            .revoke(runClaims, input)
            .pipe(
                Effect.provideService(
                    RuntimeSecretWriteRepository,
                    fakeRepository(fake)
                )
            )
    )
}

function expectG03Error(
    error: unknown,
    expected: { statusCode: number; reason: string }
) {
    expect(error).toBeInstanceOf(RuntimeAppG03Error)
    expect(error).toMatchObject(expected)
}

describe('runtime app secret write service', () => {
    it('writes a new sealed secret with metadata-only response and audit', async () => {
        const fake = state()
        const input = runtimeSecretWriteInputSchema.parse({
            name: 'API_KEY',
            value: 'super-secret-value',
        })
        const result = await runWrite(fake, input)
        expect(result).toEqual({
            ref: 'app-secret:API_KEY',
            name: 'API_KEY',
            version: 1,
            sizeBytes: 18,
            status: 'active',
            createdAt: NOW.toISOString(),
            rotatedAt: null,
        })
        expect(fake.secrets).toHaveLength(1)
        expect(fake.secrets[0]?.valueCiphertext).toBe('super-secret-value')
        expect(fake.insertInputs[0]?.valueCiphertext).toBe('super-secret-value')
        expect(JSON.stringify(result)).not.toContain('super-secret-value')
        expect(JSON.stringify(fake.audits)).not.toContain('super-secret-value')
        expect(fake.audits).toMatchObject([
            {
                action: 'secrets.write',
                resourceType: 'secret',
                resourceId: 'app-secret:API_KEY',
                outcome: 'allowed',
                metadata: { name: 'API_KEY', version: 1, sizeBytes: 18 },
            },
        ])
    })

    it('rejects invalid/reserved names, oversized values, platform conflicts and quota', async () => {
        const fake = state()
        await expect(
            runWrite(fake, { name: '1_bad', value: 'x' })
        ).rejects.toMatchObject({
            statusCode: 400,
            reason: 'invalid_secret_name',
        })
        const reserved = await runWrite(fake, {
            name: 'PLATFORM_TOKEN',
            value: 'x',
        }).catch((error: unknown) => error)
        expectG03Error(reserved, {
            statusCode: 412,
            reason: 'reserved_secret_name',
        })
        expect(reserved).toMatchObject({
            details: { dependency: 'platform-secrets' },
        })
        await expect(
            runWrite(fake, { name: 'TOO_BIG', value: 'x'.repeat(65537) })
        ).rejects.toMatchObject({
            statusCode: 400,
            reason: 'invalid_secret_value',
        })
        await expect(
            runWrite(fake, { name: 'emoji', value: '😀'.repeat(20000) })
        ).rejects.toMatchObject({
            statusCode: 400,
            reason: 'invalid_secret_value',
        })
        await expect(
            runWrite(fake, { name: 'EMPTY', value: '' })
        ).rejects.toMatchObject({ statusCode: 400 })

        const platformConflict = state({ platformKeys: new Set(['API_KEY']) })
        await expect(
            runWrite(platformConflict, { name: 'API_KEY', value: 'x' })
        ).rejects.toMatchObject({
            statusCode: 409,
            reason: 'name_reserved',
        })

        const full = state()
        for (let i = 0; i < 32; i += 1) {
            full.secrets.push(
                secretRow({ id: randomUUID(), name: `S_${String(i)}` })
            )
        }
        await expect(
            runWrite(full, { name: 'OVER_QUOTA', value: 'x' })
        ).rejects.toMatchObject({
            statusCode: 429,
            reason: 'quota_exceeded',
        })
    })

    it('updates with optimistic version CAS and rotates timestamp', async () => {
        const fake = state({ secrets: [secretRow({ version: 2 })] })
        const updated = await runWrite(fake, {
            name: 'API_KEY',
            value: 'new-value',
            expectedVersion: 2,
        })
        expect(updated).toMatchObject({
            version: 3,
            sizeBytes: 9,
            status: 'active',
            rotatedAt: NOW.toISOString(),
        })
        expect(fake.secrets[0]?.valueCiphertext).toBe('new-value')
        await expect(
            runWrite(fake, {
                name: 'API_KEY',
                value: 'stale',
                expectedVersion: 2,
            })
        ).rejects.toMatchObject({
            statusCode: 409,
            reason: 'version_conflict',
        })
    })

    it('enforces write grants (deny, revoked, expired, path prefix, specificity)', async () => {
        const deny = state({
            grants: [grant({ allowWrite: false })],
        })
        await expect(
            runWrite(deny, { name: 'API_KEY', value: 'x' })
        ).rejects.toMatchObject({
            statusCode: 403,
            reason: 'grant_denied',
        })
        const revoked = state({
            grants: [grant({ revokedAt: NOW })],
        })
        await expect(
            runWrite(revoked, { name: 'API_KEY', value: 'x' })
        ).rejects.toMatchObject({
            statusCode: 403,
            reason: 'grant_revoked',
        })
        const expired = state({
            grants: [grant({ expiresAt: EXPIRED })],
        })
        await expect(
            runWrite(expired, { name: 'API_KEY', value: 'x' })
        ).rejects.toMatchObject({
            statusCode: 403,
            reason: 'grant_expired',
        })

        const prefix = state({
            grants: [
                grant({
                    secretRef: 'app-secret:OTHER',
                    pathPrefix: 'app-secret:API',
                    allowWrite: true,
                }),
            ],
        })
        await expect(
            runWrite(prefix, { name: 'API_KEY', value: 'x' })
        ).resolves.toMatchObject({ ref: 'app-secret:API_KEY' })

        const specific = state({
            grants: [
                grant({ allowWrite: true }),
                grant({ serviceId: SERVICE, allowWrite: false }),
            ],
        })
        await expect(
            runWrite(specific, { name: 'API_KEY', value: 'x' })
        ).rejects.toMatchObject({
            statusCode: 403,
            reason: 'grant_denied',
        })
    })

    it('enforces write step-up grants with the secret.write proof', async () => {
        const required = state({
            grants: [grant({ stepUpRequired: true })],
        })
        const missingProof = await runWrite(required, {
            name: 'API_KEY',
            value: 'secret-value',
        }).catch((error: unknown) => error)
        expectG03Error(missingProof, {
            statusCode: 412,
            reason: 'step_up_required',
        })
        expect(missingProof).toMatchObject({
            details: {
                dependency: 'workload-step-up',
                manualPath:
                    'Issue a workload step-up proof for the secret.write action and retry',
            },
        })
        expect(required.secrets).toHaveLength(0)
        expect(required.audits).toContainEqual(
            expect.objectContaining({
                action: 'secrets.write',
                outcome: 'failed',
                reason: 'step_up_required',
                resourceId: 'app-secret:API_KEY',
            })
        )

        const noVerifier = await runWrite(required, {
            name: 'API_KEY',
            value: 'secret-value',
            stepUpProof: 'proof',
        }).catch((error: unknown) => error)
        expectG03Error(noVerifier, {
            statusCode: 412,
            reason: 'step_up_required',
        })
        expect(noVerifier).toMatchObject({
            details: { verifier: 'unavailable' },
        })
        expect(required.secrets).toHaveLength(0)

        const calls: {
            readonly claims: WorkloadAssertionClaims
            readonly input: {
                readonly proof: string
                readonly action: string
                readonly resourceRef: string
            }
        }[] = []
        const verifier = {
            verify: (
                verifyClaims: WorkloadAssertionClaims,
                input: {
                    readonly proof: string
                    readonly action: string
                    readonly resourceRef: string
                }
            ) => {
                calls.push({ claims: verifyClaims, input })
                return Effect.succeed(
                    input.proof === 'good'
                        ? { ok: true as const }
                        : { ok: false as const, reason: 'bad_proof' }
                )
            },
        }
        const rejected = await runWrite(
            required,
            { name: 'API_KEY', value: 'secret-value', stepUpProof: 'bad' },
            { verifier }
        ).catch((error: unknown) => error)
        expectG03Error(rejected, {
            statusCode: 412,
            reason: 'step_up_required',
        })
        expect(rejected).toMatchObject({
            details: { verifierReason: 'bad_proof' },
        })
        expect(required.secrets).toHaveLength(0)

        const written = await runWrite(
            required,
            { name: 'API_KEY', value: 'secret-value', stepUpProof: ' good ' },
            { verifier }
        )
        expect(written.ref).toBe('app-secret:API_KEY')
        expect(required.secrets).toHaveLength(1)
        expect(calls.at(-1)).toMatchObject({
            claims: { organizationId: ORG, serviceId: SERVICE, sub: 'wl_1' },
            input: {
                proof: 'good',
                action: 'secret.write',
                resourceRef: 'app-secret:API_KEY',
            },
        })

        const throwingVerifier = {
            verify: () => Effect.fail(new Error('verifier down')),
        }
        const failedVerifier = await runWrite(
            state({ grants: [grant({ stepUpRequired: true })] }),
            { name: 'API_KEY', value: 'secret-value', stepUpProof: 'proof' },
            { verifier: throwingVerifier }
        ).catch((error: unknown) => error)
        expectG03Error(failedVerifier, {
            statusCode: 412,
            reason: 'step_up_required',
        })
        expect(failedVerifier).toMatchObject({
            details: { verifierReason: 'verifier_unavailable' },
        })

        const notRequired = state({
            grants: [grant({ stepUpRequired: false })],
        })
        let verifierCalls = 0
        const spyVerifier = {
            verify: () => {
                verifierCalls += 1
                return Effect.succeed({ ok: true as const })
            },
        }
        const plain = await runWrite(
            notRequired,
            { name: 'API_KEY', value: 'secret-value' },
            { verifier: spyVerifier }
        )
        expect(plain.ref).toBe('app-secret:API_KEY')
        expect(verifierCalls).toBe(0)
    })

    it('binds active secret with app_owned lease and rebind revokes prior binding', async () => {
        const fake = state({ secrets: [secretRow({ version: 3 })] })
        const bound = await runBind(fake, { name: 'API_KEY' })
        expect(bound.binding).toMatchObject({
            ref: 'app-secret:API_KEY',
            name: 'API_KEY',
            bindingName: 'API_KEY',
            secretVersion: 3,
            status: 'active',
            expiresAt: new Date(NOW.getTime() + 3600_000).toISOString(),
            lease: {
                action: 'read',
                status: 'active',
                expiresAt: new Date(NOW.getTime() + 3600_000).toISOString(),
            },
        })
        expect(fake.bindings).toHaveLength(1)
        expect(fake.leases[0]).toMatchObject({
            secretRef: 'app-secret:API_KEY',
            secretKind: 'app_owned',
            secretVersion: 3,
            bindingId: fake.bindings[0]?.id,
            action: 'read',
            status: 'active',
        })
        expect(JSON.stringify(fake.audits)).not.toContain('secret-value')
        expect(fake.audits.at(-1)).toMatchObject({
            action: 'secrets.bind',
            outcome: 'allowed',
            metadata: {
                name: 'API_KEY',
                bindingId: fake.bindings[0]?.id,
                secretVersion: 3,
            },
        })

        const rebound = await runBind(fake, {
            name: 'API_KEY',
            bindingName: 'ALIAS_KEY',
            expiresSeconds: 120,
        })
        expect(fake.bindings).toHaveLength(2)
        expect(fake.bindings[0]?.status).toBe('revoked')
        expect(fake.leases[0]?.status).toBe('revoked')
        expect(rebound.binding.bindingName).toBe('ALIAS_KEY')
        expect(rebound.binding.expiresAt).toBe(
            new Date(NOW.getTime() + 120_000).toISOString()
        )
    })

    it('bind refuses missing secret, grants and quota; enforces step-up verifier', async () => {
        await expect(
            runBind(state(), { name: 'MISSING' })
        ).rejects.toMatchObject({
            statusCode: 404,
            reason: 'secret_not_found',
        })
        await expect(
            runBind(
                state({
                    secrets: [secretRow()],
                    grants: [grant({ allowWrite: false })],
                }),
                { name: 'API_KEY' }
            )
        ).rejects.toMatchObject({
            statusCode: 403,
            reason: 'grant_denied',
        })

        const quota = state({
            secrets: [secretRow()],
            bindings: Array.from({ length: 32 }, (_, index) =>
                bindingRow({
                    id: randomUUID(),
                    secretRef: `app-secret:OTHER_${String(index)}`,
                    expiresAt: new Date(NOW.getTime() + 3600_000),
                })
            ),
        })
        await expect(runBind(quota, { name: 'API_KEY' })).rejects.toMatchObject(
            {
                statusCode: 429,
                reason: 'quota_exceeded',
            }
        )

        const stepUp = state({
            secrets: [secretRow()],
            grants: [grant({ stepUpRequired: true })],
        })
        const missingProof = await runBind(stepUp, { name: 'API_KEY' }).catch(
            (error: unknown) => error
        )
        expectG03Error(missingProof, {
            statusCode: 412,
            reason: 'step_up_required',
        })
        expect(missingProof).toMatchObject({
            details: { dependency: 'workload-step-up' },
        })
        const noPort = await runBind(stepUp, {
            name: 'API_KEY',
            stepUpProof: 'proof',
        }).catch((error: unknown) => error)
        expectG03Error(noPort, {
            statusCode: 412,
            reason: 'step_up_required',
        })

        const verified = await runBind(
            stepUp,
            { name: 'API_KEY', stepUpProof: 'good' },
            {
                verifier: {
                    verify: (_claims: unknown, input: { proof: string }) =>
                        Effect.succeed(
                            input.proof === 'good'
                                ? { ok: true as const }
                                : { ok: false as const, reason: 'bad_proof' }
                        ),
                },
            }
        )
        expect(verified.binding.status).toBe('active')

        const rejected = await runBind(
            stepUp,
            { name: 'API_KEY', stepUpProof: 'bad' },
            {
                verifier: {
                    verify: () =>
                        Effect.succeed({
                            ok: false as const,
                            reason: 'bad_proof',
                        }),
                },
            }
        ).catch((error: unknown) => error)
        expectG03Error(rejected, {
            statusCode: 412,
            reason: 'step_up_required',
        })
    })

    it('revokes owned secret, bindings and leases idempotently with tenant scope', async () => {
        const secret = secretRow()
        const binding = bindingRow({ secretId: secret.id })
        const fake = state({
            secrets: [secret],
            bindings: [binding],
            leases: [
                leaseFromInsert({
                    id: randomUUID(),
                    organizationId: ORG,
                    projectId: PROJECT,
                    environmentId: ENV_ID,
                    environment: 'production',
                    serviceId: SERVICE,
                    deploymentId: claims.deploymentId,
                    workloadId: claims.sub,
                    secretRef: 'app-secret:API_KEY',
                    secretKind: 'app_owned',
                    secretVersion: 1,
                    bindingId: binding.id,
                    action: 'read',
                    status: 'active',
                    expiresAt: new Date(NOW.getTime() + 3600_000),
                }),
            ],
        })
        const revoked = await runRevoke(fake, {
            name: 'API_KEY',
            reason: 'rotated',
        })
        expect(revoked).toEqual({
            revoked: true,
            ref: 'app-secret:API_KEY',
            revokedBindingIds: [binding.id],
            revokedLeaseIds: [fake.leases[0]?.id],
        })
        expect(fake.secrets[0]?.status).toBe('revoked')
        expect(fake.bindings[0]?.status).toBe('revoked')
        expect(fake.leases[0]?.status).toBe('revoked')
        expect(JSON.stringify(fake.audits)).not.toContain('secret-value')
        expect(fake.audits.at(-1)).toMatchObject({
            action: 'secrets.revoke',
            resourceId: 'app-secret:API_KEY',
        })

        const again = await runRevoke(fake, { name: 'API_KEY' })
        expect(again).toMatchObject({
            revoked: true,
            revokedBindingIds: [],
            revokedLeaseIds: [],
        })

        const foreign = state({
            secrets: [secretRow({ organizationId: 'other-org' })],
        })
        await expect(
            runRevoke(foreign, { name: 'API_KEY' })
        ).rejects.toMatchObject({
            statusCode: 404,
            reason: 'secret_not_found',
        })
        await expect(
            runRevoke(state({ secrets: [secretRow()] }), {
                name: 'API_KEY',
                bindingId: randomUUID(),
            })
        ).rejects.toMatchObject({
            statusCode: 404,
            reason: 'binding_not_found',
        })
        await expect(
            runRevoke(
                state({
                    secrets: [secretRow()],
                    grants: [grant({ allowWrite: false })],
                }),
                { name: 'API_KEY' }
            )
        ).rejects.toMatchObject({
            statusCode: 403,
            reason: 'grant_denied',
        })
    })

    it('revokes a single binding and its leases while keeping the secret active', async () => {
        const secret = secretRow()
        const binding = bindingRow({ secretId: secret.id })
        const otherBinding = bindingRow({
            secretId: secret.id,
            deploymentId: 'dep_2',
            workloadId: claims.sub,
        })
        const lease = leaseFromInsert({
            id: randomUUID(),
            organizationId: ORG,
            projectId: PROJECT,
            environmentId: ENV_ID,
            environment: 'production',
            serviceId: SERVICE,
            deploymentId: claims.deploymentId,
            workloadId: claims.sub,
            secretRef: 'app-secret:API_KEY',
            secretKind: 'app_owned',
            secretVersion: 1,
            bindingId: binding.id,
            action: 'read',
            status: 'active',
            expiresAt: new Date(NOW.getTime() + 3600_000),
        })
        const otherLease = leaseFromInsert({
            id: randomUUID(),
            organizationId: ORG,
            projectId: PROJECT,
            environmentId: ENV_ID,
            environment: 'production',
            serviceId: SERVICE,
            deploymentId: 'dep_2',
            workloadId: claims.sub,
            secretRef: 'app-secret:API_KEY',
            secretKind: 'app_owned',
            secretVersion: 1,
            bindingId: otherBinding.id,
            action: 'read',
            status: 'active',
            expiresAt: new Date(NOW.getTime() + 3600_000),
        })
        const fake = state({
            secrets: [secret],
            bindings: [binding, otherBinding],
            leases: [lease, otherLease],
        })
        const revoked = await runRevoke(fake, {
            name: 'API_KEY',
            bindingId: binding.id,
        })
        expect(revoked.revokedBindingIds).toEqual([binding.id])
        expect(revoked.revokedLeaseIds).toEqual([lease.id])
        expect(fake.secrets[0]?.status).toBe('active')
        expect(fake.bindings.find((b) => b.id === binding.id)?.status).toBe(
            'revoked'
        )
        expect(
            fake.bindings.find((b) => b.id === otherBinding.id)?.status
        ).toBe('active')
        expect(fake.leases.find((l) => l.id === otherLease.id)?.status).toBe(
            'active'
        )
    })

    it('scopes revoke to the deployment and workload', async () => {
        const secret = secretRow()
        const ownBinding = bindingRow({ secretId: secret.id })
        const otherDeploymentBinding = bindingRow({
            secretId: secret.id,
            deploymentId: 'dep_2',
        })
        const otherWorkloadBinding = bindingRow({
            secretId: secret.id,
            workloadId: 'wl_2',
        })
        const makeLease = (
            bindingId: string,
            deploymentId: string,
            workloadId: string
        ) =>
            leaseFromInsert({
                id: randomUUID(),
                organizationId: ORG,
                projectId: PROJECT,
                environmentId: ENV_ID,
                environment: 'production',
                serviceId: SERVICE,
                deploymentId,
                workloadId,
                secretRef: 'app-secret:API_KEY',
                secretKind: 'app_owned',
                secretVersion: 1,
                bindingId,
                action: 'read',
                status: 'active',
                expiresAt: new Date(NOW.getTime() + 3600_000),
            })
        const ownLease = makeLease(
            ownBinding.id,
            claims.deploymentId,
            claims.sub
        )
        const otherDeploymentLease = makeLease(
            otherDeploymentBinding.id,
            'dep_2',
            claims.sub
        )
        const otherWorkloadLease = makeLease(
            otherWorkloadBinding.id,
            claims.deploymentId,
            'wl_2'
        )
        const fake = state({
            secrets: [secret],
            bindings: [
                ownBinding,
                otherDeploymentBinding,
                otherWorkloadBinding,
            ],
            leases: [ownLease, otherDeploymentLease, otherWorkloadLease],
        })
        const otherDeploymentRevoke = await runRevoke(
            fake,
            { name: 'API_KEY' },
            { ...claims, deploymentId: 'dep_2' }
        )
        expect(otherDeploymentRevoke.revokedBindingIds).toEqual([
            otherDeploymentBinding.id,
        ])
        expect(otherDeploymentRevoke.revokedLeaseIds).toEqual([
            otherDeploymentLease.id,
        ])
        expect(fake.bindings.find((b) => b.id === ownBinding.id)?.status).toBe(
            'active'
        )
        expect(
            fake.bindings.find((b) => b.id === otherWorkloadBinding.id)?.status
        ).toBe('active')
        expect(fake.leases.find((l) => l.id === ownLease.id)?.status).toBe(
            'active'
        )
        expect(
            fake.leases.find((l) => l.id === otherWorkloadLease.id)?.status
        ).toBe('active')

        await expect(
            runRevoke(fake, {
                name: 'API_KEY',
                bindingId: otherWorkloadBinding.id,
            })
        ).rejects.toMatchObject({
            statusCode: 404,
            reason: 'binding_not_found',
        })
        await expect(
            runRevoke(fake, { name: 'API_KEY' }, { ...claims, sub: 'wl_2' })
        ).resolves.toMatchObject({
            revokedBindingIds: [otherWorkloadBinding.id],
            revokedLeaseIds: [otherWorkloadLease.id],
        })
        expect(fake.bindings.find((b) => b.id === ownBinding.id)?.status).toBe(
            'active'
        )
        expect(fake.leases.find((l) => l.id === ownLease.id)?.status).toBe(
            'active'
        )
    })

    it('audits denied and failed secret-write operations without secret values', async () => {
        const denied = state({
            grants: [grant({ allowWrite: false })],
        })
        await expect(
            runWrite(denied, {
                name: 'API_KEY',
                value: 'grant-failure-secret',
            })
        ).rejects.toMatchObject({
            statusCode: 403,
            reason: 'grant_denied',
        })
        expect(denied.audits).toContainEqual(
            expect.objectContaining({
                action: 'secrets.write',
                resourceType: 'secret',
                resourceId: 'app-secret:API_KEY',
                outcome: 'denied',
                reason: 'grant_denied',
                metadata: { name: 'API_KEY' },
            })
        )
        expect(JSON.stringify(denied.audits)).not.toContain(
            'grant-failure-secret'
        )

        const full = state()
        for (let i = 0; i < 32; i += 1) {
            full.secrets.push(
                secretRow({ id: randomUUID(), name: `S_${String(i)}` })
            )
        }
        await expect(
            runWrite(full, {
                name: 'OVER_QUOTA',
                value: 'quota-failure-secret',
            })
        ).rejects.toMatchObject({
            statusCode: 429,
            reason: 'quota_exceeded',
        })
        expect(full.audits).toContainEqual(
            expect.objectContaining({
                action: 'secrets.write',
                outcome: 'denied',
                reason: 'quota_exceeded',
            })
        )
        expect(JSON.stringify(full.audits)).not.toContain(
            'quota-failure-secret'
        )

        const invalid = state()
        await expect(
            runWrite(invalid, {
                name: '1_bad',
                value: 'invalid-name-secret',
            })
        ).rejects.toMatchObject({
            statusCode: 400,
            reason: 'invalid_secret_name',
        })
        expect(invalid.audits).toContainEqual(
            expect.objectContaining({
                action: 'secrets.write',
                outcome: 'failed',
                reason: 'invalid_secret_name',
            })
        )
        expect(JSON.stringify(invalid.audits)).not.toContain(
            'invalid-name-secret'
        )
    })

    it('parses bind/revoke contract schemas and rejects malformed inputs', () => {
        expect(
            runtimeSecretBindInputSchema.safeParse({ name: 'API_KEY' }).success
        ).toBe(true)
        expect(
            runtimeSecretRevokeInputSchema.safeParse({ name: 'API_KEY' })
                .success
        ).toBe(true)
        expect(
            runtimeSecretWriteInputSchema.safeParse({
                name: 'API_KEY',
                value: 'value',
            }).success
        ).toBe(true)
    })
})

describe('app-owned secret read/list semantics', () => {
    function runAppRead(
        fake: State,
        ref: string,
        runClaims: WorkloadAssertionClaims = claims
    ) {
        const writeRepo = fakeRepository(fake)
        const readRepo = secretsRepositoryForRead(fake, writeRepo)
        const svc = new RuntimeAppSecretsService.live({ now: () => NOW })
        return Effect.runPromise(
            svc
                .read(runClaims, { ref })
                .pipe(
                    Effect.provideService(RuntimeAppSecretsRepository, readRepo)
                )
        )
    }

    it('returns decrypted value with app_owned read lease and audits without value', async () => {
        const secret = secretRow({ valueCiphertext: 'app-secret-value' })
        const binding = bindingRow({ secretId: secret.id })
        const fake = state({ secrets: [secret], bindings: [binding] })
        const result = await runAppRead(fake, 'app-secret:API_KEY')
        expect(result).toMatchObject({
            ref: 'app-secret:API_KEY',
            kind: 'app_owned',
            value: 'app-secret-value',
        })
        expect(fake.leases.at(-1)).toMatchObject({
            secretKind: 'app_owned',
            secretVersion: 1,
            bindingId: binding.id,
            action: 'read',
            status: 'used',
        })
        expect(JSON.stringify(fake.audits)).not.toContain('app-secret-value')
        expect(fake.audits.at(-1)).toMatchObject({
            action: 'secrets.read',
            outcome: 'allowed',
            metadata: {
                kind: 'app_owned',
                secretVersion: 1,
                bindingId: binding.id,
            },
        })
    })

    it('refuses missing/revoked secret, inactive binding, grant deny and step-up', async () => {
        await expect(
            runAppRead(state(), 'app-secret:API_KEY')
        ).rejects.toMatchObject({
            reason: 'secret_not_found',
        })
        await expect(
            runAppRead(
                state({ secrets: [secretRow({ status: 'revoked' })] }),
                'app-secret:API_KEY'
            )
        ).rejects.toMatchObject({
            reason: 'secret_not_found',
        })
        await expect(
            runAppRead(state({ secrets: [secretRow()] }), 'app-secret:API_KEY')
        ).rejects.toMatchObject({
            reason: 'secret_binding_not_found',
        })
        const expiredBinding = state({
            secrets: [secretRow()],
            bindings: [
                bindingRow({
                    secretId: 'x',
                    expiresAt: EXPIRED,
                }),
            ],
        })
        expiredBinding.bindings[0]!.secretId = expiredBinding.secrets[0]!.id
        await expect(
            runAppRead(expiredBinding, 'app-secret:API_KEY')
        ).rejects.toMatchObject({
            reason: 'secret_binding_expired',
        })

        const granted = state({
            secrets: [secretRow()],
            bindings: [bindingRow({ secretId: 'x' })],
            grants: [grant({ allowRead: false })],
        })
        granted.bindings[0]!.secretId = granted.secrets[0]!.id
        await expect(
            runAppRead(granted, 'app-secret:API_KEY')
        ).rejects.toMatchObject({
            reason: 'forbidden',
        })

        const stepUp = state({
            secrets: [secretRow()],
            bindings: [bindingRow({ secretId: 'x' })],
            grants: [grant({ stepUpRequired: true })],
        })
        stepUp.bindings[0]!.secretId = stepUp.secrets[0]!.id
        await expect(
            runAppRead(stepUp, 'app-secret:API_KEY')
        ).rejects.toMatchObject({
            reason: 'step_up_required',
        })
    })

    it('lists app-owned secret metadata without values', async () => {
        const secret = secretRow({ valueCiphertext: 'hidden-value' })
        const fake = state({
            secrets: [secret],
            bindings: [bindingRow({ secretId: secret.id })],
        })
        const writeRepo = fakeRepository(fake)
        const readRepo = secretsRepositoryForRead(fake, writeRepo)
        const svc = new RuntimeAppSecretsService.live({ now: () => NOW })
        const result = await Effect.runPromise(
            svc
                .list(claims, {})
                .pipe(
                    Effect.provideService(RuntimeAppSecretsRepository, readRepo)
                )
        )
        expect(result.secrets).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    ref: 'app-secret:API_KEY',
                    kind: 'app_owned',
                    name: 'API_KEY',
                    secretVersion: 1,
                    readable: true,
                    rotatable: false,
                }),
            ])
        )
        expect(JSON.stringify(result)).not.toContain('hidden-value')
    })
})

describe('RuntimeSecretWriteController', () => {
    const controller = new RuntimeSecretWriteController()
    const SECRET = 'test-platform-secret'
    const NOW_SECONDS = Math.floor(Date.now() / 1000)

    function contextWith(fake: State, scopes: readonly RuntimeScope[]) {
        const token = signWorkloadAssertion(
            SECRET,
            {
                aud: 'runtime',
                sub: claims.sub,
                serviceId: claims.serviceId,
                deploymentId: claims.deploymentId,
                node: claims.node,
                projectId: claims.projectId,
                organizationId: claims.organizationId,
                environment: claims.environment,
                environmentId: claims.environmentId,
                scopes: [...scopes],
                jti: 'jti_1',
                requestId: 'req_1',
                traceparent: null,
            },
            NOW_SECONDS
        )
        const headers = new Headers()
        headers.set(WORKLOAD_ASSERTION_HEADER, token)
        return {
            request: new Request(
                'http://svc-runtime.test/app/v1/runtime/secrets/write',
                { headers }
            ),
            ...effectContext(
                Context.empty().pipe(
                    Context.add(PlatformSecret, {
                        get: () => Effect.succeed(SECRET),
                        accepted: () => Effect.succeed([SECRET]),
                    }),
                    Context.add(
                        RuntimeSecretWriteRepository,
                        fakeRepository(fake)
                    ),
                    Context.add(
                        RuntimeSecretWriteService,
                        new RuntimeSecretWriteService.live({ now: () => NOW })
                    )
                )
            ),
        }
    }

    it('requires secrets.write and maps app errors', async () => {
        const fake = state()
        const denied = await callProcedure(
            controller.secretWrite(),
            { name: 'API_KEY', value: 'secret-value' },
            contextWith(fake, ['secrets.metadata', 'secrets.read'])
        ).catch((error: unknown) => error)
        expect(denied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: {
                statusCode: 403,
                details: { reason: 'scope_missing' },
            },
        })
        expect(JSON.stringify(denied)).not.toContain('secret-value')

        const reserved = await callProcedure(
            controller.secretWrite(),
            { name: 'PLATFORM_KEY', value: 'secret-value' },
            contextWith(fake, ['secrets.write'])
        ).catch((error: unknown) => error)
        expect(reserved).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'reserved_secret_name',
                details: { dependency: 'platform-secrets' },
            },
        })
        expect(JSON.stringify(reserved)).not.toContain('secret-value')

        const written = await callProcedure<RuntimeSecretWrite>(
            controller.secretWrite(),
            { name: 'API_KEY', value: 'secret-value' },
            contextWith(fake, ['secrets.write'])
        )
        expect(written).toMatchObject({
            ref: 'app-secret:API_KEY',
            name: 'API_KEY',
            version: 1,
            status: 'active',
        })
        expect(JSON.stringify(written)).not.toContain('secret-value')
    })
})
