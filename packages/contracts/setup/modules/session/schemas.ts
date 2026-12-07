import z from 'zod/v4'

import {
    setupMeshJoinInputSchema,
    setupMeshJoinResultSchema,
    setupMeshStatusSchema,
    setupMeshTokenInputSchema,
    setupMeshTokenResultSchema,
    setupProbeDbResultSchema,
    setupStepSchema,
} from '@deployer/contracts-entities'

import { sealedSecretSchema } from '../security'

export const setupRunStatusSchema = z.enum([
    'idle',
    'draft',
    'ready',
    'applying',
    'succeeded',
    'failed',
    'cancelled',
])
export type SetupRunStatus = z.output<typeof setupRunStatusSchema>

export const setupRunPhaseSchema = z.enum([
    'preflight',
    'clustering',
    'installing',
    'booting',
    'handover',
    'verifying',
    'withdrawn',
])
export type SetupRunPhase = z.output<typeof setupRunPhaseSchema>

export const setupIssueSchema = z.object({
    path: z.array(z.string()),
    message: z.string(),
    code: z.string().optional(),
})
export type SetupIssue = z.output<typeof setupIssueSchema>

export const setupValidationViewSchema = z.object({
    revision: z.number().int().nonnegative(),
    valid: z.boolean(),
    issues: z.array(setupIssueSchema),
})
export type SetupValidationView = z.output<typeof setupValidationViewSchema>

export const setupRevisionsViewSchema = z.object({
    latest: z.number().int().nonnegative(),
    applied: z.number().int().nonnegative().nullable(),
    editing: z.number().int().nonnegative().nullable(),
    applying: z.number().int().nonnegative().nullable(),
    stale: z.number().int().nonnegative().nullable(),
    lastFailed: z.number().int().nonnegative().nullable(),
})

export const setupConfigurationUpdateSchema = z.object({
    revision: z.number().int().positive(),
    commandId: z.string().min(1),
    /** Typed non-secret patch. Secrets travel only in `secrets`. */
    patch: z.record(z.string(), z.json()),
    secrets: z.array(sealedSecretSchema).default([]),
})
export type SetupConfigurationUpdate = z.output<
    typeof setupConfigurationUpdateSchema
>

export const setupApplyInputSchema = z.object({
    revision: z.number().int().positive(),
    operationId: z.string().min(1),
    retry: z.boolean().optional(),
})
export type SetupApplyInput = z.output<typeof setupApplyInputSchema>

export const setupCancelInputSchema = z.object({
    operationId: z.string().optional(),
})

export const setupRetryInputSchema = z.object({
    operationId: z.string().min(1),
})

export const setupEventSchema = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('snapshot'),
        sequence: z.number().int().nonnegative(),
        snapshot: z.lazy(() => setupSnapshotSchema),
    }),
    z.object({
        type: z.literal('step'),
        sequence: z.number().int().nonnegative(),
        step: setupStepSchema,
    }),
    z.object({
        type: z.literal('log'),
        sequence: z.number().int().nonnegative(),
        stepId: z.string(),
        level: z.enum(['debug', 'info', 'warn', 'error']),
        message: z.string(),
    }),
    z.object({
        type: z.literal('state'),
        sequence: z.number().int().nonnegative(),
        status: setupRunStatusSchema,
        phase: setupRunPhaseSchema.nullable(),
        message: z.string().optional(),
    }),
    z.object({
        type: z.literal('terminal'),
        sequence: z.number().int().nonnegative(),
        status: z.enum(['succeeded', 'failed', 'cancelled']),
        message: z.string().optional(),
    }),
    z.object({
        type: z.literal('heartbeat'),
        sequence: z.number().int().nonnegative(),
        at: z.string(),
    }),
])
export type SetupEvent = z.output<typeof setupEventSchema>

export const setupGateViewSchema = z.object({
    open: z.boolean(),
    openedAt: z.string().nullable(),
})

export const setupNodeViewSchema = z.object({
    nodeId: z.string().nullable(),
    configuredAt: z.string().nullable(),
    setupState: z.string().nullable(),
})

export const setupVersionsViewSchema = z.object({
    deployment: z.string().nullable(),
    cli: z.string().nullable(),
    protocol: z.number().int().positive(),
    ui: z.string().nullable(),
})

export const setupDestinationViewSchema = z.object({
    url: z.string().nullable(),
    kind: z.enum(['dashboard', 'api-console', 'none']).nullable(),
})

export const setupPreflightReportSchema = z.object({
    ready: z.boolean(),
    checks: z.array(
        z.object({
            id: z.string(),
            label: z.string(),
            status: z.enum(['ok', 'warn', 'fail', 'skipped']),
            detail: z.string().optional(),
        })
    ),
})

export const setupSnapshotSchema = z.object({
    runId: z.string(),
    revision: z.number().int().nonnegative(),
    revisions: setupRevisionsViewSchema,
    status: setupRunStatusSchema,
    phase: setupRunPhaseSchema.nullable(),
    operationId: z.string().nullable(),
    progressPercent: z.number().int().min(0).max(100),
    steps: z.array(setupStepSchema),
    issues: z.array(setupIssueSchema),
    gate: setupGateViewSchema,
    node: setupNodeViewSchema,
    versions: setupVersionsViewSchema,
    destination: setupDestinationViewSchema,
    capabilities: z.object({
        strategies: z.array(z.enum(['local', 'remote'])),
    }),
    error: z
        .object({
            code: z.string(),
            message: z.string(),
            retryable: z.boolean(),
        })
        .nullable()
        .optional(),
})
export type SetupSnapshot = z.output<typeof setupSnapshotSchema>

export const setupSessionDraftSchema = z.object({
    revision: z.number().int().nonnegative(),
    configuration: z.record(z.string(), z.json()),
    secrets: z.array(z.string()).default([]),
})

export const setupSessionHealthSchema = z.object({
    status: z.enum(['ok', 'degraded']),
    protocolVersion: z.number().int().positive(),
    setupState: z.string(),
})

/** Re-export the setup-domain payloads the session contract also carries. */
export {
    setupMeshJoinInputSchema,
    setupMeshJoinResultSchema,
    setupMeshStatusSchema,
    setupMeshTokenInputSchema,
    setupMeshTokenResultSchema,
    setupProbeDbResultSchema,
}
