import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type {
    RuntimeSecretReadInput,
    RuntimeSecretRotateInput,
    RuntimeSecretsListQuery,
    WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import type { RuntimeAppAuditEventInsert } from '@deployer/schema/global/runtime/runtime-app-audit'
import type {
    RuntimeAppSecretGrantRow,
    RuntimeAppSecretLeaseInsert,
    RuntimeAppSecretLeaseRow,
} from '@deployer/schema/global/runtime/runtime-app-secrets'

import { registerExternalSecretProviders } from '../secrets-providers/external-secret-reference'

import {
    RuntimeAppSecretsRepository,
    type RuntimeAppSecretsRepositoryShape,
    type RuntimeSecretEnvironmentVariableRow,
    type RuntimeSecretReferenceBindingRow,
    type RuntimeSecretRotateVariableInput,
} from './runtime-app.secrets.repository'
import { assertNoSecretValue } from './runtime-app.secrets.rules'
import {
    RuntimeAppSecretsConflictError,
    RuntimeAppSecretsForbiddenError,
    RuntimeAppSecretsNotFoundError,
    RuntimeAppSecretsPreconditionError,
    RuntimeAppSecretsService,
    RuntimeAppSecretsUnavailableError,
} from './runtime-app.secrets.service'

const NOW = new Date('2026-01-02T00:00:00.000Z')
const EXPIRES = new Date('2026-01-02T00:05:00.000Z')

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'runtime',
    sub: 'wl_secret_1',
    serviceId: '00000000-0000-4000-8000-000000000003',
    deploymentId: 'dep_secret_1',
    node: 'node_a',
    projectId: '00000000-0000-4000-8000-000000000001',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environment: 'production',
    environmentId: '00000000-0000-4000-8000-000000000002',
    scopes: ['secrets.metadata', 'secrets.read', 'secrets.rotate'],
    act: 'node-agent',
    jti: 'jti_secret_1',
    requestId: 'req_secret_1',
    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    iat: 1_800_000_000,
    exp: 1_800_000_060,
}

type FakeState = {
    envRows: RuntimeSecretEnvironmentVariableRow[]
    serviceMap: Record<string, string> | null
    bindings: RuntimeSecretReferenceBindingRow[]
    grants: RuntimeAppSecretGrantRow[]
    leases: RuntimeAppSecretLeaseRow[]
    audits: RuntimeAppAuditEventInsert[]
    rotationCalls: RuntimeSecretRotateVariableInput[]
    conflictOnRotate?: boolean
    failEnvRows?: boolean
    failAudit?: boolean
}

function state(overrides: Partial<FakeState> = {}): FakeState {
    return {
        envRows: [],
        serviceMap: null,
        bindings: [],
        grants: [],
        leases: [],
        audits: [],
        rotationCalls: [],
        ...overrides,
    }
}

function envRow(
    overrides: Partial<RuntimeSecretEnvironmentVariableRow> = {}
): RuntimeSecretEnvironmentVariableRow {
    return {
        id: randomUUID(),
        serviceId: null,
        key: 'DATABASE_URL',
        value: 'db-secret-value',
        isSecret: true,
        isDynamic: false,
        template: null,
        secretVersion: 1,
        previousVersion: null,
        rotatedAt: null,
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        ...overrides,
    }
}

function bindingRow(
    overrides: Partial<RuntimeSecretReferenceBindingRow> = {}
): RuntimeSecretReferenceBindingRow {
    return {
        id: randomUUID(),
        name: 'API_KEY',
        variableId: '00000000-0000-4000-8000-0000000000a2',
        variableKey: 'API_KEY',
        value: 'binding-secret-value',
        variableServiceId: null,
        isSecret: true,
        secretVersion: 1,
        rotatedAt: null,
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        isDynamic: false,
        template: null,
        organizationId: claims.organizationId,
        environmentId: claims.environmentId,
        projectId: claims.projectId,
        ...overrides,
    }
}

function grantRow(
    overrides: Partial<RuntimeAppSecretGrantRow> = {}
): RuntimeAppSecretGrantRow {
    return {
        id: randomUUID(),
        organizationId: claims.organizationId,
        projectId: null,
        environmentId: null,
        serviceId: null,
        secretRef: 'secret:API_KEY',
        allowRead: true,
        allowRotate: true,
        allowWrite: false,
        stepUpRequired: false,
        deploymentId: null,
        pathPrefix: null,
        expiresAt: null,
        revokedAt: null,
        rotationIntervalSeconds: null,
        revision: 1,
        createdBy: null,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function leaseRow(
    overrides: Partial<RuntimeAppSecretLeaseRow> = {}
): RuntimeAppSecretLeaseRow {
    return {
        id: randomUUID(),
        organizationId: claims.organizationId,
        projectId: claims.projectId,
        environmentId: claims.environmentId,
        environment: claims.environment,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        workloadId: claims.sub,
        secretRef: 'env:DATABASE_URL',
        secretKind: 'environment_variable',
        secretVersion: null,
        bindingId: null,
        action: 'read',
        status: 'active',
        issuedAt: new Date('2026-01-01T23:00:00.000Z'),
        expiresAt: new Date('2026-01-01T23:05:00.000Z'),
        revokedAt: null,
        usedAt: null,
        reason: null,
        metadata: null,
        createdAt: new Date('2026-01-01T23:00:00.000Z'),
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

function createFakeRepository(
    fake: FakeState
): RuntimeAppSecretsRepositoryShape {
    const repository: RuntimeAppSecretsRepositoryShape = {
        environmentVariableRows: () => {
            if (fake.failEnvRows === true) {
                return Promise.reject(new Error('database unavailable'))
            }
            return Promise.resolve(fake.envRows)
        },
        serviceEnvironmentMap: () => Promise.resolve(fake.serviceMap),
        secretReferenceBindings: () => Promise.resolve(fake.bindings),
        secretGrants: (_claims, ref) =>
            Promise.resolve(
                fake.grants.filter(
                    (grant) =>
                        grant.organizationId === claims.organizationId &&
                        grant.secretRef === ref &&
                        (grant.projectId === null ||
                            grant.projectId === claims.projectId) &&
                        (grant.environmentId === null ||
                            grant.environmentId === claims.environmentId) &&
                        (grant.serviceId === null ||
                            grant.serviceId === claims.serviceId)
                )
            ),
        insertLease: (input) => {
            const row = leaseFromInsert(input)
            fake.leases.push(row)
            return Promise.resolve(row)
        },
        revokeActiveLeases: (input) => {
            const revoked: string[] = []
            fake.leases = fake.leases.map((lease) => {
                if (
                    lease.status !== 'active' ||
                    lease.organizationId !== input.claims.organizationId ||
                    lease.serviceId !== input.claims.serviceId ||
                    lease.deploymentId !== input.claims.deploymentId ||
                    lease.workloadId !== input.claims.sub ||
                    lease.secretRef !== input.ref ||
                    (input.action !== undefined &&
                        lease.action !== input.action)
                ) {
                    return lease
                }
                revoked.push(lease.id)
                return { ...lease, status: 'revoked', revokedAt: input.now }
            })
            return Promise.resolve(revoked)
        },
        markLeaseUsed: (id, now) => {
            fake.leases = fake.leases.map((lease) =>
                lease.id === id
                    ? { ...lease, status: 'used', usedAt: now }
                    : lease
            )
            return Promise.resolve()
        },
        updateLeaseStatus: (id, status, patch = {}) => {
            fake.leases = fake.leases.map((lease) =>
                lease.id === id ? { ...lease, status, ...patch } : lease
            )
            return Promise.resolve()
        },
        recordAudit: (event) => {
            if (fake.failAudit === true) {
                return Promise.reject(new Error('audit unavailable'))
            }
            fake.audits.push(event)
            return Promise.resolve()
        },
        rotateEnvironmentVariable: (input) => {
            fake.rotationCalls.push(input)
            if (fake.conflictOnRotate === true) return Promise.resolve(null)
            const env = fake.envRows.find((row) => row.id === input.id)
            const binding = fake.bindings.find(
                (row) => row.variableId === input.id
            )
            if (env === undefined && binding === undefined)
                return Promise.resolve(null)
            if (
                env !== undefined &&
                env.secretVersion !== input.expectedVersion
            ) {
                return Promise.resolve(null)
            }
            if (
                env === undefined &&
                binding !== undefined &&
                binding.secretVersion !== input.expectedVersion
            ) {
                return Promise.resolve(null)
            }
            const nextVersion = input.expectedVersion + 1
            if (env !== undefined) {
                fake.envRows = fake.envRows.map((row) =>
                    row.id === input.id
                        ? {
                              ...row,
                              value: input.newValue,
                              secretVersion: nextVersion,
                              rotatedAt: input.now,
                              updatedAt: input.now,
                          }
                        : row
                )
            }
            if (binding !== undefined) {
                fake.bindings = fake.bindings.map((row) =>
                    row.variableId === input.id
                        ? {
                              ...row,
                              value: input.newValue,
                              secretVersion: nextVersion,
                              rotatedAt: input.now,
                              updatedAt: input.now,
                          }
                        : row
                )
            }
            return Promise.resolve({
                id: input.id,
                secretVersion: nextVersion,
            })
        },
    }
    return repository
}

function service() {
    return new RuntimeAppSecretsService.live({ now: () => NOW })
}

async function runList(
    fake: FakeState,
    query: RuntimeSecretsListQuery = {},
    runClaims: WorkloadAssertionClaims = claims
) {
    return Effect.runPromise(
        service()
            .list(runClaims, query)
            .pipe(
                Effect.provideService(
                    RuntimeAppSecretsRepository,
                    createFakeRepository(fake)
                )
            )
    )
}

async function runRead(
    fake: FakeState,
    input: RuntimeSecretReadInput,
    runClaims: WorkloadAssertionClaims = claims
) {
    return Effect.runPromise(
        service()
            .read(runClaims, input)
            .pipe(
                Effect.provideService(
                    RuntimeAppSecretsRepository,
                    createFakeRepository(fake)
                )
            )
    )
}

async function runRotate(
    fake: FakeState,
    input: RuntimeSecretRotateInput,
    runClaims: WorkloadAssertionClaims = claims
) {
    return Effect.runPromise(
        service()
            .rotate(runClaims, input)
            .pipe(
                Effect.provideService(
                    RuntimeAppSecretsRepository,
                    createFakeRepository(fake)
                )
            )
    )
}

afterEach(() => {
    registerExternalSecretProviders([])
})

describe('runtime-app secrets service', () => {
    it('lists scoped metadata without any secret values', async () => {
        const older = new Date('2026-01-01T00:00:00.000Z')
        const newer = new Date('2026-01-01T01:00:00.000Z')
        const fake = state({
            envRows: [
                envRow({
                    key: 'DATABASE_URL',
                    value: 'env-shadowed-secret',
                    updatedAt: older,
                }),
                envRow({
                    key: 'DATABASE_URL',
                    value: 'service-secret-value',
                    serviceId: claims.serviceId,
                    secretVersion: 2,
                    updatedAt: newer,
                }),
                envRow({
                    key: 'API_TOKEN',
                    value: 'token-secret-value',
                    updatedAt: older,
                }),
                envRow({
                    key: 'SIBLING',
                    value: 'sibling-secret-value',
                    serviceId: '00000000-0000-4000-8000-000000000099',
                }),
                envRow({
                    key: 'PREVIEW_ROW',
                    value: 'preview-secret-value',
                    isPreview: true,
                }),
                envRow({
                    key: 'WRONG_ORG',
                    value: 'wrong-org-secret-value',
                    organizationId: 'other-org',
                }),
                envRow({
                    key: 'WRONG_ENV',
                    value: 'wrong-env-secret-value',
                    environmentId: '00000000-0000-4000-8000-000000000088',
                }),
                envRow({
                    key: 'EXTERNAL_REF',
                    value: 'vault://secret/prod/db#password',
                    updatedAt: older,
                }),
                envRow({
                    key: 'PLATFORM_BINDING',
                    value: 'platform-secret:BILLING_KEY',
                    updatedAt: older,
                }),
            ],
            serviceMap: {
                LEGACY_EXTERNAL: 'infisical://prod/API_KEY',
            },
            bindings: [bindingRow()],
        })

        const result = await runList(fake)
        expect(result).toMatchObject({
            serviceId: claims.serviceId,
            deploymentId: claims.deploymentId,
            environment: claims.environment,
            generatedAt: NOW.toISOString(),
        })

        const refs = result.secrets.map((entry) => entry.ref)
        expect(refs).toEqual(
            [
                'env:API_TOKEN',
                'env:DATABASE_URL',
                'env:PLATFORM_BINDING',
                'infisical://prod/API_KEY',
                'secret:API_KEY',
                'vault://secret/prod/db#password',
            ].sort()
        )
        expect(refs).not.toContain('env:SIBLING')
        expect(refs).not.toContain('env:PREVIEW_ROW')
        expect(refs).not.toContain('env:WRONG_ORG')
        expect(refs).not.toContain('env:WRONG_ENV')

        expect(
            result.secrets.find((entry) => entry.ref === 'env:DATABASE_URL')
        ).toMatchObject({
            kind: 'environment_variable',
            key: 'DATABASE_URL',
            name: null,
            scope: 'service',
            isSecret: true,
            secretVersion: 2,
            rotatedAt: null,
            updatedAt: newer.toISOString(),
            readable: true,
            rotatable: true,
            refusal: null,
        })
        expect(
            result.secrets.find((entry) => entry.ref === 'secret:API_KEY')
        ).toMatchObject({
            kind: 'secret_reference',
            key: 'API_KEY',
            name: 'API_KEY',
            scope: 'project_secret',
            isSecret: true,
            secretVersion: 1,
            readable: true,
            rotatable: true,
            refusal: null,
        })
        expect(
            result.secrets.find(
                (entry) => entry.ref === 'vault://secret/prod/db#password'
            )
        ).toMatchObject({
            kind: 'external_provider',
            key: 'EXTERNAL_REF',
            name: null,
            scope: 'environment',
            readable: true,
            rotatable: false,
            refusal: {
                code: 'unsupported',
                dependency: 'vault',
                manualPath: 'Rotate the value in the external secrets provider',
            },
        })
        expect(
            result.secrets.find((entry) => entry.ref === 'env:PLATFORM_BINDING')
        ).toMatchObject({
            kind: 'platform_secret',
            key: 'PLATFORM_BINDING',
            readable: false,
            rotatable: false,
            refusal: {
                code: 'platform_secret_binding',
                reason: 'Platform secret bindings are managed by the operator secrets store; use the operator secret workflow',
                dependency: 'platform-secrets',
                manualPath: 'Operator settings → Secrets',
            },
        })

        const serialized = JSON.stringify(result)
        for (const value of [
            'env-shadowed-secret',
            'service-secret-value',
            'token-secret-value',
            'binding-secret-value',
            'sibling-secret-value',
            'preview-secret-value',
        ]) {
            expect(serialized).not.toContain(value)
        }
    })

    it('applies read and rotate grants to metadata', async () => {
        const fake = state({
            envRows: [envRow({ key: 'DATABASE_URL' })],
            bindings: [bindingRow()],
            grants: [
                grantRow({
                    secretRef: 'env:DATABASE_URL',
                    allowRead: false,
                    allowRotate: true,
                }),
                grantRow({
                    secretRef: 'secret:API_KEY',
                    allowRead: true,
                    allowRotate: false,
                    stepUpRequired: true,
                }),
            ],
        })
        const result = await runList(fake)
        expect(
            result.secrets.find((entry) => entry.ref === 'env:DATABASE_URL')
        ).toMatchObject({
            readable: false,
            rotatable: true,
            refusal: {
                code: 'forbidden',
                reason: 'Workload grant does not allow reading this secret',
                dependency: null,
                manualPath: null,
            },
        })
        expect(
            result.secrets.find((entry) => entry.ref === 'secret:API_KEY')
        ).toMatchObject({
            readable: true,
            rotatable: false,
            refusal: {
                code: 'forbidden',
                reason: 'Workload grant does not allow rotating this secret',
                dependency: null,
                manualPath: null,
            },
        })
    })

    it('forbids includeValues on list', async () => {
        const fake = state({ envRows: [envRow()] })
        await expect(
            runList(fake, { includeValues: true })
        ).rejects.toMatchObject({
            name: 'RuntimeAppSecretsForbiddenError',
            reason: 'bulk_read_forbidden',
            message: 'Bulk secret value reads are not allowed',
        })
        expect(fake.audits).toHaveLength(1)
        expect(fake.audits[0]).toMatchObject({
            action: 'secrets.list',
            outcome: 'denied',
            reason: 'bulk_read_forbidden',
        })
    })

    it('reads an environment value with a used lease and value-free audit', async () => {
        const prior = leaseRow({ id: '00000000-0000-4000-8000-0000000000b1' })
        const fake = state({
            envRows: [
                envRow({
                    id: 'var-db',
                    key: 'DATABASE_URL',
                    value: 'db-secret-value',
                }),
            ],
            leases: [prior],
        })
        const result = await runRead(fake, { ref: 'env:DATABASE_URL' })
        expect(result).toMatchObject({
            ref: 'env:DATABASE_URL',
            kind: 'environment_variable',
            value: 'db-secret-value',
            revealedAt: NOW.toISOString(),
            lease: {
                action: 'read',
                status: 'used',
                issuedAt: NOW.toISOString(),
                expiresAt: EXPIRES.toISOString(),
                revokedAt: null,
                usedAt: NOW.toISOString(),
            },
        })
        expect(result.lease.id).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
        )
        expect(fake.leases[0]).toMatchObject({
            status: 'revoked',
            revokedAt: NOW,
        })
        expect(fake.leases[1]).toMatchObject({
            id: result.lease.id,
            action: 'read',
            status: 'used',
            secretRef: 'env:DATABASE_URL',
            secretKind: 'environment_variable',
            workloadId: claims.sub,
            metadata: null,
            usedAt: NOW,
        })
        expect(fake.audits).toHaveLength(1)
        expect(fake.audits[0]).toMatchObject({
            action: 'secrets.read',
            outcome: 'allowed',
            resourceType: 'secret',
            resourceId: 'env:DATABASE_URL',
            leaseId: result.lease.id,
            reason: null,
            metadata: null,
        })
        assertNoSecretValue(fake.audits, ['db-secret-value'])
        assertNoSecretValue(fake.leases, ['db-secret-value'])
    })

    it('reads a named secret reference', async () => {
        const fake = state({ bindings: [bindingRow()] })
        const result = await runRead(fake, { ref: 'secret:API_KEY' })
        expect(result).toMatchObject({
            ref: 'secret:API_KEY',
            kind: 'secret_reference',
            value: 'binding-secret-value',
        })
        expect(fake.leases[0]).toMatchObject({
            secretRef: 'secret:API_KEY',
            secretKind: 'secret_reference',
            status: 'used',
        })
        assertNoSecretValue(fake.audits, ['binding-secret-value'])
    })

    it('reads an external provider secret through the installed provider', async () => {
        const resolve = vi.fn(() => Promise.resolve('vault-secret-value'))
        registerExternalSecretProviders([{ provider: 'vault', resolve }])
        const fake = state({
            envRows: [
                envRow({
                    key: 'EXTERNAL_REF',
                    value: 'vault://secret/prod/db#password',
                }),
            ],
        })
        const result = await runRead(fake, {
            ref: 'vault://secret/prod/db#password',
        })
        expect(result).toMatchObject({
            ref: 'vault://secret/prod/db#password',
            kind: 'external_provider',
            value: 'vault-secret-value',
        })
        expect(resolve).toHaveBeenCalledWith({
            provider: 'vault',
            mount: 'secret',
            path: 'prod/db',
            key: 'password',
        })
        expect(fake.leases[0]).toMatchObject({
            secretKind: 'external_provider',
            status: 'used',
        })
        assertNoSecretValue(fake.audits, ['vault-secret-value'])
        assertNoSecretValue(fake.leases, ['vault-secret-value'])
    })

    it('maps missing, null or throwing external providers to provider_unavailable', async () => {
        const external = envRow({
            key: 'EXTERNAL_REF',
            value: 'vault://secret/prod/db#password',
        })

        for (const providers of [
            [],
            [
                {
                    provider: 'vault' as const,
                    resolve: () => Promise.resolve(null),
                },
            ],
            [
                {
                    provider: 'vault' as const,
                    resolve: () =>
                        Promise.reject(
                            new Error('provider leaked vault-secret-value')
                        ),
                },
            ],
        ]) {
            registerExternalSecretProviders(providers)
            const fake = state({ envRows: [external] })
            const error = await runRead(fake, {
                ref: 'vault://secret/prod/db#password',
            }).catch((cause: unknown) => cause)
            expect(error).toBeInstanceOf(RuntimeAppSecretsUnavailableError)
            expect(error).toMatchObject({
                reason: 'provider_unavailable',
                details: {
                    dependency: 'vault',
                    manualPath: 'Configure and enable the provider, then retry',
                },
            })
            expect(JSON.stringify(error)).not.toContain('vault-secret-value')
            expect(fake.audits[0]).toMatchObject({
                action: 'secrets.read',
                outcome: 'failed',
                reason: 'provider_unavailable',
                resourceId: 'vault://secret/prod/db#password',
            })
            assertNoSecretValue(fake.audits, ['vault-secret-value'])
        }
    })

    it('refuses platform bindings for read and rotate with audit', async () => {
        const fake = state({
            envRows: [
                envRow({
                    key: 'PLATFORM_BINDING',
                    value: 'platform-secret:BILLING_KEY',
                }),
            ],
        })
        for (const ref of [
            'env:PLATFORM_BINDING',
            'platform-secret:BILLING_KEY',
        ]) {
            fake.audits = []
            const error = await runRead(fake, { ref }).catch(
                (cause: unknown) => cause
            )
            expect(error).toBeInstanceOf(RuntimeAppSecretsPreconditionError)
            expect(error).toMatchObject({
                reason: 'platform_secret_binding',
                details: { dependency: 'platform-secrets' },
            })
            expect(fake.audits[0]).toMatchObject({
                action: 'secrets.read',
                outcome: 'denied',
                reason: 'platform_secret_binding',
            })
        }
        expect(fake.leases).toHaveLength(0)
    })

    it('refuses step-up grants on read with denied audit', async () => {
        const fake = state({
            bindings: [bindingRow()],
            grants: [
                grantRow({
                    secretRef: 'secret:API_KEY',
                    stepUpRequired: true,
                }),
            ],
        })
        const error = await runRead(fake, { ref: 'secret:API_KEY' }).catch(
            (cause: unknown) => cause
        )
        expect(error).toBeInstanceOf(RuntimeAppSecretsPreconditionError)
        expect(error).toMatchObject({
            reason: 'step_up_required',
            details: { dependency: 'identity-step-up' },
        })
        expect(fake.audits[0]).toMatchObject({
            action: 'secrets.read',
            outcome: 'denied',
            reason: 'step_up_required',
            resourceId: 'secret:API_KEY',
        })
        expect(fake.leases).toHaveLength(0)
    })

    it('hides unowned, other-service, other-org and other-env refs behind 404', async () => {
        const fake = state({
            envRows: [
                envRow({
                    key: 'SIBLING',
                    value: 'sibling-secret',
                    serviceId: '00000000-0000-4000-8000-000000000099',
                }),
                envRow({
                    key: 'WRONG_ORG',
                    value: 'wrong-org-secret',
                    organizationId: 'other-org',
                }),
                envRow({
                    key: 'WRONG_ENV',
                    value: 'wrong-env-secret',
                    environmentId: '00000000-0000-4000-8000-000000000088',
                }),
            ],
        })
        for (const ref of ['env:SIBLING', 'env:WRONG_ORG', 'env:WRONG_ENV']) {
            fake.audits = []
            const error = await runRead(fake, { ref }).catch(
                (cause: unknown) => cause
            )
            expect(error).toBeInstanceOf(RuntimeAppSecretsNotFoundError)
            expect(error).toMatchObject({ reason: 'secret_not_found' })
            expect(fake.audits[0]).toMatchObject({
                outcome: 'failed',
                reason: 'secret_not_found',
                resourceId: ref,
            })
        }
    })

    it('forbids bulk reads and rejects missing refs', async () => {
        const fake = state({ envRows: [envRow()] })
        await expect(
            runRead(fake, {
                refs: ['env:DATABASE_URL', 'secret:API_KEY'],
            })
        ).rejects.toMatchObject({
            name: 'RuntimeAppSecretsForbiddenError',
            reason: 'bulk_read_forbidden',
        })
        await expect(runRead(fake, {})).rejects.toMatchObject({
            name: 'RuntimeAppSecretsInvalidArgumentError',
            reason: 'invalid_secret_ref',
        })
    })

    it('rotates an environment variable, revokes prior leases and returns no value', async () => {
        const prior = leaseRow({
            id: '00000000-0000-4000-8000-0000000000c1',
            status: 'active',
        })
        const fake = state({
            envRows: [
                envRow({
                    id: 'var-db',
                    key: 'DATABASE_URL',
                    value: 'old-db-secret',
                    secretVersion: 1,
                }),
            ],
            leases: [prior],
        })
        const result = await runRotate(fake, { ref: 'env:DATABASE_URL' })
        const newValue = fake.rotationCalls[0]?.newValue ?? ''
        expect(newValue).not.toBe('')
        expect(newValue).not.toBe('old-db-secret')
        expect(newValue).toMatch(/^[A-Za-z0-9_-]+$/)
        expect(fake.rotationCalls[0]).toMatchObject({
            id: 'var-db',
            expectedVersion: 1,
            previousValue: 'old-db-secret',
            now: NOW,
        })
        expect(result).toMatchObject({
            ref: 'env:DATABASE_URL',
            kind: 'environment_variable',
            rotated: true,
            secretVersion: 2,
            rotatedAt: NOW.toISOString(),
            revokedLeaseIds: [prior.id],
            lease: {
                action: 'rotate',
                status: 'active',
                issuedAt: NOW.toISOString(),
                expiresAt: EXPIRES.toISOString(),
                revokedAt: null,
                usedAt: null,
            },
        })
        expect(JSON.stringify(result)).not.toContain(newValue)
        expect(JSON.stringify(result)).not.toContain('old-db-secret')
        expect(fake.envRows[0]).toMatchObject({
            id: 'var-db',
            value: newValue,
            secretVersion: 2,
            previousVersion: null,
            rotatedAt: NOW,
            updatedAt: NOW,
        })
        expect(fake.leases[0]).toMatchObject({
            id: prior.id,
            status: 'revoked',
            revokedAt: NOW,
        })
        expect(fake.leases[1]).toMatchObject({
            id: result.lease.id,
            action: 'rotate',
            status: 'active',
            secretKind: 'environment_variable',
            metadata: null,
        })
        expect(fake.audits.at(-1)).toMatchObject({
            action: 'secrets.rotate',
            outcome: 'allowed',
            resourceType: 'secret',
            resourceId: 'env:DATABASE_URL',
            leaseId: result.lease.id,
            metadata: { secretVersion: 2, kind: 'environment_variable' },
        })
        assertNoSecretValue(fake.audits, ['old-db-secret', newValue])
        assertNoSecretValue(fake.leases, ['old-db-secret', newValue])
    })

    it('rotates a named secret reference variable', async () => {
        const variableId = '00000000-0000-4000-8000-0000000000a2'
        const fake = state({
            envRows: [
                envRow({
                    id: variableId,
                    key: 'API_KEY',
                    value: 'old-binding-secret',
                    secretVersion: 1,
                }),
            ],
            bindings: [
                bindingRow({
                    variableId,
                    value: 'old-binding-secret',
                    secretVersion: 1,
                }),
            ],
        })
        const result = await runRotate(fake, { ref: 'secret:API_KEY' })
        const newValue = fake.rotationCalls[0]?.newValue ?? ''
        expect(result).toMatchObject({
            ref: 'secret:API_KEY',
            kind: 'secret_reference',
            rotated: true,
            secretVersion: 2,
        })
        expect(newValue).not.toBe('old-binding-secret')
        expect(fake.bindings[0]).toMatchObject({
            variableId,
            value: newValue,
            secretVersion: 2,
            rotatedAt: NOW,
            updatedAt: NOW,
        })
        expect(JSON.stringify(result)).not.toContain(newValue)
        assertNoSecretValue(fake.audits, ['old-binding-secret', newValue])
    })

    it('refuses dynamic, external and platform rotation and forbidden grants', async () => {
        const dynamicFake = state({
            envRows: [
                envRow({
                    key: 'DYNAMIC_VAR',
                    isDynamic: true,
                    template: '${secrets.OTHER}',
                }),
            ],
        })
        await expect(
            runRotate(dynamicFake, { ref: 'env:DYNAMIC_VAR' })
        ).rejects.toMatchObject({
            name: 'RuntimeAppSecretsPreconditionError',
            reason: 'unsupported',
        })
        expect(dynamicFake.audits[0]).toMatchObject({
            outcome: 'denied',
            reason: 'unsupported',
        })

        const externalFake = state({
            envRows: [
                envRow({
                    key: 'EXTERNAL_REF',
                    value: 'vault://secret/prod/db#password',
                }),
            ],
        })
        const externalError = await runRotate(externalFake, {
            ref: 'vault://secret/prod/db#password',
        }).catch((cause: unknown) => cause)
        expect(externalError).toBeInstanceOf(RuntimeAppSecretsPreconditionError)
        expect(externalError).toMatchObject({
            reason: 'unsupported',
            details: {
                dependency: 'vault',
                manualPath: 'Rotate in the external secrets provider',
            },
        })

        const platformFake = state({
            envRows: [
                envRow({
                    key: 'PLATFORM_BINDING',
                    value: 'platform://BILLING_KEY',
                }),
            ],
        })
        await expect(
            runRotate(platformFake, {
                ref: 'platform-secret:BILLING_KEY',
            })
        ).rejects.toMatchObject({
            name: 'RuntimeAppSecretsPreconditionError',
            reason: 'platform_secret_binding',
            details: {
                dependency: 'platform-secrets',
                manualPath: 'Operator settings → Secrets',
            },
        })

        const forbiddenFake = state({
            bindings: [bindingRow()],
            grants: [
                grantRow({
                    secretRef: 'secret:API_KEY',
                    allowRotate: false,
                }),
            ],
        })
        const forbiddenError = await runRotate(forbiddenFake, {
            ref: 'secret:API_KEY',
        }).catch((cause: unknown) => cause)
        expect(forbiddenError).toBeInstanceOf(RuntimeAppSecretsForbiddenError)
        expect(forbiddenError).toMatchObject({
            reason: 'forbidden',
            message: 'Workload grant does not allow rotating this secret',
        })
        expect(forbiddenFake.audits[0]).toMatchObject({
            outcome: 'denied',
            reason: 'forbidden',
        })
        expect(forbiddenFake.rotationCalls).toHaveLength(0)
    })

    it('maps rotation version conflicts to 409 and audits the failure', async () => {
        const fake = state({
            envRows: [envRow({ id: 'var-db', value: 'old-secret' })],
            conflictOnRotate: true,
        })
        const error = await runRotate(fake, {
            ref: 'env:DATABASE_URL',
        }).catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(RuntimeAppSecretsConflictError)
        expect(error).toMatchObject({ reason: 'rotation_conflict' })
        expect(fake.audits.at(-1)).toMatchObject({
            action: 'secrets.rotate',
            outcome: 'failed',
            reason: 'rotation_conflict',
            resourceId: 'env:DATABASE_URL',
        })
        expect(fake.leases).toHaveLength(0)
    })

    it('maps store failures to store_unavailable and fails closed on audit failure', async () => {
        const down = state({ failEnvRows: true })
        const storeError = await runList(down).catch((cause: unknown) => cause)
        expect(storeError).toBeInstanceOf(RuntimeAppSecretsUnavailableError)
        expect(storeError).toMatchObject({ reason: 'store_unavailable' })

        const noAudit = state({
            envRows: [envRow({ value: 'must-not-return' })],
            failAudit: true,
        })
        const auditError = await runRead(noAudit, {
            ref: 'env:DATABASE_URL',
        }).catch((cause: unknown) => cause)
        expect(auditError).toBeInstanceOf(RuntimeAppSecretsUnavailableError)
        expect(auditError).toMatchObject({ reason: 'audit_unavailable' })
        expect(JSON.stringify(auditError)).not.toContain('must-not-return')
    })
})
