import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClient } from '@deployer/shared/server'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import { SecretRotationRepository } from '../repositories/secret-rotation.repository'
import { ApiKeyRotationTarget } from '../targets/api-key-rotation.target'
import { EnvironmentVariableRotationTarget } from '../targets/environment-variable-rotation.target'
import { ManagedDatabaseRotationTarget } from '../targets/managed-database-rotation.target'
import { ProviderCredentialRotationTarget } from '../targets/provider-credential-rotation.target'

import { SecretRotationEngine } from './secret-rotation-engine.service'
import { SecretRotationNotifier } from './secret-rotation.notifier'

import type {
    SecretLease,
    SecretRotationPolicy,
    SecretRotationRun,
    SecretRotationRepositoryShape,
} from '../repositories/secret-rotation.repository'
import type { RotationTargetResult } from '../targets/rotation-target.types'

const NOW = new Date('2026-12-09T12:00:00.000Z')
const POLICY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const PROJECT = '11111111-1111-4111-8111-111111111111'
const ENVIRONMENT = '22222222-2222-4222-8222-222222222222'
const VARIABLE = '33333333-3333-4333-8333-333333333333'

const policy = (
    overrides: Partial<SecretRotationPolicy> = {}
): SecretRotationPolicy => ({
    id: POLICY_ID,
    organizationId: 'org-1',
    name: 'database password',
    targetKind: 'environment_variable',
    targetRef: {
        projectId: PROJECT,
        environmentId: ENVIRONMENT,
        variableId: VARIABLE,
    },
    intervalSeconds: 3600,
    leaseTtlSeconds: 0,
    status: 'active',
    enabled: true,
    lastRotatedAt: null,
    nextRotationAt: NOW,
    lastOutcome: null,
    unsupportedReason: null,
    createdBy: 'operator',
    createdAt: NOW,
    updatedAt: NOW,
    rowVersion: 1,
    ...overrides,
})

const run = (
    overrides: Partial<SecretRotationRun> = {}
): SecretRotationRun => ({
    id: 'run-1',
    policyId: POLICY_ID,
    leaseId: null,
    status: 'running',
    attempt: 1,
    startedAt: NOW,
    finishedAt: null,
    error: null,
    detail: {},
    createdAt: NOW,
    ...overrides,
})

const lease = (overrides: Partial<SecretLease> = {}): SecretLease => ({
    id: 'lease-1',
    policyId: POLICY_ID,
    organizationId: 'org-1',
    targetKind: 'environment_variable',
    targetRef: {},
    status: 'active',
    issuedAt: NOW,
    expiresAt: new Date(NOW.getTime() + 3_600_000),
    rotatedAt: NOW,
    revokedAt: null,
    lastError: null,
    hasCredential: false,
    revealedAt: null,
    createdAt: NOW,
    ...overrides,
})

function harness(options: {
    readonly policy?: SecretRotationPolicy
    readonly result?: RotationTargetResult
    readonly notifier?: (notice: unknown) => Effect.Effect<boolean>
}) {
    const issued: Record<string, unknown>[] = []
    const finished: Record<string, unknown>[] = []
    const repository = {
        findPolicyById: vi.fn(() => Effect.succeed(options.policy ?? policy())),
        latestRun: vi.fn(() => Effect.succeed(null)),
        startRun: vi.fn(() => Effect.succeed(run())),
        finishRun: vi.fn(
            (
                _id: string,
                input: {
                    status: SecretRotationRun['status']
                    error?: string | null
                    detail?: Record<string, unknown>
                    leaseId?: string | null
                }
            ) => {
                finished.push(input)
                return Effect.succeed(
                    run({
                        status: input.status,
                        error: input.error ?? null,
                        detail: input.detail ?? {},
                        leaseId: input.leaseId ?? null,
                        finishedAt: NOW,
                    })
                )
            }
        ),
        markRotated: vi.fn(() => Effect.void),
        markFailed: vi.fn(
            (_id: string, _input: { reason: string; nextRotationAt: Date }) =>
                Effect.void
        ),
        markUnsupported: vi.fn((_id: string, _reason: string) => Effect.void),
        issueLease: vi.fn((input: Record<string, unknown>) => {
            issued.push(input)
            return Effect.succeed(
                lease({ hasCredential: input.credential !== null })
            )
        }),
        supersedeActiveLeases: vi.fn(() => Effect.succeed(0)),
        expireLeases: vi.fn(() => Effect.succeed([])),
        activeLease: vi.fn(() => Effect.succeed(null)),
        recordLeaseEvent: vi.fn(() => Effect.succeed(null)),
        readState: vi.fn(() => Effect.succeed(null)),
        duePolicies: vi.fn(() => Effect.succeed([])),
        stalePolicies: vi.fn(() => Effect.succeed(0)),
    }
    const target = {
        rotate: vi.fn(() =>
            Effect.succeed(
                options.result ?? {
                    status: 'succeeded' as const,
                    detail: { adapter: 'test' },
                }
            )
        ),
    }
    const provider = {
        rotate: vi.fn(() =>
            Effect.succeed({
                status: 'unsupported' as const,
                reason: 'provider credentials have no rotation API',
            })
        ),
    }
    const notifier = {
        notify: vi.fn(options.notifier ?? (() => Effect.succeed(true))),
    }

    const execute = () =>
        Effect.runPromise(
            new SecretRotationEngine.live()
                .rotatePolicy(POLICY_ID, { trigger: 'schedule', now: NOW })
                .pipe(
                    Effect.provideService(
                        // The fake implements only what the engine calls.
                        SecretRotationRepository,
                        repository as unknown as SecretRotationRepositoryShape
                    ),
                    Effect.provideService(
                        EnvironmentVariableRotationTarget,
                        target as never
                    ),
                    Effect.provideService(
                        ApiKeyRotationTarget,
                        target as never
                    ),
                    Effect.provideService(
                        ManagedDatabaseRotationTarget,
                        target as never
                    ),
                    Effect.provideService(
                        ProviderCredentialRotationTarget,
                        provider as never
                    ),
                    Effect.provideService(SecretRotationNotifier, notifier),
                    Effect.provideService(PlatformSecret, {
                        get: () => Effect.succeed('platform-secret'),
                        accepted: () => Effect.succeed(['platform-secret']),
                    }),
                    Effect.provideService(ServiceClient, {} as never),
                    Effect.provideService(DockerEngine, {} as never),
                    Effect.provideService(RuntimeDb, {} as never),
                    Effect.provideService(RuntimeDatabasePort, {} as never)
                )
        )

    return { execute, repository, target, provider, notifier, issued, finished }
}

describe('the rotation engine', () => {
    it('records a successful rotation, issues a lease and re-arms the policy', async () => {
        const { execute, repository, issued } = harness({})
        const result = await execute()
        expect(result?.status).toBe('succeeded')
        expect(repository.markRotated).toHaveBeenCalledTimes(1)
        expect(issued).toHaveLength(1)
        expect(issued[0]).toMatchObject({
            policyId: POLICY_ID,
            organizationId: 'org-1',
        })
        expect(repository.markFailed).not.toHaveBeenCalled()
    })

    it('records a failure with a bounded backoff instead of retrying every tick', async () => {
        const { execute, repository, finished, notifier } = harness({
            result: { status: 'failed', reason: 'peer unavailable' },
        })
        const result = await execute()
        expect(result?.status).toBe('failed')
        const marked = repository.markFailed.mock.calls[0]?.[1] as {
            nextRotationAt: Date
        }
        expect(marked.nextRotationAt.toISOString()).toBe(
            '2026-12-09T12:01:00.000Z'
        )
        expect(finished[0]?.detail).toMatchObject({
            retryAt: '2026-12-09T12:01:00.000Z',
        })
        expect(notifier.notify).toHaveBeenCalledTimes(1)
    })

    it('dispatches provider credentials and keeps an adapter refusal terminal', async () => {
        const { execute, repository, provider, finished } = harness({
            policy: policy({
                targetKind: 'provider_credential',
                targetRef: {
                    provider: 'vault',
                    credentialRef: 'vault://secret/prod/db#password',
                },
            }),
        })
        const result = await execute()
        expect(result?.status).toBe('unsupported')
        expect(provider.rotate).toHaveBeenCalledTimes(1)
        expect(repository.markUnsupported).toHaveBeenCalledWith(
            POLICY_ID,
            expect.stringContaining('provider credentials have no rotation API')
        )
        expect(repository.markFailed).not.toHaveBeenCalled()
        expect(finished[0]?.detail).toMatchObject({ retry: false })
    })

    it('seals an API key into the lease and never into the run detail', async () => {
        const secret = 'dk_live_replacement_secret'
        const { execute, issued, finished } = harness({
            policy: policy({
                targetKind: 'api_key',
                targetRef: { apiKeyId: 'key_1' },
            }),
            result: {
                status: 'succeeded',
                detail: { adapter: 'identity' },
                credential: secret,
            },
        })
        const result = await execute()
        expect(result?.status).toBe('succeeded')
        expect(issued[0]?.credential).toBe(secret)
        expect(JSON.stringify(finished)).not.toContain(secret)
    })

    it('reports a missing target instead of rotating nothing', async () => {
        const { execute, repository } = harness({
            policy: policy({ targetRef: { databaseId: 'not-a-uuid' } }),
        })
        const result = await execute()
        expect(result?.status).toBe('unsupported')
        expect(repository.markUnsupported).toHaveBeenCalled()
    })

    it('skips a paused policy on a scheduled tick without writing a run', async () => {
        const { execute, repository } = harness({
            policy: policy({ enabled: false }),
        })
        const result = await execute()
        expect(result).toBeNull()
        expect(repository.startRun).not.toHaveBeenCalled()
    })
})
