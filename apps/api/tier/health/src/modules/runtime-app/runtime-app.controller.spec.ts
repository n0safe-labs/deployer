import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    RUNTIME_HEALTH_MAX_DETAILS_BYTES,
    signWorkloadAssertion,
    WORKLOAD_ASSERTION_HEADER,
    type RuntimeScope,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'
import type { RuntimeHealthReportRow } from '@deployer/schema/global/health/health'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { HealthRuntimeAppController } from './runtime-app.controller'
import {
    HealthRuntimeAppRepository,
    type HealthRuntimeAppCheckRow,
    type HealthRuntimeAppRepositoryShape,
} from './runtime-app.repository'
import { HealthRuntimeAppService } from './runtime-app.service'

const SECRET = 'test-platform-secret'
const ENV_ID = '00000000-0000-4000-8000-000000000002'
const FIXED_NOW = new Date('2026-12-15T10:00:00.000Z')

const input: WorkloadAssertionInput = {
    aud: 'health',
    sub: 'wl_1',
    serviceId: 'svc_1',
    deploymentId: 'dep_1',
    node: 'node_a',
    projectId: 'prj_1',
    organizationId: 'org_1',
    environment: 'production',
    environmentId: ENV_ID,
    scopes: ['identity'],
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: null,
}

const controller = new HealthRuntimeAppController()

function token(scopes: RuntimeScope[] = ['identity']): string {
    return signWorkloadAssertion(SECRET, { ...input, scopes })
}

function emptyRepository(
    overrides: Partial<HealthRuntimeAppRepositoryShape> = {}
): HealthRuntimeAppRepositoryShape {
    return {
        service: () => Promise.resolve(null),
        latestReport: () => Promise.resolve(null),
        insertReport: () =>
            Promise.reject(new Error('insertReport is not faked')),
        listReports: () => Promise.resolve([]),
        probe: () => Promise.resolve(null),
        ...overrides,
    }
}

function reportRow(
    overrides: Partial<RuntimeHealthReportRow> = {}
): RuntimeHealthReportRow {
    return {
        id: 'rep_1',
        organizationId: 'org_1',
        projectId: 'prj_1',
        serviceId: 'svc_1',
        deploymentId: 'dep_1',
        environmentId: ENV_ID,
        environment: 'production',
        nodeId: 'node_a',
        runner: 'node-agent',
        liveness: 'alive',
        readiness: 'ready',
        previousReadiness: null,
        transition: 'first',
        components: [{ name: 'api', liveness: 'alive', readiness: 'ready' }],
        dependencies: [{ name: 'db', status: 'healthy' }],
        details: null,
        reportedAt: FIXED_NOW,
        receivedAt: FIXED_NOW,
        ...overrides,
    }
}

const reportBody = {
    runner: 'node-agent',
    components: [
        {
            name: 'api',
            liveness: 'alive' as const,
            readiness: 'ready' as const,
            dependencies: [{ name: 'db', status: 'healthy' as const }],
        },
    ],
}

function contextWith(options: {
    token?: string
    repository?: HealthRuntimeAppRepositoryShape
}) {
    const headers = new Headers()
    if (options.token !== undefined) {
        headers.set(WORKLOAD_ASSERTION_HEADER, options.token)
    }
    headers.set('x-request-id', 'req_1')
    return {
        request: new Request('http://svc-health.test/app/v1/context', {
            headers,
        }),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PlatformSecret, {
                    get: () => Effect.succeed(SECRET),
                    accepted: () => Effect.succeed([SECRET]),
                }),
                Context.add(
                    HealthRuntimeAppRepository,
                    options.repository ?? emptyRepository()
                ),
                Context.add(
                    HealthRuntimeAppService,
                    new HealthRuntimeAppService.live({
                        now: () => FIXED_NOW,
                    })
                )
            )
        ),
    }
}

describe('HealthRuntimeAppController', () => {
    it('serves the verified workload context', async () => {
        const result = await callProcedure<unknown>(
            controller.context(),
            {},
            contextWith({ token: token() })
        )
        expect(result).toMatchObject({
            service: 'health',
            audience: 'health',
            workloadId: 'wl_1',
        })
    })

    it('serves the latest service health check', async () => {
        const repository = emptyRepository({
            service: () =>
                Promise.resolve({
                    status: 'healthy',
                    checkedAt: new Date('2026-12-15T10:00:00.000Z'),
                }),
        })
        const result = await callProcedure<unknown>(
            controller.service(),
            {},
            contextWith({
                token: token(),
                repository,
            })
        )
        expect(result).toEqual({
            serviceId: 'svc_1',
            status: 'healthy',
            checkedAt: '2026-12-15T10:00:00.000Z',
        })
    })

    it('reports honest unknown when no check exists', async () => {
        const result = await callProcedure<unknown>(
            controller.service(),
            {},
            contextWith({
                token: token(),
                repository: emptyRepository({
                    service: () => Promise.resolve(null),
                }),
            })
        )
        expect(result).toEqual({
            serviceId: 'svc_1',
            status: 'unknown',
            checkedAt: null,
        })
    })

    it('maps a repository failure to canonical UNAVAILABLE', async () => {
        await expect(
            callProcedure(
                controller.service(),
                {},
                contextWith({
                    token: token(),
                    repository: emptyRepository({
                        service: () => Promise.reject(new Error('db down')),
                    }),
                })
            )
        ).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                code: 'UNAVAILABLE',
                details: { reason: 'domain_unavailable' },
            },
        })
    })

    it('stores a health report with claims tenant context, ignoring body tenant fields', async () => {
        let inserted: RuntimeHealthReportRow | null = null
        const insertReport = vi.fn(
            (
                claims: Parameters<
                    HealthRuntimeAppRepositoryShape['insertReport']
                >[0],
                report: Parameters<
                    HealthRuntimeAppRepositoryShape['insertReport']
                >[1],
                transition: Parameters<
                    HealthRuntimeAppRepositoryShape['insertReport']
                >[2],
                previousReadiness: Parameters<
                    HealthRuntimeAppRepositoryShape['insertReport']
                >[3]
            ) => {
                inserted = reportRow({
                    organizationId: claims.organizationId,
                    projectId: claims.projectId,
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    environmentId: claims.environmentId,
                    environment: claims.environment,
                    nodeId: claims.node,
                    runner: report.runner,
                    liveness: report.liveness,
                    readiness: report.readiness,
                    previousReadiness,
                    transition,
                    components: [...report.components],
                    dependencies: [...report.dependencies],
                    details: report.details ?? null,
                    reportedAt: report.reportedAt,
                })
                return Promise.resolve(inserted)
            }
        )
        const result = await callProcedure<Record<string, unknown>>(
            controller.report(),
            {
                ...reportBody,
                organizationId: 'org_forged',
                serviceId: 'svc_forged',
                deploymentId: 'dep_forged',
                environment: 'forged',
            },
            contextWith({
                token: token(['identity', 'health.report']),
                repository: emptyRepository({ insertReport }),
            })
        )
        expect(result).toMatchObject({
            id: 'rep_1',
            serviceId: 'svc_1',
            deploymentId: 'dep_1',
            environment: 'production',
            environmentId: ENV_ID,
            runner: 'node-agent',
            liveness: 'alive',
            readiness: 'ready',
            transition: 'first',
            previousReadiness: null,
            dependencies: [{ name: 'db', status: 'healthy' }],
            details: null,
            reportedAt: FIXED_NOW.toISOString(),
            receivedAt: FIXED_NOW.toISOString(),
        })
        expect(inserted).toMatchObject({
            organizationId: 'org_1',
            serviceId: 'svc_1',
            deploymentId: 'dep_1',
            environment: 'production',
            environmentId: ENV_ID,
            nodeId: 'node_a',
        })
    })

    it('maps an unsupported runner to FAILED_PRECONDITION 412', async () => {
        await expect(
            callProcedure(
                controller.report(),
                { ...reportBody, runner: 'bogus-runner' },
                contextWith({
                    token: token(['identity', 'health.report']),
                })
            )
        ).rejects.toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                code: 'FAILED_PRECONDITION',
                details: { reason: 'unsupported_runner' },
            },
        })
    })

    it('maps oversized details and report payloads to PAYLOAD_TOO_LARGE 413', async () => {
        const context = contextWith({
            token: token(['identity', 'health.report']),
        })
        await expect(
            callProcedure(
                controller.report(),
                {
                    ...reportBody,
                    details: {
                        blob: 'x'.repeat(RUNTIME_HEALTH_MAX_DETAILS_BYTES + 1),
                    },
                },
                context
            )
        ).rejects.toMatchObject({
            code: 'PAYLOAD_TOO_LARGE',
            data: {
                statusCode: 413,
                code: 'RESOURCE_EXHAUSTED',
                reason: 'payload_too_large',
                orpcCode: 'PAYLOAD_TOO_LARGE',
                requestId: 'req_1',
                details: { reason: 'payload_too_large' },
            },
        })

        await expect(
            callProcedure(
                controller.report(),
                {
                    runner: 'node-agent',
                    components: Array.from({ length: 32 }, (_, index) => ({
                        name: `component-${String(index)}`,
                        liveness: 'alive',
                        readiness: 'ready',
                        details: { blob: 'x'.repeat(2500) },
                    })),
                },
                context
            )
        ).rejects.toMatchObject({
            code: 'PAYLOAD_TOO_LARGE',
            data: {
                statusCode: 413,
                code: 'RESOURCE_EXHAUSTED',
                reason: 'payload_too_large',
            },
        })
    })

    it('rejects malformed report bodies at the contract boundary', async () => {
        await expect(
            callProcedure(
                controller.report(),
                { runner: 'node-agent', components: [] },
                contextWith({
                    token: token(['identity', 'health.report']),
                })
            )
        ).rejects.toMatchObject({
            code: 'BAD_REQUEST',
        })
    })

    it('maps report storage failures to UNAVAILABLE 503', async () => {
        await expect(
            callProcedure(
                controller.report(),
                reportBody,
                contextWith({
                    token: token(['identity', 'health.report']),
                    repository: emptyRepository({
                        latestReport: () =>
                            Promise.reject(new Error('db down')),
                    }),
                })
            )
        ).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                code: 'UNAVAILABLE',
                details: { reason: 'domain_unavailable' },
            },
        })
    })

    it('serves an honest unknown history with no report or probe', async () => {
        const result = await callProcedure<Record<string, unknown>>(
            controller.history(),
            { query: { limit: 10 } },
            contextWith({
                token: token(['identity', 'health.read']),
            })
        )
        expect(result).toEqual({
            serviceId: 'svc_1',
            deploymentId: 'dep_1',
            environment: 'production',
            state: 'unknown',
            source: 'none',
            latestReport: null,
            latestProbe: {
                status: 'unknown',
                checkedAt: null,
                source: 'none',
            },
            reports: [],
            nextCursor: null,
            truncated: false,
            generatedAt: FIXED_NOW.toISOString(),
        })
    })

    it('serves report-backed history with probe context and pages with cursor', async () => {
        const probe: HealthRuntimeAppCheckRow = {
            status: 'healthy',
            checkedAt: new Date('2026-12-15T09:00:00.000Z'),
        }
        const rows = [
            reportRow({
                id: 'rep_2',
                readiness: 'degraded',
                previousReadiness: 'ready',
                transition: 'changed',
                receivedAt: new Date('2026-12-15T09:30:00.000Z'),
            }),
            reportRow({
                id: 'rep_1',
                receivedAt: new Date('2026-12-15T09:00:00.000Z'),
            }),
        ]
        const listReports = vi.fn(
            (
                _claims: Parameters<
                    HealthRuntimeAppRepositoryShape['listReports']
                >[0],
                query: Parameters<
                    HealthRuntimeAppRepositoryShape['listReports']
                >[1]
            ) =>
                Promise.resolve(
                    query.cursor === null || query.cursor === undefined
                        ? rows
                        : []
                )
        )
        const result = await callProcedure<Record<string, unknown>>(
            controller.history(),
            { query: { limit: 1 } },
            contextWith({
                token: token(['identity', 'health.read']),
                repository: emptyRepository({
                    listReports,
                    probe: () => Promise.resolve(probe),
                }),
            })
        )
        expect(result).toMatchObject({
            state: 'degraded',
            source: 'report',
            truncated: true,
            latestReport: { id: 'rep_2' },
            latestProbe: {
                status: 'healthy',
                checkedAt: '2026-12-15T09:00:00.000Z',
                source: 'probe',
            },
            reports: [{ id: 'rep_2' }],
        })
        expect(typeof result.nextCursor).toBe('string')
        expect(listReports).toHaveBeenCalledWith(
            expect.objectContaining({
                organizationId: 'org_1',
                serviceId: 'svc_1',
                deploymentId: 'dep_1',
                environmentId: ENV_ID,
            }),
            { limit: 1, cursor: null }
        )
    })

    it('maps a malformed history cursor to INVALID_ARGUMENT 400', async () => {
        await expect(
            callProcedure(
                controller.history(),
                { query: { limit: 10, cursor: 'not-a-cursor' } },
                contextWith({
                    token: token(['identity', 'health.read']),
                })
            )
        ).rejects.toMatchObject({
            code: 'INVALID_ARGUMENT',
            data: {
                statusCode: 400,
                code: 'INVALID_ARGUMENT',
                details: { reason: 'invalid_cursor' },
            },
        })
    })

    it('maps history storage failures to UNAVAILABLE 503', async () => {
        await expect(
            callProcedure(
                controller.history(),
                { query: { limit: 10 } },
                contextWith({
                    token: token(['identity', 'health.read']),
                    repository: emptyRepository({
                        listReports: () => Promise.reject(new Error('db down')),
                    }),
                })
            )
        ).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                code: 'UNAVAILABLE',
                details: { reason: 'domain_unavailable' },
            },
        })
    })

    it('requires a signed assertion and the route scope for report and history', async () => {
        await expect(
            callProcedure(controller.report(), reportBody, contextWith({}))
        ).rejects.toMatchObject({
            code: 'UNAUTHENTICATED',
            data: {
                statusCode: 401,
                details: { reason: 'WORKLOAD_ASSERTION_MISSING' },
            },
        })
        await expect(
            callProcedure(
                controller.report(),
                reportBody,
                contextWith({ token: token(['identity']) })
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: {
                statusCode: 403,
                details: { reason: 'scope_missing' },
            },
        })
        await expect(
            callProcedure(
                controller.history(),
                { query: { limit: 10 } },
                contextWith({})
            )
        ).rejects.toMatchObject({
            code: 'UNAUTHENTICATED',
            data: {
                statusCode: 401,
                details: { reason: 'WORKLOAD_ASSERTION_MISSING' },
            },
        })
        await expect(
            callProcedure(
                controller.history(),
                { query: { limit: 10 } },
                contextWith({ token: token(['identity']) })
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: {
                statusCode: 403,
                details: { reason: 'scope_missing' },
            },
        })
    })
})
