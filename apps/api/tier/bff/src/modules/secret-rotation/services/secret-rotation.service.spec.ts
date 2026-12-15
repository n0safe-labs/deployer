import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { domainError } from '@n0safe-labs/effect-core'

import type {
    SecretLease,
    SecretRotationHealth,
    SecretRotationPolicy,
    SecretRotationReveal,
    SecretRotationRun,
} from '@deployer/bff-contracts/modules/secret-rotation/secret-rotation'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    SecretRotationStepUpRequired,
    SecretRotationStepUpUnavailable,
} from '../secret-rotation.errors'
import { SecretRotationClientsPort } from '../secret-rotation.clients.port'

import { SecretRotationService } from './secret-rotation.service'

class Refused extends domainError('SecretRotationTestRefused', 'conflict')() {}

const POLICY_ID = '11111111-1111-4111-8111-111111111111'
const LEASE_ID = '22222222-2222-4222-8222-222222222222'
const RUN_ID = '33333333-3333-4333-8333-333333333333'
const ACTOR = { userId: 'user-1', label: 'Ada Lovelace' }

const POLICY: SecretRotationPolicy = {
    id: POLICY_ID,
    organizationId: 'org-1',
    name: 'database-password',
    targetKind: 'environment_variable',
    targetRef: {
        projectId: 'project-secret-id',
        environmentId: 'env-secret-id',
        variableId: 'variable-secret-id',
    },
    intervalSeconds: 3600,
    leaseTtlSeconds: 0,
    status: 'active',
    enabled: true,
    lastRotatedAt: null,
    nextRotationAt: '2026-12-15T10:00:00.000Z',
    lastOutcome: null,
    unsupportedReason: null,
    createdBy: 'user-1',
    createdAt: '2026-12-15T09:00:00.000Z',
    updatedAt: '2026-12-15T09:00:00.000Z',
    rowVersion: 1,
}

const LEASE: SecretLease = {
    id: LEASE_ID,
    policyId: POLICY_ID,
    organizationId: 'org-1',
    targetKind: 'api_key',
    status: 'active',
    issuedAt: '2026-12-15T09:00:00.000Z',
    expiresAt: '2026-12-15T10:00:00.000Z',
    rotatedAt: '2026-12-15T09:00:00.000Z',
    revokedAt: null,
    lastError: null,
    hasCredential: true,
    revealedAt: null,
    createdAt: '2026-12-15T09:00:00.000Z',
}

const RUN: SecretRotationRun = {
    id: RUN_ID,
    policyId: POLICY_ID,
    leaseId: LEASE_ID,
    status: 'succeeded',
    attempt: 1,
    startedAt: '2026-12-15T09:00:00.000Z',
    finishedAt: '2026-12-15T09:00:01.000Z',
    error: null,
    detail: { trigger: 'manual' },
    createdAt: '2026-12-15T09:00:00.000Z',
}

const HEALTH: SecretRotationHealth = {
    status: 'healthy',
    reason: null,
    leaseOwner: 'runtime-1',
    leaseExpiresAt: '2026-12-15T09:00:30.000Z',
    lastTickAt: '2026-12-15T09:00:00.000Z',
    lastSuccessAt: '2026-12-15T08:59:00.000Z',
    lastError: null,
    graceSeconds: 300,
    overduePolicies: 0,
    stalePolicies: 0,
}

const REVEALED: SecretRotationReveal = {
    leaseId: LEASE_ID,
    credential: 'super-secret-one-time-credential',
    revealedAt: '2026-12-15T09:05:00.000Z',
}

type RuntimeOverrides = {
    readonly list?: () => Effect.Effect<unknown, unknown>
    readonly create?: () => Effect.Effect<unknown, unknown>
    readonly get?: () => Effect.Effect<unknown, unknown>
    readonly update?: () => Effect.Effect<unknown, unknown>
    readonly remove?: () => Effect.Effect<unknown, unknown>
    readonly rotateNow?: () => Effect.Effect<unknown, unknown>
    readonly runs?: () => Effect.Effect<unknown, unknown>
    readonly leases?: () => Effect.Effect<unknown, unknown>
    readonly reveal?: () => Effect.Effect<unknown, unknown>
    readonly health?: () => Effect.Effect<unknown, unknown>
}

function makeRuntime(overrides: RuntimeOverrides = {}) {
    return {
        policies: {
            list: vi.fn(
                overrides.list ??
                    (() => Effect.succeed({ data: [POLICY], total: 1 }))
            ),
            create: vi.fn(overrides.create ?? (() => Effect.succeed(POLICY))),
            get: vi.fn(overrides.get ?? (() => Effect.succeed(POLICY))),
            update: vi.fn(overrides.update ?? (() => Effect.succeed(POLICY))),
            delete: vi.fn(
                overrides.remove ?? (() => Effect.succeed({ deleted: true }))
            ),
            rotateNow: vi.fn(
                overrides.rotateNow ?? (() => Effect.succeed(RUN))
            ),
            runs: vi.fn(
                overrides.runs ?? (() => Effect.succeed({ data: [RUN] }))
            ),
            leases: vi.fn(
                overrides.leases ?? (() => Effect.succeed({ data: [LEASE] }))
            ),
        },
        leases: {
            reveal: vi.fn(overrides.reveal ?? (() => Effect.succeed(REVEALED))),
        },
        health: vi.fn(overrides.health ?? (() => Effect.succeed(HEALTH))),
    }
}

function makeHarness(
    options: {
        readonly runtime?: RuntimeOverrides
        readonly stepUp?: () => Effect.Effect<{ critical: boolean }, unknown>
    } = {}
) {
    const runtime = makeRuntime(options.runtime)
    const identity = {
        status: vi.fn(
            options.stepUp ?? (() => Effect.succeed({ critical: true }))
        ),
    }
    const recorded: unknown[] = []
    const audit = {
        recordQuietly: vi.fn((input: unknown) =>
            Effect.sync(() => {
                recorded.push(input)
            })
        ),
    }
    const effectFor = vi.fn((service: string) =>
        service === 'identity' ? identity : runtime
    )
    const service = new SecretRotationService.live()
    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | SecretRotationClientsPort
            | PlatformAuditService
            | PlatformAuditRepository
            | DatabasePort
        >
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(SecretRotationClientsPort, {
                    effectFor,
                } as never),
                Effect.provideService(PlatformAuditService, audit as never),
                Effect.provideService(PlatformAuditRepository, {} as never),
                Effect.provideService(DatabasePort, {} as never)
            )
        )
    return { service, run, runtime, identity, audit, recorded, effectFor }
}

describe('the secret rotation forwarding surface', () => {
    it('forwards list filters and pagination and returns the runtime page', async () => {
        const { service, run, runtime, effectFor } = makeHarness()
        const query = {
            targetKind: 'environment_variable' as const,
            status: 'active' as const,
            limit: 20,
            offset: 40,
        }

        await expect(run(service.list(query))).resolves.toEqual({
            data: [POLICY],
            total: 1,
        })
        expect(effectFor).toHaveBeenCalledWith('runtime', expect.anything())
        expect(runtime.policies.list).toHaveBeenCalledWith({ query })
    })

    it('forwards get, runs, leases and health unchanged', async () => {
        const { service, run, runtime } = makeHarness()

        await expect(run(service.get(POLICY_ID))).resolves.toBe(POLICY)
        await expect(run(service.runs(POLICY_ID, 25))).resolves.toEqual({
            data: [RUN],
        })
        await expect(run(service.leases(POLICY_ID, 10))).resolves.toEqual({
            data: [LEASE],
        })
        await expect(run(service.health())).resolves.toBe(HEALTH)

        expect(runtime.policies.get).toHaveBeenCalledWith({
            params: { policyId: POLICY_ID },
        })
        expect(runtime.policies.runs).toHaveBeenCalledWith({
            params: { policyId: POLICY_ID },
            query: { limit: 25 },
        })
        expect(runtime.policies.leases).toHaveBeenCalledWith({
            params: { policyId: POLICY_ID },
            query: { limit: 10 },
        })
        expect(runtime.health).toHaveBeenCalledWith({})
    })

    it('audits create without a secret or raw target reference', async () => {
        const { service, run, runtime, recorded } = makeHarness()
        const body = {
            name: 'database-password',
            targetKind: 'environment_variable' as const,
            targetRef: {
                projectId: 'project-secret-id',
                environmentId: 'env-secret-id',
                variableId: 'variable-secret-id',
            },
            intervalSeconds: 3600,
            leaseTtlSeconds: 0,
            enabled: true,
        }

        await expect(run(service.create(ACTOR, body))).resolves.toBe(POLICY)

        expect(runtime.policies.create).toHaveBeenCalledWith(body)
        expect(recorded).toHaveLength(1)
        expect(recorded[0]).toMatchObject({
            actorUserId: 'user-1',
            actorLabel: 'Ada Lovelace',
            action: 'secret_rotation.policy.created',
            resourceType: 'secret_rotation_policy',
            resourceId: POLICY_ID,
            projectId: null,
            serviceId: null,
            metadata: {
                method: 'POST',
                path: '/secret-rotation/policies',
                status: 200,
            },
        })
        const serialized = JSON.stringify(recorded[0])
        expect(serialized).not.toContain('project-secret-id')
        expect(serialized).not.toContain('env-secret-id')
        expect(serialized).not.toContain('variable-secret-id')
        expect(serialized).not.toContain('credential')
    })

    it('forwards update, delete and rotate-now and audits each named event', async () => {
        const { service, run, runtime, recorded } = makeHarness()
        const updateBody = {
            name: 'renamed-policy',
            intervalSeconds: 120,
            leaseTtlSeconds: 3600,
            enabled: false,
            rowVersion: 3,
        }

        await expect(
            run(service.update(ACTOR, POLICY_ID, updateBody))
        ).resolves.toBe(POLICY)
        await expect(run(service.remove(ACTOR, POLICY_ID))).resolves.toEqual({
            deleted: true,
        })
        await expect(run(service.rotateNow(ACTOR, POLICY_ID))).resolves.toBe(
            RUN
        )

        expect(runtime.policies.update).toHaveBeenCalledWith({
            params: { policyId: POLICY_ID },
            body: updateBody,
        })
        expect(runtime.policies.delete).toHaveBeenCalledWith({
            params: { policyId: POLICY_ID },
        })
        expect(runtime.policies.rotateNow).toHaveBeenCalledWith({
            params: { policyId: POLICY_ID },
            body: {},
        })
        expect(
            recorded.map((event) => (event as { action: string }).action)
        ).toEqual([
            'secret_rotation.policy.updated',
            'secret_rotation.policy.deleted',
            'secret_rotation.policy.rotated',
        ])
        expect(recorded[0]).toMatchObject({
            resourceId: POLICY_ID,
            metadata: {
                method: 'PATCH',
                path: `/secret-rotation/policies/${POLICY_ID}`,
                status: 200,
            },
        })
        expect(recorded[2]).toMatchObject({
            resourceId: POLICY_ID,
            metadata: {
                method: 'POST',
                path: `/secret-rotation/policies/${POLICY_ID}/rotate-now`,
                status: 200,
            },
        })
        expect(JSON.stringify(recorded)).not.toContain('project-secret-id')
        expect(JSON.stringify(recorded)).not.toContain(
            'super-secret-one-time-credential'
        )
    })

    it('reports an unsupported rotate-now run faithfully and audits its status', async () => {
        const unsupported: SecretRotationRun = {
            ...RUN,
            status: 'unsupported',
            error: 'provider credentials are not rotated automatically',
        }
        const { service, run, recorded } = makeHarness({
            runtime: { rotateNow: () => Effect.succeed(unsupported) },
        })

        await expect(run(service.rotateNow(ACTOR, POLICY_ID))).resolves.toBe(
            unsupported
        )
        expect(recorded[0]).toMatchObject({
            action: 'secret_rotation.policy.rotated',
            summary: expect.stringContaining('unsupported'),
        })
    })

    it('propagates a runtime mutation failure without auditing it', async () => {
        const refusal = new Refused({})
        const { service, run, recorded } = makeHarness({
            runtime: { create: () => Effect.fail(refusal) },
        })

        await expect(
            run(
                service.create(ACTOR, {
                    name: 'broken',
                    targetKind: 'provider_credential',
                    targetRef: {
                        provider: 'vault',
                        credentialRef: 'secret-ref',
                    },
                    intervalSeconds: 3600,
                })
            )
        ).rejects.toMatchObject({ _tag: 'SecretRotationTestRefused' })
        expect(recorded).toHaveLength(0)
    })
})

describe('the one-time reveal gate', () => {
    it('refuses without a critical step-up and never calls the runtime', async () => {
        const { service, run, runtime, recorded } = makeHarness({
            stepUp: () => Effect.succeed({ critical: false }),
        })

        const error = await run(Effect.flip(service.reveal(ACTOR, LEASE_ID)))

        expect(error).toBeInstanceOf(SecretRotationStepUpRequired)
        expect(
            (error as SecretRotationStepUpRequired).publicMessage()
        ).toContain('passkey step-up')
        expect(runtime.leases.reveal).not.toHaveBeenCalled()
        expect(recorded).toHaveLength(0)
    })

    it('refuses with a typed unavailable error when identity cannot be reached', async () => {
        const { service, run, runtime, recorded } = makeHarness({
            stepUp: () => Effect.fail(new Error('identity unreachable')),
        })

        const error = await run(Effect.flip(service.reveal(ACTOR, LEASE_ID)))

        expect(error).toBeInstanceOf(SecretRotationStepUpUnavailable)
        expect(error).toMatchObject({ kind: 'dependency_missing' })
        expect(
            (error as SecretRotationStepUpUnavailable).publicMessage()
        ).toContain('identity')
        expect(runtime.leases.reveal).not.toHaveBeenCalled()
        expect(recorded).toHaveLength(0)
    })

    it('also refuses with unavailable when the identity call dies', async () => {
        const { service, run, runtime } = makeHarness({
            stepUp: () => Effect.die(new Error('identity crashed')),
        })

        const error = await run(Effect.flip(service.reveal(ACTOR, LEASE_ID)))

        expect(error).toBeInstanceOf(SecretRotationStepUpUnavailable)
        expect(runtime.leases.reveal).not.toHaveBeenCalled()
    })

    it('passes the credential through once and audits without it', async () => {
        const { service, run, runtime, recorded } = makeHarness()

        const revealed = await run(service.reveal(ACTOR, LEASE_ID))

        expect(revealed).toBe(REVEALED)
        expect(runtime.leases.reveal).toHaveBeenCalledWith({
            params: { leaseId: LEASE_ID },
            body: {},
        })
        expect(recorded).toHaveLength(1)
        expect(recorded[0]).toMatchObject({
            actorUserId: 'user-1',
            actorLabel: 'Ada Lovelace',
            action: 'secret_rotation.lease.revealed',
            resourceType: 'secret_lease',
            resourceId: LEASE_ID,
            projectId: null,
            serviceId: null,
            metadata: {
                method: 'POST',
                path: `/secret-rotation/leases/${LEASE_ID}/reveal`,
                status: 200,
            },
        })
        expect(JSON.stringify(recorded[0])).not.toContain(
            'super-secret-one-time-credential'
        )
    })

    it('propagates a second-reveal refusal without auditing it', async () => {
        const { service, run, recorded } = makeHarness({
            runtime: { reveal: () => Effect.fail(new Refused({})) },
        })

        await expect(
            run(service.reveal(ACTOR, LEASE_ID))
        ).rejects.toMatchObject({ _tag: 'SecretRotationTestRefused' })
        expect(recorded).toHaveLength(0)
    })
})
