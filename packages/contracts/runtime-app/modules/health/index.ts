import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { RouteBuilder, standard } from '@deployer/orpc-utils'

import {
    runtimeErrorContracts,
    runtimePayloadTooLargeError,
} from '../meta/protocol'

export const RUNTIME_HEALTH_SUPPORTED_RUNNERS = [
    'node-agent',
    'process',
    'container',
] as const

export const RUNTIME_HEALTH_MAX_COMPONENTS = 32
export const RUNTIME_HEALTH_MAX_DEPENDENCIES = 32
export const RUNTIME_HEALTH_MAX_DETAILS_BYTES = 16 * 1024
export const RUNTIME_HEALTH_REPORT_MAX_BYTES = 64 * 1024
export const RUNTIME_HEALTH_HISTORY_LIMIT_MAX = 200
export const RUNTIME_HEALTH_HISTORY_LIMIT_DEFAULT = 50

export const runtimeHealthLivenessSchema = z.enum(['alive', 'dead', 'unknown'])

export const runtimeHealthReadinessSchema = z.enum([
    'ready',
    'degraded',
    'not_ready',
    'unknown',
])

export const runtimeHealthDependencyStatusSchema = z.enum([
    'healthy',
    'unhealthy',
    'unknown',
])

export const runtimeHealthTransitionSchema = z.enum([
    'first',
    'changed',
    'unchanged',
])

export const runtimeHealthDependencySchema = z.object({
    name: z.string().trim().min(1).max(100),
    status: runtimeHealthDependencyStatusSchema,
    details: z.record(z.string(), z.unknown()).optional(),
})

export const runtimeHealthComponentSchema = z.object({
    name: z.string().trim().min(1).max(100),
    liveness: runtimeHealthLivenessSchema,
    readiness: runtimeHealthReadinessSchema,
    dependencies: z
        .array(runtimeHealthDependencySchema)
        .max(RUNTIME_HEALTH_MAX_DEPENDENCIES)
        .optional(),
    details: z.record(z.string(), z.unknown()).optional(),
})

export const runtimeHealthReportInputSchema = z.object({
    runner: z.string().trim().min(1).max(64),
    reportedAt: z.iso.datetime().optional(),
    components: z
        .array(runtimeHealthComponentSchema)
        .min(1)
        .max(RUNTIME_HEALTH_MAX_COMPONENTS),
    details: z.record(z.string(), z.unknown()).optional(),
})

export const runtimeHealthReportSchema = z.object({
    id: z.string(),
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    environmentId: z.string().nullable(),
    runner: z.string(),
    liveness: runtimeHealthLivenessSchema,
    readiness: runtimeHealthReadinessSchema,
    transition: runtimeHealthTransitionSchema,
    previousReadiness: runtimeHealthReadinessSchema.nullable(),
    components: z.array(runtimeHealthComponentSchema),
    dependencies: z.array(runtimeHealthDependencySchema),
    details: z.record(z.string(), z.unknown()).nullable(),
    reportedAt: z.iso.datetime(),
    receivedAt: z.iso.datetime(),
})

export const runtimeHealthProbeSchema = z.object({
    status: z.enum(['healthy', 'unhealthy', 'unknown', 'starting']),
    checkedAt: z.iso.datetime().nullable(),
    source: z.enum(['probe', 'none']),
})

export const runtimeHealthHistoryQuerySchema = z.object({
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(RUNTIME_HEALTH_HISTORY_LIMIT_MAX)
        .default(RUNTIME_HEALTH_HISTORY_LIMIT_DEFAULT),
    cursor: z.string().min(1).max(512).optional(),
})

export const runtimeHealthHistoryPageSchema = z.object({
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    state: z.enum(['ready', 'degraded', 'not_ready', 'unknown']),
    source: z.enum(['report', 'probe', 'none']),
    latestReport: runtimeHealthReportSchema.nullable(),
    latestProbe: runtimeHealthProbeSchema,
    reports: z.array(runtimeHealthReportSchema),
    nextCursor: z.string().nullable(),
    truncated: z.boolean(),
    generatedAt: z.iso.datetime(),
})

export const runtimeHealthGetContract = standard
    .zod(runtimeHealthHistoryPageSchema, 'runtimeHealthHistoryPage')
    .list()
    .path('/v1/health')
    .input((b) => b.query(runtimeHealthHistoryQuerySchema))
    .output(runtimeHealthHistoryPageSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeHealthReportContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/health/report',
})
    .input((b) => b.body(runtimeHealthReportInputSchema))
    .output(runtimeHealthReportSchema)
    .errors((e) => [
        ...runtimeErrorContracts(e),
        runtimePayloadTooLargeError(e),
    ])
    .build()

export const runtimeHealthContract = oc.router({
    get: runtimeHealthGetContract,
    report: runtimeHealthReportContract,
})

export type RuntimeHealthContract = typeof runtimeHealthContract
