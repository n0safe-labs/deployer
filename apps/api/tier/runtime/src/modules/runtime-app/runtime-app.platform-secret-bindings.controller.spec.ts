import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    RUNTIME_REQUEST_ID_HEADER,
    WORKLOAD_ASSERTION_HEADER,
    signWorkloadAssertion,
    type RuntimeScope,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'
import { platformSecretSealedReference } from '@deployer/runtime-app-contracts/modules/platform-secret-bindings/index'
import type { RuntimeAppAuditEventInsert } from '@deployer/schema/global/runtime/runtime-app-audit'
import type {
    RuntimeAppStepUpProofInsert,
    RuntimeAppStepUpProofRow,
} from '@deployer/schema/global/runtime/runtime-app-platform-secret-bindings'
import type {
    RuntimeAppSecretGrantRow,
    RuntimeAppSecretLeaseInsert,
} from '@deployer/schema/global/runtime/runtime-app-secrets'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeAppPlatformSecretBindingsController } from './runtime-app.platform-secret-bindings.controller'
import {
    RuntimeAppPlatformSecretBindingsRepository,
    type RuntimeAppPlatformSecretBindingsRepositoryShape,
    type RuntimePlatformSecretBindingRecord,
} from './runtime-app.platform-secret-bindings.repository'
import { RuntimeAppPlatformSecretBindingsService } from './runtime-app.platform-secret-bindings.service'
import { RuntimeAppStepUpService } from './runtime-app.step-up.service'

const SECRET = 'test-platform-secret'
const NOW = new Date('2026-01-02T00:00:00.000Z')
const NOW_SECONDS = Math.floor(Date.now() / 1000)
const ORG = '00000000-0000-4000-8000-000000000001'
const PROJECT = '00000000-0000-4000-8000-000000000002'
const ENV = '00000000-0000-4000-8000-000000000003'
const SVC = '00000000-0000-4000-8000-000000000004'
const BINDING_ID = '00000000-0000-4000-8000-000000000010'
const GRANT_ID = '00000000-0000-4000-8000-000000000020'
const SECRET_ID = '00000000-0000-4000-8000-000000000030'
const VERSION_ID = '00000000-0000-4000-8000-000000000041'
const VALUE = 'controller-secret-value'

const baseInput: WorkloadAssertionInput = {
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: SVC,
    deploymentId: 'dep-1',
    node: 'node_a',
    projectId: PROJECT,
    organizationId: ORG,
    environment: 'production',
    environmentId: ENV,
    scopes: ['secrets.metadata', 'secrets.read'],
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: null,
}

const binding: RuntimePlatformSecretBindingRecord = {
    id: BINDING_ID,
    organizationId: ORG,
    projectId: PROJECT,
    environmentId: ENV,
    environment: 'production',
    serviceId: SVC,
    deploymentId: null,
    workloadId: null,
    grantId: GRANT_ID,
    platformSecretId: SECRET_ID,
    platformSecretKey: 'DATABASE_URL',
    versionMode: 'pinned',
    pinnedVersion: 2,
    sealedReference: platformSecretSealedReference({
        platformSecretId: SECRET_ID,
        platformSecretKey: 'DATABASE_URL',
        versionMode: 'pinned',
        pinnedVersion: 2,
    }),
    status: 'active',
    expiresAt: null,
    rotatedAt: null,
    revision: 1,
    createdBy: 'admin',
    revokedBy: null,
    revokedAt: null,
    metadata: {},
    createdAt: NOW,
    updatedAt: NOW,
}

const grant: RuntimeAppSecretGrantRow = {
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

function makeContext(options: { scopes?: readonly RuntimeScope[] } = {}) {
    const proofs = new Map<string, RuntimeAppStepUpProofRow>()
    const audits: RuntimeAppAuditEventInsert[] = []
    const leases: RuntimeAppSecretLeaseInsert[] = []
    const repository: RuntimeAppPlatformSecretBindingsRepositoryShape = {
        listBindings: () => Promise.resolve([binding]),
        findBindingById: (_claims, id) =>
            Promise.resolve(id === BINDING_ID ? binding : null),
        findBindingByKey: (_claims, key) =>
            Promise.resolve(key === 'DATABASE_URL' ? binding : null),
        expireExpiredBindings: () => Promise.resolve([]),
        findGrantById: (id, org) =>
            Promise.resolve(id === GRANT_ID && org === ORG ? grant : null),
        findPlatformSecretById: (id, org) =>
            Promise.resolve(
                id === SECRET_ID && org === ORG
                    ? {
                          id: SECRET_ID,
                          organizationId: ORG,
                          projectId: null,
                          environmentId: null,
                          key: 'DATABASE_URL',
                          kind: 'secret' as const,
                          currentVersion: 2,
                      }
                    : null
            ),
        findPlatformSecretVersion: (_secretId, version) =>
            Promise.resolve(
                version === 2
                    ? {
                          id: VERSION_ID,
                          secretId: SECRET_ID,
                          version: 2,
                          kind: 'secret' as const,
                          value: VALUE,
                          status: 'active' as const,
                          retiredAt: null,
                      }
                    : null
            ),
        insertLease: (input) => {
            leases.push(input)
            return Promise.resolve({
                id: input.id ?? '00000000-0000-4000-8000-0000000000aa',
                organizationId: ORG,
                projectId: PROJECT,
                environmentId: ENV,
                environment: 'production',
                serviceId: SVC,
                deploymentId: 'dep-1',
                workloadId: 'wl_1',
                secretRef: input.secretRef,
                secretKind: input.secretKind,
                secretVersion: input.secretVersion ?? null,
                bindingId: input.bindingId ?? null,
                action: input.action,
                status: input.status ?? 'active',
                issuedAt: input.issuedAt ?? NOW,
                expiresAt: input.expiresAt,
                revokedAt: null,
                usedAt: input.usedAt ?? null,
                reason: null,
                metadata: input.metadata ?? null,
                createdAt: NOW,
            })
        },
        recordAudit: (event) => {
            audits.push(event)
            return Promise.resolve()
        },
        insertStepUpProof: (input: RuntimeAppStepUpProofInsert) => {
            const row: RuntimeAppStepUpProofRow = {
                id: input.id ?? '00000000-0000-4000-8000-0000000000bb',
                organizationId: ORG,
                projectId: PROJECT,
                environmentId: ENV,
                serviceId: SVC,
                deploymentId: 'dep-1',
                workloadId: 'wl_1',
                credentialJti: input.credentialJti ?? null,
                principalHash: input.principalHash,
                action: input.action,
                resourceRef: input.resourceRef,
                tokenHash: input.tokenHash,
                nonce: input.nonce,
                status: input.status ?? 'issued',
                issuedAt: input.issuedAt ?? NOW,
                expiresAt: input.expiresAt,
                usedAt: null,
                revokedAt: null,
                metadata: {},
            }
            proofs.set(row.tokenHash, row)
            return Promise.resolve(row)
        },
        findStepUpProofByTokenHash: (hash) =>
            Promise.resolve(proofs.get(hash) ?? null),
        consumeStepUpProof: ({ id, now }) => {
            for (const [hash, row] of proofs) {
                if (row.id === id && row.status === 'issued') {
                    proofs.set(hash, { ...row, status: 'used', usedAt: now })
                    return Promise.resolve(true)
                }
            }
            return Promise.resolve(false)
        },
    }
    const headers = new Headers({
        [WORKLOAD_ASSERTION_HEADER]: signWorkloadAssertion(
            SECRET,
            {
                ...baseInput,
                scopes: [...(options.scopes ?? baseInput.scopes)],
            },
            NOW_SECONDS
        ),
        [RUNTIME_REQUEST_ID_HEADER]: 'req_1',
    })
    return {
        request: new Request('http://svc-runtime.test/app/v1/runtime', {
            headers,
        }),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PlatformSecret, {
                    get: () => Effect.succeed(SECRET),
                    accepted: () => Effect.succeed([SECRET]),
                }),
                Context.add(
                    RuntimeAppPlatformSecretBindingsRepository,
                    repository
                ),
                Context.add(
                    RuntimeAppStepUpService,
                    new RuntimeAppStepUpService.live({ now: () => NOW })
                ),
                Context.add(
                    RuntimeAppPlatformSecretBindingsService,
                    new RuntimeAppPlatformSecretBindingsService.live({
                        now: () => NOW,
                    })
                )
            )
        ),
        audits,
        leases,
    }
}

const controller = new RuntimeAppPlatformSecretBindingsController()

describe('RuntimeAppPlatformSecretBindingsController', () => {
    it('enforces required workload scopes on list, resolve and step-up issue', async () => {
        const context = makeContext({ scopes: ['identity'] })
        const errors = await Promise.all([
            callProcedure(
                controller.secretBindingsList(),
                { query: {} },
                context
            ).catch((error: unknown) => error),
            callProcedure(
                controller.secretBindingResolve(),
                { bindingId: BINDING_ID, stepUpProof: 'v1.x.y.z' },
                context
            ).catch((error: unknown) => error),
            callProcedure(
                controller.stepUpIssue(),
                { action: 'secret.resolve', resourceRef: BINDING_ID },
                context
            ).catch((error: unknown) => error),
        ])
        for (const error of errors) {
            expect(error).toMatchObject({
                code: 'PERMISSION_DENIED',
                data: {
                    statusCode: 403,
                    details: { reason: 'scope_missing' },
                },
            })
        }
        expect(JSON.stringify(errors[0])).toContain('secrets.metadata')
        expect(JSON.stringify(errors[1])).toContain('secrets.read')
        expect(JSON.stringify(errors[2])).toContain('secrets.read')
    })

    it('lists metadata, issues a step-up proof and resolves with an audited lease', async () => {
        const context = makeContext()
        const list = await callProcedure<{
            bindings: { id: string; status: string }[]
            nextCursor: string | null
        }>(controller.secretBindingsList(), { query: {} }, context)
        expect(list.bindings).toHaveLength(1)
        expect(list.bindings[0]).toMatchObject({
            id: BINDING_ID,
            status: 'active',
        })
        expect(JSON.stringify(list)).not.toContain(binding.sealedReference)
        expect(JSON.stringify(list)).not.toContain(VALUE)

        const proof = await callProcedure<{
            proof: string
            proofId: string
            nonce: string
            action: string
            resourceRef: string
            issuedAt: string
            expiresAt: string
        }>(
            controller.stepUpIssue(),
            { action: 'secret.resolve', resourceRef: BINDING_ID },
            context
        )
        expect(proof).toMatchObject({
            action: 'secret.resolve',
            resourceRef: BINDING_ID,
            issuedAt: NOW.toISOString(),
            expiresAt: new Date(NOW.getTime() + 60_000).toISOString(),
        })
        expect(proof.proof).toContain(`.${proof.proofId}.${proof.nonce}.`)

        const resolved = await callProcedure<{
            bindingId: string
            ref: string
            secretKind: string
            value: string
            version: number
            lease: { status: string; action: string }
        }>(
            controller.secretBindingResolve(),
            { bindingId: BINDING_ID, stepUpProof: proof.proof },
            context
        )
        expect(resolved).toMatchObject({
            bindingId: BINDING_ID,
            ref: 'platform-secret:DATABASE_URL',
            secretKind: 'secret',
            value: VALUE,
            version: 2,
            lease: { status: 'used', action: 'read' },
        })
        expect(JSON.stringify(context.audits)).not.toContain(VALUE)
        expect(JSON.stringify(context.leases)).not.toContain(VALUE)
        expect(JSON.stringify(context.audits)).not.toContain(proof.proof)
    })

    it('authorizes step-up issue by action scope instead of fixed secrets.read', async () => {
        const writeOnly = makeContext({ scopes: ['secrets.write'] })
        const bindProof = await callProcedure<{
            action: string
            resourceRef: string
        }>(
            controller.stepUpIssue(),
            { action: 'secret.bind', resourceRef: BINDING_ID },
            writeOnly
        )
        expect(bindProof).toMatchObject({
            action: 'secret.bind',
            resourceRef: BINDING_ID,
        })

        const readOnly = makeContext({ scopes: ['secrets.read'] })
        const bindDenied = await callProcedure(
            controller.stepUpIssue(),
            { action: 'secret.bind', resourceRef: BINDING_ID },
            readOnly
        ).catch((error: unknown) => error)
        expect(bindDenied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: {
                statusCode: 403,
                reason: 'scope_missing',
                details: {
                    reason: 'scope_missing',
                    scope: 'secrets.write',
                },
            },
        })
        expect(JSON.stringify(bindDenied)).toContain('secrets.write')

        const writeProof = await callProcedure<{
            action: string
        }>(
            controller.stepUpIssue(),
            { action: 'secret.write', resourceRef: BINDING_ID },
            makeContext({ scopes: ['secrets.write'] })
        )
        expect(writeProof).toMatchObject({ action: 'secret.write' })
        const writeDenied = await callProcedure(
            controller.stepUpIssue(),
            { action: 'secret.write', resourceRef: BINDING_ID },
            makeContext({ scopes: ['secrets.read'] })
        ).catch((error: unknown) => error)
        expect(writeDenied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: {
                statusCode: 403,
                reason: 'scope_missing',
                details: {
                    reason: 'scope_missing',
                    scope: 'secrets.write',
                },
            },
        })

        for (const action of ['secret.resolve', 'secret.reveal'] as const) {
            const proof = await callProcedure<{
                action: string
                resourceRef: string
            }>(
                controller.stepUpIssue(),
                { action, resourceRef: BINDING_ID },
                makeContext({ scopes: ['secrets.read'] })
            )
            expect(proof).toMatchObject({
                action,
                resourceRef: BINDING_ID,
            })
        }

        const writeOnlyResolve = await callProcedure(
            controller.stepUpIssue(),
            { action: 'secret.resolve', resourceRef: BINDING_ID },
            writeOnly
        ).catch((error: unknown) => error)
        expect(writeOnlyResolve).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: {
                statusCode: 403,
                reason: 'scope_missing',
                details: { scope: 'secrets.read' },
            },
        })
    })

    it('maps missing bindings to a canonical 404 without disclosing existence', async () => {
        const context = makeContext()
        const proof = await callProcedure<{ proof: string }>(
            controller.stepUpIssue(),
            { action: 'secret.resolve', resourceRef: BINDING_ID },
            context
        )
        // Consume the fresh proof against the missing binding to prove mapping:
        // mutate the fake repository's binding lookup via a missing id instead.
        const missing = await callProcedure(
            controller.secretBindingResolve(),
            {
                bindingId: '00000000-0000-4000-8000-0000000000ff',
                stepUpProof: proof.proof,
            },
            context
        ).catch((error: unknown) => error)
        expect(missing).toMatchObject({
            code: 'NOT_FOUND',
            data: {
                statusCode: 404,
                reason: 'binding_not_found',
                requestId: 'req_1',
            },
        })
    })
})
