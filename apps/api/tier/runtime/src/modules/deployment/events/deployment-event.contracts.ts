import * as z from 'zod'

import {
    deploymentStatusSchema,
    deploymentPhaseSchema,
    deploymentLogSchema,
    deploymentNodeLifecycleEventSchema,
    deploymentSchema,
} from '@deployer/contracts-entities'
import { contractBuilder } from '@deployer/events'

export const deploymentEventContracts = {
    deploymentTriggered: contractBuilder()
        .input(z.object({ serviceId: z.string() }))
        .output(
            z.object({
                serviceId: z.string(),
                deployment: deploymentSchema,
                timestamp: z.string(),
            })
        )
        .build(),

    serviceStatusChanged: contractBuilder()
        .input(z.object({ serviceId: z.string() }))
        .output(
            z.object({
                serviceId: z.string(),
                deploymentId: z.string(),
                status: deploymentStatusSchema,
                timestamp: z.string(),
            })
        )
        .build(),

    statusChanged: contractBuilder()
        .input(z.object({ deploymentId: z.string() }))
        .output(
            z.object({
                deploymentId: z.string(),
                status: deploymentStatusSchema,
                previousStatus: deploymentStatusSchema.nullable(),
                phase: deploymentPhaseSchema.nullable().optional(),
                timestamp: z.string(),
            })
        )
        .build(),

    phaseUpdated: contractBuilder()
        .input(z.object({ deploymentId: z.string() }))
        .output(
            z.object({
                deploymentId: z.string(),
                phase: deploymentPhaseSchema,
                progress: z.number().int().min(0).max(100),
                timestamp: z.string(),
            })
        )
        .build(),

    logAppended: contractBuilder()
        .input(z.object({ deploymentId: z.string() }))
        .output(deploymentLogSchema)
        .build(),

    /**
     * One node's step in a deployment run's lifecycle (start/success/fail/retry/rollback).
     *
     * It travels on the SAME typed bus as the deployment's status, phase and logs: the lifecycle
     * stream is `emitNodeLifecycleEvent` → this event → the subscriber, not a second in-memory
     * path. The run id is the event key, so one run's live stream never sees another run's events.
     */
    nodeLifecycleEvent: contractBuilder()
        .input(z.object({ runId: z.string() }))
        .output(deploymentNodeLifecycleEventSchema)
        .build(),

    rollbackStarted: contractBuilder()
        .input(z.object({ serviceId: z.string() }))
        .output(
            z.object({
                serviceId: z.string(),
                fromDeploymentId: z.string(),
                toDeploymentId: z.string(),
                timestamp: z.string(),
            })
        )
        .build(),

    rollbackCompleted: contractBuilder()
        .input(z.object({ serviceId: z.string() }))
        .output(
            z.object({
                serviceId: z.string(),
                fromDeploymentId: z.string(),
                toDeploymentId: z.string(),
                success: z.boolean(),
                timestamp: z.string(),
            })
        )
        .build(),

    orchestrationPhaseTransition: contractBuilder()
        .input(z.object({ deploymentId: z.string() }))
        .output(
            z.object({
                deploymentId: z.string(),
                fromPhase: deploymentPhaseSchema.optional(),
                toPhase: deploymentPhaseSchema,
                progress: z.number().int().min(0).max(100),
                timestamp: z.string(),
            })
        )
        .build(),

    healthCheckUpdated: contractBuilder()
        .input(z.object({ serviceId: z.string() }))
        .output(
            z.object({
                serviceId: z.string(),
                deploymentId: z.string().optional(),
                status: z.enum(['healthy', 'degraded', 'unhealthy']),
                message: z.string().optional(),
                timestamp: z.string(),
            })
        )
        .build(),

    domainRouteUpdated: contractBuilder()
        .input(z.object({ serviceId: z.string() }))
        .output(
            z.object({
                serviceId: z.string(),
                projectId: z.string().optional(),
                domain: z.string(),
                action: z.enum(['created', 'updated', 'deleted', 'synced']),
                timestamp: z.string(),
            })
        )
        .build(),

    metricsSnapshot: contractBuilder()
        .input(z.object({ deploymentId: z.string() }))
        .output(
            z.object({
                deploymentId: z.string(),
                cpuPercent: z.number().min(0).max(100).optional(),
                memoryMb: z.number().nonnegative().optional(),
                networkRxBytes: z.number().nonnegative().optional(),
                networkTxBytes: z.number().nonnegative().optional(),
                timestamp: z.string(),
            })
        )
        .build(),

    deploymentCancelled: contractBuilder()
        .input(z.object({ serviceId: z.string() }))
        .output(
            z.object({
                serviceId: z.string(),
                deploymentId: z.string(),
                reason: z.string().optional(),
                timestamp: z.string(),
            })
        )
        .build(),

    /**
     * PROJ-089: the production approval lifecycle of a parked deployment — requested on
     * trigger, then approved/rejected/expired. The timeline reads it beside the log rows.
     */
    approvalUpdated: contractBuilder()
        .input(z.object({ deploymentId: z.string() }))
        .output(
            z.object({
                deploymentId: z.string(),
                serviceId: z.string(),
                approvalId: z.string(),
                status: z.enum(['pending', 'approved', 'rejected', 'expired']),
                decidedBy: z.string().nullable(),
                comment: z.string().nullable(),
                expiresAt: z.string(),
                timestamp: z.string(),
            })
        )
        .build(),
} as const

export type DeploymentEventContracts = typeof deploymentEventContracts
