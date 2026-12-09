import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    planEntitlementsSchema,
    projectPlanIdSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { usageRangeSchema, usageSeriesSchema } from './usage'

/**
 * Metering — the measured consumption screen and the project quota admin.
 *
 * A figure is `null` when no source measured it. The runtime reports
 * `sampleCount: 0` when no sample answered; the BFF keeps the figure null in
 * that case instead of turning "unknown" into "zero". `notChecked` names the
 * leg that failed; `denied` names one this caller may not read.
 */
export const meteringSourceSchema = z.enum(['runtime', 'projects', 'releases'])
export type MeteringSource = z.output<typeof meteringSourceSchema>

export const meteringFiguresSchema = z.object({
    cpuHours: z.number().nullable(),
    memoryGibHours: z.number().nullable(),
    egressBytes: z.number().nullable(),
    storageBytes: z.number().nullable(),
    runningReplicas: z.number().int().nullable(),
    /** Cumulative bytes the registry blob GC reclaimed; null when the runtime did not answer. */
    reclaimedBytes: z.number().nullable(),
})
export type MeteringFigures = z.output<typeof meteringFiguresSchema>

export const meteringGroupRowSchema = z.object({
    projectId: z.uuid(),
    projectName: z.string().nullable(),
    serviceId: z.uuid(),
    serviceName: z.string().nullable(),
    environment: z.string(),
    cpuHours: z.number().nullable(),
    memoryGibHours: z.number().nullable(),
    egressBytes: z.number().nullable(),
    storageBytes: z.number().nullable(),
    runningReplicas: z.number().int().nullable(),
    /** Releases in the same window, when identity answered; null otherwise. */
    releases: z.number().int().nullable(),
    rollbacks: z.number().int().nullable(),
})
export type MeteringGroupRow = z.output<typeof meteringGroupRowSchema>

export const meteringEntitlementsSchema = planEntitlementsSchema
export type MeteringEntitlements = z.output<typeof meteringEntitlementsSchema>

export const meteringEntitlementUsageSchema = z.object({
    /** People on the project, owner included. */
    seats: z.number().int().nonnegative(),
    /** Live projects the owner holds, across every plan. */
    projects: z.number().int().nonnegative(),
    services: z.number().int().nonnegative(),
    /** Queued + running deployments; compared to the concurrency entitlement. */
    liveDeployments: z.number().int().nonnegative(),
    /** Deployment attempts in the current calendar month. */
    deploymentsThisMonth: z.number().int().nonnegative(),
    /** Measured volume + artifact bytes; null when no source measured it. */
    storageBytes: z.number().nullable(),
})
export type MeteringEntitlementUsage = z.output<
    typeof meteringEntitlementUsageSchema
>

export const meteringQuotaRowSchema = z.object({
    projectId: z.uuid(),
    projectName: z.string(),
    /** The capacity plan the project is on. */
    planId: projectPlanIdSchema,
    planName: z.string(),
    /** The plan's hard ceilings. */
    entitlements: meteringEntitlementsSchema,
    /** What the project holds now, measured where a source exists. */
    usage: meteringEntitlementUsageSchema,
    /** Explicit hard caps; null means the legacy default (or no cap) applies. */
    maxCpuLimit: z.string().nullable(),
    maxMemoryLimit: z.string().nullable(),
    maxReplicasPerService: z.number().int().nullable(),
    maxStorageBytes: z.number().int().nullable(),
    /** The existing service-count quota; it is always enforced. */
    maxServicesPerProject: z.number().int(),
    /** What the project holds now, from the project service's own count. */
    currentServices: z.number().int(),
    /** The same window as the screen, scoped to this project. */
    cpuHours: z.number().nullable(),
    memoryGibHours: z.number().nullable(),
    storageBytes: z.number().nullable(),
    /** Releases in the same window, when identity answered; null otherwise. */
    releases: z.number().int().nullable(),
})
export type MeteringQuotaRow = z.output<typeof meteringQuotaRowSchema>

export const meteringScreenSchema = z.object({
    range: usageRangeSchema,
    resolution: z.enum(['hour', 'day']),
    figures: meteringFiguresSchema,
    series: z.object({
        cpu: usageSeriesSchema.nullable(),
        memory: usageSeriesSchema.nullable(),
        egress: usageSeriesSchema.nullable(),
    }),
    groups: z.array(meteringGroupRowSchema),
    quotas: z.array(meteringQuotaRowSchema),
    notChecked: z.array(meteringSourceSchema),
    denied: z.array(meteringSourceSchema),
    generatedAt: z.string(),
})
export type MeteringScreen = z.output<typeof meteringScreenSchema>

export const meteringQuerySchema = z.object({
    range: usageRangeSchema.default('30d'),
})
export type MeteringQuery = z.output<typeof meteringQuerySchema>

export const meteringQuotaUpdateInputSchema = z.object({
    projectId: z.uuid(),
    /** Move the project onto another plan (platform-admin action). */
    planId: projectPlanIdSchema.optional(),
    maxCpuLimit: z.string().min(1).nullable().optional(),
    maxMemoryLimit: z.string().min(1).nullable().optional(),
    maxReplicasPerService: z.int().min(1).max(100).nullable().optional(),
    maxServicesPerProject: z.int().min(1).max(100).optional(),
    maxStorageBytes: z.number().int().nonnegative().nullable().optional(),
})
export type MeteringQuotaUpdateInput = z.output<
    typeof meteringQuotaUpdateInputSchema
>

export const meteringQuotaUpdatedSchema = z.object({
    projectId: z.uuid(),
    planId: projectPlanIdSchema,
    maxCpuLimit: z.string().nullable(),
    maxMemoryLimit: z.string().nullable(),
    maxReplicasPerService: z.number().int().nullable(),
    maxStorageBytes: z.number().int().nullable(),
    maxServicesPerProject: z.number().int(),
})
export type MeteringQuotaUpdated = z.output<typeof meteringQuotaUpdatedSchema>

const screenOps = standard.zod(meteringScreenSchema, 'metering')
const quotaOps = standard.zod(meteringQuotaUpdatedSchema, 'meteringQuota')

export const meteringGetContract = screenOps
    .list()
    .path('/metering')
    .input((input) => input.query(meteringQuerySchema))
    .output(meteringScreenSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const meteringQuotaUpdateContract = quotaOps
    .create()
    .path('/metering/quotas/update')
    .input((b) => b.body(meteringQuotaUpdateInputSchema))
    .output(meteringQuotaUpdatedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffMeteringContract = oc.router({
    get: meteringGetContract,
    quotaUpdate: meteringQuotaUpdateContract,
})
