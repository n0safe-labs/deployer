import '@orpc/effect/extensions/effect'

import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    WORKLOAD_ASSERTION_HEADER,
    signWorkloadAssertion,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'
import type { RuntimeAppAuditEventInsert } from '@deployer/schema/global/runtime/runtime-app-audit'
import type {
    RuntimeAppSecretGrantRow,
    RuntimeAppSecretLeaseInsert,
    RuntimeAppSecretLeaseRow,
} from '@deployer/schema/global/runtime/runtime-app-secrets'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeAppSecretsController } from './runtime-app.secrets.controller'
import {
    RuntimeAppSecretsRepository,
    type RuntimeAppSecretsRepositoryShape,
    type RuntimeSecretEnvironmentVariableRow,
    type RuntimeSecretReferenceBindingRow,
} from './runtime-app.secrets.repository'
import { RuntimeAppSecretsService } from './runtime-app.secrets.service'

const SECRET = 'test-platform-secret'
const NOW_SECONDS = Math.floor(Date.now() / 1000)
const NOW = new Date('2026-01-02T00:00:00.000Z')
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

const baseInput: WorkloadAssertionInput = {
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: 'svc_1',
    deploymentId: 'dep_1',
    node: 'node_a',
    projectId: 'prj_1',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environment: 'production',
    environmentId: '00000000-0000-4000-8000-000000000002',
    scopes: ['secrets.metadata', 'secrets.read', 'secrets.rotate'],
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: TRACEPARENT,
}

type FakeState = {
    envRows: RuntimeSecretEnvironmentVariableRow[]
    bindings: RuntimeSecretReferenceBindingRow[]
    leases: RuntimeAppSecretLeaseRow[]
    audits: RuntimeAppAuditEventInsert[]
    grants: RuntimeAppSecretGrantRow[]
}

function fakeState(overrides: Partial<FakeState> = {}): FakeState {
    return {
        envRows: [
            {
                id: 'var-db',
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
            },
        ],
        bindings: [
            {
                id: 'binding-1',
                name: 'API_KEY',
                variableId: 'var-api',
                variableKey: 'API_KEY',
                value: 'binding-secret-value',
                variableServiceId: null,
                isSecret: true,
                secretVersion: 1,
                rotatedAt: null,
                updatedAt: new Date('2026-01-01T00:00:00.000Z'),
                isDynamic: false,
                template: null,
                organizationId: baseInput.organizationId,
                environmentId: baseInput.environmentId,
                projectId: baseInput.projectId,
            },
        ],
        leases: [],
        audits: [],
        grants: [],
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

function fakeRepository(fake: FakeState): RuntimeAppSecretsRepositoryShape {
    return {
        environmentVariableRows: () => Promise.resolve(fake.envRows),
        serviceEnvironmentMap: () => Promise.resolve(null),
        secretReferenceBindings: () => Promise.resolve(fake.bindings),
        secretGrants: (_claims, ref) =>
            Promise.resolve(
                fake.grants.filter((grant) => grant.secretRef === ref)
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
                    lease.secretRef !== input.ref ||
                    lease.workloadId !== input.claims.sub ||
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
        markLeaseUsed: () => Promise.resolve(),
        updateLeaseStatus: () => Promise.resolve(),
        recordAudit: (event) => {
            fake.audits.push(event)
            return Promise.resolve()
        },
        rotateEnvironmentVariable: (input) => {
            const row = fake.envRows.find((entry) => entry.id === input.id)
            if (row === undefined) return Promise.resolve(null)
            if (row.secretVersion !== input.expectedVersion)
                return Promise.resolve(null)
            const secretVersion = input.expectedVersion + 1
            fake.envRows = fake.envRows.map((entry) =>
                entry.id === input.id
                    ? {
                          ...entry,
                          value: input.newValue,
                          secretVersion,
                          rotatedAt: input.now,
                          updatedAt: input.now,
                      }
                    : entry
            )
            return Promise.resolve({ id: input.id, secretVersion })
        },
    }
}

function token(overrides: Partial<WorkloadAssertionInput> = {}): string {
    return signWorkloadAssertion(
        SECRET,
        { ...baseInput, ...overrides },
        NOW_SECONDS
    )
}

function contextWith(options: {
    token: string
    repository: RuntimeAppSecretsRepositoryShape
}) {
    const headers = new Headers()
    headers.set(WORKLOAD_ASSERTION_HEADER, options.token)
    return {
        request: new Request('http://svc-runtime.test/app/v1/runtime/secrets', {
            headers,
        }),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PlatformSecret, {
                    get: () => Effect.succeed(SECRET),
                    accepted: () => Effect.succeed([SECRET]),
                }),
                Context.add(RuntimeAppSecretsRepository, options.repository),
                Context.add(
                    RuntimeAppSecretsService,
                    new RuntimeAppSecretsService.live({ now: () => NOW })
                )
            )
        ),
    }
}

const controller = new RuntimeAppSecretsController()

describe('RuntimeAppSecretsController', () => {
    it('enforces required scopes per route', async () => {
        const fake = fakeState()
        const repository = fakeRepository(fake)

        const listError = await callProcedure(
            controller.secrets(),
            { query: {} },
            contextWith({
                token: token({ scopes: ['identity'] }),
                repository,
            })
        ).catch((error: unknown) => error)
        expect(listError).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: {
                statusCode: 403,
                code: 'PERMISSION_DENIED',
                details: { reason: 'scope_missing' },
            },
        })
        expect(JSON.stringify(listError)).toContain('secrets.metadata')

        const readError = await callProcedure(
            controller.secretRead(),
            { ref: 'secret:API_KEY' },
            contextWith({
                token: token({
                    scopes: ['secrets.metadata', 'secrets.rotate'],
                }),
                repository,
            })
        ).catch((error: unknown) => error)
        expect(readError).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, details: { reason: 'scope_missing' } },
        })
        expect(JSON.stringify(readError)).toContain('secrets.read')

        const rotateError = await callProcedure(
            controller.secretRotate(),
            { ref: 'env:DATABASE_URL' },
            contextWith({
                token: token({ scopes: ['secrets.metadata', 'secrets.read'] }),
                repository,
            })
        ).catch((error: unknown) => error)
        expect(rotateError).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, details: { reason: 'scope_missing' } },
        })
        expect(JSON.stringify(rotateError)).toContain('secrets.rotate')
    })

    it('maps bulk reads to 403 PERMISSION_DENIED with request and trace ids', async () => {
        const repository = fakeRepository(fakeState())
        const listError = await callProcedure(
            controller.secrets(),
            { query: { includeValues: true } },
            contextWith({ token: token(), repository })
        ).catch((error: unknown) => error)
        expect(listError).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: {
                statusCode: 403,
                code: 'PERMISSION_DENIED',
                reason: 'bulk_read_forbidden',
                requestId: 'req_1',
                details: {
                    reason: 'bulk_read_forbidden',
                    traceparent: TRACEPARENT,
                },
            },
        })

        const readError = await callProcedure(
            controller.secretRead(),
            { refs: ['env:DATABASE_URL', 'secret:API_KEY'] },
            contextWith({ token: token(), repository })
        ).catch((error: unknown) => error)
        expect(readError).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: {
                statusCode: 403,
                reason: 'bulk_read_forbidden',
                details: { reason: 'bulk_read_forbidden' },
            },
        })
    })

    it('maps platform secret rotation to 412 FAILED_PRECONDITION', async () => {
        const fake = fakeState({
            envRows: [
                {
                    id: 'var-platform',
                    serviceId: null,
                    key: 'PLATFORM_BINDING',
                    value: 'platform-secret:BILLING_KEY',
                    isSecret: true,
                    isDynamic: false,
                    template: null,
                    secretVersion: 1,
                    previousVersion: null,
                    rotatedAt: null,
                    updatedAt: NOW,
                },
            ],
        })
        const error = await callProcedure(
            controller.secretRotate(),
            { ref: 'platform-secret:BILLING_KEY' },
            contextWith({
                token: token(),
                repository: fakeRepository(fake),
            })
        ).catch((cause: unknown) => cause)
        expect(error).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                code: 'FAILED_PRECONDITION',
                reason: 'platform_secret_binding',
                requestId: 'req_1',
                details: {
                    reason: 'platform_secret_binding',
                    dependency: 'platform-secrets',
                    manualPath: 'Operator settings → Secrets',
                    traceparent: TRACEPARENT,
                },
            },
        })
    })

    it('serves metadata, single read and rotate', async () => {
        const fake = fakeState()
        const repository = fakeRepository(fake)

        const list = await callProcedure<{
            serviceId: string
            deploymentId: string
            environment: string
            secrets: { ref: string }[]
        }>(
            controller.secrets(),
            { query: {} },
            contextWith({ token: token(), repository })
        )
        expect(list).toMatchObject({
            serviceId: baseInput.serviceId,
            deploymentId: baseInput.deploymentId,
            environment: baseInput.environment,
        })
        expect(list.secrets.map((entry) => entry.ref)).toEqual([
            'env:DATABASE_URL',
            'secret:API_KEY',
        ])
        expect(JSON.stringify(list)).not.toContain('db-secret-value')
        expect(JSON.stringify(list)).not.toContain('binding-secret-value')

        const read = await callProcedure<{
            ref: string
            kind: string
            value: string
            lease: { action: string; status: string }
        }>(
            controller.secretRead(),
            { ref: 'env:DATABASE_URL' },
            contextWith({ token: token(), repository })
        )
        expect(read).toMatchObject({
            ref: 'env:DATABASE_URL',
            kind: 'environment_variable',
            value: 'db-secret-value',
            lease: { action: 'read', status: 'used' },
        })

        const rotate = await callProcedure<{
            ref: string
            kind: string
            rotated: boolean
            secretVersion: number
            lease: { action: string; status: string }
            revokedLeaseIds: string[]
        }>(
            controller.secretRotate(),
            { ref: 'env:DATABASE_URL' },
            contextWith({ token: token(), repository })
        )
        expect(rotate).toMatchObject({
            ref: 'env:DATABASE_URL',
            kind: 'environment_variable',
            rotated: true,
            secretVersion: 2,
            lease: { action: 'rotate', status: 'active' },
            revokedLeaseIds: [],
        })
    })

    it('maps unknown refs and provider failures to canonical errors', async () => {
        const repository = fakeRepository(fakeState())

        const notFound = await callProcedure(
            controller.secretRead(),
            { ref: 'secret:UNKNOWN' },
            contextWith({ token: token(), repository })
        ).catch((error: unknown) => error)
        expect(notFound).toMatchObject({
            code: 'NOT_FOUND',
            data: {
                statusCode: 404,
                code: 'NOT_FOUND',
                reason: 'secret_not_found',
                details: { reason: 'secret_not_found' },
            },
        })

        const externalFake = fakeState({
            envRows: [
                {
                    id: 'var-external',
                    serviceId: null,
                    key: 'EXTERNAL_REF',
                    value: 'vault://secret/prod/db#password',
                    isSecret: true,
                    isDynamic: false,
                    template: null,
                    secretVersion: 1,
                    previousVersion: null,
                    rotatedAt: null,
                    updatedAt: NOW,
                },
            ],
        })
        const unavailable = await callProcedure(
            controller.secretRead(),
            { ref: 'vault://secret/prod/db#password' },
            contextWith({
                token: token(),
                repository: fakeRepository(externalFake),
            })
        ).catch((error: unknown) => error)
        expect(unavailable).toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                code: 'UNAVAILABLE',
                reason: 'provider_unavailable',
                details: {
                    reason: 'provider_unavailable',
                    dependency: 'vault',
                    manualPath: 'Configure and enable the provider, then retry',
                },
            },
        })
    })
})
