import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { getEventMeta } from '@orpc/server'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    RUNTIME_SUBJECT_HEADER,
    WORKLOAD_ASSERTION_HEADER,
    signWorkloadAssertion,
    type RuntimeConfigWatchEvent,
    type RuntimeFlagWatchEvent,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'
import type { FeatureFlagRow } from '@deployer/schema/global/platform/feature-flag'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeAppController } from './runtime-app.controller'
import {
    RuntimeAppRepository,
    type RuntimeAppRepositoryShape,
    type RuntimeDeploymentRecord,
} from './runtime-app.repository'
import { RuntimeAppService } from './runtime-app.service'
import { SnapshotWatchHub } from './runtime-app.watch'

const SECRET = 'test-platform-secret'
const NOW = Math.floor(Date.now() / 1000)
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
    scopes: ['identity', 'config.read', 'flags.read'],
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: TRACEPARENT,
}

const manifest = {
    planHash: 'plan_hash_1',
    createdAt: '2026-01-01T00:00:00.000Z',
    effectiveConfig: {
        logLevel: 'info',
        apiToken: 'controller-secret-value',
    },
    environmentVariables: {
        DATABASE_URL: { ref: 'ref', hash: 'hash' },
    },
}

function deploymentRecord(
    overrides: Partial<RuntimeDeploymentRecord> = {}
): RuntimeDeploymentRecord {
    return {
        deployment: {
            id: baseInput.deploymentId,
            organizationId: baseInput.organizationId,
            serviceId: baseInput.serviceId,
            environment: baseInput.environment,
            environmentId: baseInput.environmentId,
            releaseManifest: manifest,
            containerImage: 'ghcr.io/acme/app:v1',
            imageDigest: 'sha256:abc',
            deployStartedAt: new Date('2026-01-02T00:00:00.000Z'),
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        },
        service: {
            id: baseInput.serviceId,
            organizationId: baseInput.organizationId,
            projectId: baseInput.projectId,
            replicas: 2,
        },
        ...overrides,
    }
}

function flagRow(): FeatureFlagRow {
    return {
        id: 'flag_1',
        organizationId: baseInput.organizationId,
        key: 'checkout.new',
        name: 'Checkout new',
        description: '',
        kind: 'boolean',
        value: true,
        enabled: true,
        scopeKind: 'platform',
        scopeRef: 'platform',
        projectId: null,
        environmentId: null,
        serviceId: null,
        priority: 0,
        rolloutPercentage: 100,
        rowVersion: 1,
        createdBy: 'actor',
        updatedBy: 'actor',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    } as unknown as FeatureFlagRow
}

function fakeRepository(
    options: {
        record?: RuntimeDeploymentRecord | null
        listener?: boolean
    } = {}
) {
    let notify: (() => void) | null = null
    const closeListener = vi.fn(async () => undefined)
    const repository: RuntimeAppRepositoryShape = {
        deployment: async () =>
            options.record === undefined ? deploymentRecord() : options.record,
        nonSecretEnvironmentValues: async () => [
            {
                key: 'PUBLIC_URL',
                value: 'https://example.test',
                serviceId: null,
                updatedAt: new Date('2026-01-01T00:00:00.000Z'),
            },
        ],
        flagsForWorkload: async () => [flagRow()],
        flagsForKey: async () => [flagRow()],
        policiesForWorkload: async () => [],
        listenRuntimeAppChanges: async (onChange) => {
            if (options.listener === false) {
                throw new Error('listener unavailable')
            }
            notify = onChange
            return closeListener
        },
        emitLogs: async () => [],
        readLogRetentionPolicy: async () => null,
        logHistoryPage: async () => ({ rows: [], truncated: false }),
        logHistoryTail: async () => [],
        logHistoryAfter: async () => [],
        listenLogChanges: async () => async () => undefined,
        scrapeSettings: async () => null,
        metricCatalog: async () => [],
        metricSeriesData: async () => ({
            source: 'none' as const,
            points: [],
            retentionFrom: null,
        }),
        recordUsageSamples: async () => 0,
        usageSeries: async () => [],
    }
    return {
        repository,
        triggerChange: () => notify?.(),
        closeListener,
    }
}

function contextWith(options: {
    token?: string
    secrets?: readonly string[]
    requestId?: string
    traceparent?: string | null
    subject?: string
    repository?: RuntimeAppRepositoryShape
    hub?: SnapshotWatchHub
}) {
    const headers = new Headers()
    if (options.token !== undefined) {
        headers.set(WORKLOAD_ASSERTION_HEADER, options.token)
    }
    if (options.requestId !== undefined) {
        headers.set('x-request-id', options.requestId)
    }
    if (options.traceparent !== undefined && options.traceparent !== null) {
        headers.set('traceparent', options.traceparent)
    }
    if (options.subject !== undefined) {
        headers.set(RUNTIME_SUBJECT_HEADER, options.subject)
    }
    const fake = options.repository ? undefined : fakeRepository()
    const repository =
        options.repository ?? (fake?.repository as RuntimeAppRepositoryShape)
    const secrets = options.secrets ?? [SECRET]
    return {
        request: new Request('http://svc-runtime.test/app/v1/context', {
            headers,
        }),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PlatformSecret, {
                    get: () => Effect.succeed(secrets[0] ?? null),
                    accepted: () => Effect.succeed(secrets),
                }),
                Context.add(RuntimeAppRepository, repository),
                Context.add(
                    RuntimeAppService,
                    new RuntimeAppService.live({
                        hub: options.hub ?? new SnapshotWatchHub(),
                        now: () => new Date('2026-01-05T00:00:00.000Z'),
                    })
                )
            )
        ),
    }
}

function token(overrides: Partial<WorkloadAssertionInput> = {}): string {
    return signWorkloadAssertion(SECRET, { ...baseInput, ...overrides }, NOW)
}

const controller = new RuntimeAppController()

describe('RuntimeAppController', () => {
    it('serves context, deployment, config, flags, evaluate and policy', async () => {
        const context = await callProcedure<unknown>(
            controller.context(),
            {},
            contextWith({
                token: token(),
                requestId: 'req_1',
                traceparent: TRACEPARENT,
            })
        )
        expect(context).toMatchObject({
            service: 'runtime',
            audience: 'runtime',
            workloadId: 'wl_1',
            requestId: 'req_1',
            traceparent: TRACEPARENT,
        })

        const deployment = await callProcedure<unknown>(
            controller.deployment(),
            {},
            contextWith({ token: token() })
        )
        expect(deployment).toMatchObject({
            deploymentId: baseInput.deploymentId,
            release: 'plan_hash_1',
            image: 'ghcr.io/acme/app:v1',
            replicas: 2,
        })

        const config = await callProcedure<unknown>(
            controller.config(),
            {},
            contextWith({ token: token() })
        )
        expect(config).toMatchObject({
            revision: 'plan_hash_1',
            etag: '"plan_hash_1"',
            env: expect.objectContaining({
                PUBLIC_URL: 'https://example.test',
                DEPLOYER_PLATFORM: 'deployer',
            }),
            settings: { logLevel: 'info' },
            redactedKeys: ['DATABASE_URL', 'apiToken'],
        })
        expect(JSON.stringify(config)).not.toContain('controller-secret-value')

        const flags = await callProcedure<unknown>(
            controller.flags(),
            {},
            contextWith({ token: token(), subject: '  subject-1  ' })
        )
        expect(flags).toMatchObject({
            subjectId: 'subject-1',
            flags: [{ key: 'checkout.new', value: true }],
        })

        const evaluation = await callProcedure<unknown>(
            controller.flagEvaluate(),
            {
                key: 'checkout.new',
                fallback: false,
                subjectId: 'body-subject',
            },
            contextWith({ token: token(), subject: 'header-subject' })
        )
        expect(evaluation).toMatchObject({
            key: 'checkout.new',
            value: true,
            source: 'flag',
            reason: 'matched',
            flagId: 'flag_1',
        })

        const policy = await callProcedure<unknown>(
            controller.policy(),
            {},
            contextWith({ token: token() })
        )
        expect(policy).toMatchObject({
            organizationId: baseInput.organizationId,
            scopeKind: 'organization',
            revision: 1,
        })
    })

    it('maps missing, malformed and scoped-out assertions to canonical errors', async () => {
        await expect(
            callProcedure(controller.context(), {}, contextWith({}))
        ).rejects.toMatchObject({
            code: 'UNAUTHENTICATED',
            data: {
                statusCode: 401,
                code: 'UNAUTHENTICATED',
                details: { reason: 'WORKLOAD_ASSERTION_MISSING' },
            },
        })

        await expect(
            callProcedure(
                controller.config(),
                {},
                contextWith({ token: 'not-a-token' })
            )
        ).rejects.toMatchObject({
            code: 'UNAUTHENTICATED',
            data: {
                statusCode: 401,
                details: { reason: 'WORKLOAD_ASSERTION_MALFORMED' },
            },
        })

        const scoped = await callProcedure(
            controller.config(),
            {},
            contextWith({
                token: token({ scopes: ['identity', 'flags.read'] }),
            })
        ).catch((error) => error)
        expect(scoped).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: {
                statusCode: 403,
                code: 'PERMISSION_DENIED',
                details: { reason: 'scope_missing' },
            },
        })
        expect(JSON.stringify(scoped)).toContain('config.read')

        await expect(
            callProcedure(
                controller.context(),
                {},
                contextWith({ token: token(), secrets: [] })
            )
        ).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                details: { reason: 'platform_secret_unavailable' },
            },
        })

        await expect(
            callProcedure(
                controller.config(),
                {},
                contextWith({ token: token(), requestId: 'other' })
            )
        ).rejects.toMatchObject({
            code: 'UNAUTHENTICATED',
            data: { details: { reason: 'request_id_mismatch' } },
        })
    })

    it('maps not-found and invalid-subject failures with requestId and traceparent', async () => {
        const fake = fakeRepository({ record: null })
        await expect(
            callProcedure(
                controller.config(),
                {},
                contextWith({ token: token(), repository: fake.repository })
            )
        ).rejects.toMatchObject({
            code: 'NOT_FOUND',
            data: {
                statusCode: 404,
                requestId: 'req_1',
                details: {
                    reason: 'deployment_not_found',
                    traceparent: TRACEPARENT,
                },
            },
        })

        const noManifest = fakeRepository({
            record: {
                ...deploymentRecord(),
                deployment: {
                    ...deploymentRecord().deployment,
                    releaseManifest: null,
                },
            },
        })
        await expect(
            callProcedure(
                controller.config(),
                {},
                contextWith({
                    token: token(),
                    repository: noManifest.repository,
                })
            )
        ).rejects.toMatchObject({
            code: 'NOT_FOUND',
            data: {
                statusCode: 404,
                details: { reason: 'release_manifest_missing' },
            },
        })

        await expect(
            callProcedure(
                controller.flags(),
                {},
                contextWith({
                    token: token(),
                    subject: 'x'.repeat(201),
                })
            )
        ).rejects.toMatchObject({
            code: 'INVALID_ARGUMENT',
            data: {
                statusCode: 400,
                requestId: 'req_1',
                details: { reason: 'invalid_subject' },
            },
        })
    })

    it('streams config watch events with cursor ids and maps cursor errors', async () => {
        const fake = fakeRepository()
        const hub = new SnapshotWatchHub()
        const context = contextWith({
            token: token(),
            repository: fake.repository,
            hub,
        })
        const stream = await callProcedure<
            AsyncIterable<RuntimeConfigWatchEvent>
        >(controller.configWatch(), { query: {} }, context)
        const iterator = stream[Symbol.asyncIterator]()
        const first = await iterator.next()
        expect(first.done).toBe(false)
        expect(first.value).toMatchObject({
            revision: 'plan_hash_1',
            changedKeys: expect.arrayContaining(['logLevel']),
        })
        expect(getEventMeta(first.value)?.id).toMatch(/^config_/)
        await iterator.return?.()

        await expect(
            callProcedure(
                controller.configWatch(),
                { query: { after: 'bogus' } },
                contextWith({ token: token() })
            )
        ).rejects.toMatchObject({
            code: 'INVALID_ARGUMENT',
            data: {
                statusCode: 400,
                requestId: 'req_1',
                details: { reason: 'invalid_cursor' },
            },
        })
    })

    it('streams flags watch events and maps listener failures to 503', async () => {
        const fake = fakeRepository({ listener: false })
        await expect(
            callProcedure(
                controller.flagsWatch(),
                { query: {} },
                contextWith({ token: token(), repository: fake.repository })
            )
        ).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                requestId: 'req_1',
                details: { reason: 'runtime_app_unavailable' },
            },
        })

        const healthy = fakeRepository()
        const stream = await callProcedure<
            AsyncIterable<RuntimeFlagWatchEvent>
        >(
            controller.flagsWatch(),
            { query: {} },
            contextWith({
                token: token(),
                repository: healthy.repository,
                subject: 'subject-1',
            })
        )
        const iterator = stream[Symbol.asyncIterator]()
        const first = await iterator.next()
        expect(first.value).toMatchObject({
            subjectId: 'subject-1',
            changedKeys: ['checkout.new'],
        })
        expect(getEventMeta(first.value)?.id).toMatch(/^flags_/)
        await iterator.return?.()
        expect(healthy.closeListener).toHaveBeenCalled()
    })
})
