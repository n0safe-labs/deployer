import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Executable runbooks, served by the runtime.
 *
 * ── WHY A RUNTIME SURFACE ──────────────────────────────────────────────────
 * A runbook's actions address containers, deployments and swarm services the
 * runtime already owns. The BFF composes the screens; the rules (approval gate,
 * retries, dry-run, real adapters) live here, beside the resources they touch.
 *
 * ── WHY THE RUN IS A SEPARATE ENTITY ───────────────────────────────────────
 * Triggering is not the same as succeeding. A run is written before the first
 * side effect, each action records its own typed outcome, and the run's status
 * is derived from those rows — `partial` exists exactly so a run with one
 * failed action never renders as a green success.
 */

export const runbookTriggerKindSchema = z.enum([
    'manual',
    'alert',
    'incident',
    'schedule',
    'webhook',
])

export const runbookActionKindSchema = z.enum([
    'restart',
    'redeploy',
    'scale',
    'rollback',
    'run_command',
    'webhook',
    'approval',
    'wait',
])

export const runbookRunStatusSchema = z.enum([
    'pending_approval',
    'queued',
    'running',
    'succeeded',
    'partial',
    'failed',
    'cancelled',
    'dry_run',
])

export const runbookActionRunStatusSchema = z.enum([
    'pending',
    'running',
    'succeeded',
    'failed',
    'skipped',
    'dry_run',
    'unsupported',
])

export const runbookApprovalStatusSchema = z.enum([
    'pending',
    'approved',
    'rejected',
    'expired',
])

const jsonObjectSchema = z.record(z.string(), z.unknown())

export const runbookActionSchema = z.object({
    id: z.uuid(),
    position: z.number().int().min(0),
    kind: runbookActionKindSchema,
    /** Secrets are redacted before this leaves the service (`webhook` headers, `run_command`). */
    config: jsonObjectSchema,
    continueOnFailure: z.boolean(),
    retries: z.number().int().min(0),
    timeoutSeconds: z.number().int().positive().nullable(),
    createdAt: z.string(),
})

export const runbookApprovalSchema = z.object({
    id: z.uuid(),
    runbookId: z.uuid(),
    runId: z.uuid(),
    /** Set for a step-level `approval` action gate; null for the run-level gate. */
    actionRunId: z.uuid().nullable(),
    requestedBy: z.string().nullable(),
    approverUserIds: z.array(z.string()),
    status: runbookApprovalStatusSchema,
    decidedBy: z.string().nullable(),
    decidedAt: z.string().nullable(),
    comment: z.string().nullable(),
    expiresAt: z.string().nullable(),
    createdAt: z.string(),
})

export const runbookEventSchema = z.object({
    id: z.number().int().min(0),
    runId: z.uuid().nullable(),
    runbookId: z.uuid(),
    kind: z.string(),
    actor: z.string().nullable(),
    detail: jsonObjectSchema,
    createdAt: z.string(),
})

export const runbookSchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    projectId: z.string().nullable(),
    serviceId: z.uuid().nullable(),
    name: z.string(),
    description: z.string(),
    enabled: z.boolean(),
    triggerKind: runbookTriggerKindSchema,
    triggerConfig: jsonObjectSchema,
    approvalRequired: z.boolean(),
    approverUserIds: z.array(z.string()),
    dryRunDefault: z.boolean(),
    retryLimit: z.number().int().min(0),
    timeoutSeconds: z.number().int().positive(),
    rowVersion: z.number().int().min(1),
    createdBy: z.string().nullable(),
    actions: z.array(runbookActionSchema),
    /**
     * A stored configuration that the trigger could not run (`approval_required`
     * with no approvers, an unparseable cron). Null when the book is runnable.
     */
    warning: z.string().nullable(),
    /** The next schedule occurrence, computed server-side; null for other triggers. */
    nextRunAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

export const runbookRunSchema = z.object({
    id: z.uuid(),
    runbookId: z.uuid(),
    organizationId: z.string(),
    status: runbookRunStatusSchema,
    trigger: runbookTriggerKindSchema,
    dryRun: z.boolean(),
    actor: jsonObjectSchema.nullable(),
    approvalId: z.uuid().nullable(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    error: z.string().nullable(),
    summary: jsonObjectSchema,
    createdAt: z.string(),
})

export const runbookActionRunSchema = z.object({
    id: z.uuid(),
    runId: z.uuid(),
    actionId: z.uuid().nullable(),
    position: z.number().int().min(0),
    kind: runbookActionKindSchema,
    status: runbookActionRunStatusSchema,
    attempts: z.number().int().min(0),
    /** The typed outcome, including the per-attempt log; null only while pending/running. */
    outcome: jsonObjectSchema.nullable(),
    error: z.string().nullable(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    createdAt: z.string(),
})

export const runbookRunDetailSchema = z.object({
    run: runbookRunSchema,
    actions: z.array(runbookActionRunSchema),
    approval: runbookApprovalSchema.nullable(),
    events: z.array(runbookEventSchema),
})

export const runbookActionInputSchema = z
    .object({
        kind: runbookActionKindSchema,
        config: jsonObjectSchema.default({}),
        continueOnFailure: z.boolean().default(false),
        retries: z.number().int().min(0).max(20).default(0),
        timeoutSeconds: z
            .number()
            .int()
            .min(1)
            .max(86_400)
            .nullable()
            .optional(),
    })
    .strict()

const runbookNameSchema = z
    .string()
    .min(1)
    .max(120)
    .regex(
        /^[a-zA-Z0-9][a-zA-Z0-9 _.-]*$/,
        'letters, digits, space, _, . and -, starting with a letter or digit'
    )

const runbookApproverSchema = z.string().min(1).max(128)

const runbookCreateBodyBaseSchema = z
    .object({
        name: runbookNameSchema,
        description: z.string().max(4_000).default(''),
        /** Optional project scope; a service id fills it in when omitted. */
        projectId: z.string().min(1).max(64).optional(),
        serviceId: z.uuid().optional(),
        enabled: z.boolean().default(true),
        triggerKind: runbookTriggerKindSchema.default('manual'),
        triggerConfig: jsonObjectSchema.default({}),
        approvalRequired: z.boolean().default(false),
        approverUserIds: z.array(runbookApproverSchema).max(50).default([]),
        dryRunDefault: z.boolean().default(false),
        retryLimit: z.number().int().min(0).max(20).default(0),
        timeoutSeconds: z.number().int().min(1).max(86_400).default(300),
        actions: z.array(runbookActionInputSchema).max(50).default([]),
    })
    .strict()

export const runbookCreateBodySchema = runbookCreateBodyBaseSchema

export const runbookUpdateBodySchema = z
    .object({
        name: runbookNameSchema.optional(),
        description: z.string().max(4_000).optional(),
        enabled: z.boolean().optional(),
        triggerKind: runbookTriggerKindSchema.optional(),
        triggerConfig: jsonObjectSchema.optional(),
        approvalRequired: z.boolean().optional(),
        approverUserIds: z.array(runbookApproverSchema).max(50).optional(),
        dryRunDefault: z.boolean().optional(),
        retryLimit: z.number().int().min(0).max(20).optional(),
        timeoutSeconds: z.number().int().min(1).max(86_400).optional(),
        /** When present, replaces the ordered actions atomically. */
        actions: z.array(runbookActionInputSchema).max(50).optional(),
        /** Optimistic concurrency: an edit made against a stale read is refused. */
        expectedRowVersion: z.number().int().min(1),
    })
    .strict()

export const runbookReplaceActionsBodySchema = z
    .object({
        actions: z.array(runbookActionInputSchema).max(50),
    })
    .strict()

const runbookOps = standard.zod(runbookSchema, 'runbook')
const runbookRunOps = standard.zod(runbookRunSchema, 'runbookRun')
const runbookApprovalOps = standard.zod(
    runbookApprovalSchema,
    'runbookApproval'
)

export const runbookListContract = runbookOps
    .list()
    .path('/runbooks')
    .input((b) =>
        b.query(
            z.object({
                projectId: z.string().min(1).max(64).optional(),
                serviceId: z.uuid().optional(),
                triggerKind: runbookTriggerKindSchema.optional(),
                limit: z.number().int().min(1).max(200).default(50),
            })
        )
    )
    .output(z.object({ data: z.array(runbookSchema) }))
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runbookGetContract = runbookOps
    .read()
    .path('/runbooks/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(runbookSchema)
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runbookCreateContract = runbookOps
    .create()
    .path('/runbooks')
    .input((b) => b.body(runbookCreateBodySchema))
    .output(runbookSchema)
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runbookUpdateContract = runbookOps
    .patch()
    .path('/runbooks/{id}')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(runbookUpdateBodySchema)
    )
    .output(runbookSchema)
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runbookDeleteContract = runbookOps
    .delete()
    .path('/runbooks/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(z.object({ deleted: z.literal(true) }))
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runbookListActionsContract = runbookOps
    .read()
    .path('/runbooks/{id}/actions')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(z.object({ data: z.array(runbookActionSchema) }))
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Replace the whole ordered list: a reorder is one atomic write, not N patches. */
export const runbookReplaceActionsContract = runbookOps
    .update()
    .path('/runbooks/{id}/actions')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(runbookReplaceActionsBodySchema)
    )
    .output(z.object({ data: z.array(runbookActionSchema) }))
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Manual trigger. `dryRun` plans every action and writes no side effect. */
export const runbookTriggerContract = runbookRunOps
    .create()
    .path('/runbooks/{id}/run')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(z.object({ dryRun: z.boolean().optional() }))
    )
    .output(runbookRunSchema)
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runbookSystemDispatchBodySchema = z
    .object({
        trigger: z.enum(['alert', 'incident', 'webhook']),
        dedupeKey: z.string().min(1).max(200),
        reason: z.string().min(1).max(2_000),
        eventType: z.string().min(1).max(200).optional(),
        projectId: z.string().min(1).max(64).optional(),
        serviceId: z.uuid().optional(),
        organizationId: z.string().min(1).max(64).optional(),
    })
    .strict()

export const runbookSystemDispatchResultSchema = z.object({
    matched: z.number().int().nonnegative(),
    runs: z.array(runbookRunSchema),
    failures: z.array(
        z.object({
            runbookId: z.uuid(),
            reason: z.string(),
        })
    ),
})

/**
 * Fan-out dispatch for the alert/incident dispatcher: matches every enabled
 * runbook whose stored trigger config names this dedupe key. A zero-match
 * answer is an honest no-op, not a fabricated run.
 */
export const runbookSystemDispatchContract = runbookRunOps
    .create()
    .path('/runbooks/system-dispatch')
    .input((b) => b.body(runbookSystemDispatchBodySchema))
    .output(runbookSystemDispatchResultSchema)
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The system-actor door for the alert/incident dispatcher. The trigger config
 * an operator stored is the match; this endpoint is the dispatch.
 */
export const runbookSystemTriggerContract = runbookRunOps
    .create()
    .path('/runbooks/{id}/trigger')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(
            z.object({
                trigger: z.enum(['alert', 'incident', 'webhook']),
                reason: z.string().min(1).max(2_000),
                dedupeKey: z.string().min(1).max(200).optional(),
                /** Optional tenant assertion: a runbook from another org is refused. */
                organizationId: z.string().min(1).max(64).optional(),
                /** Optional dry-run override for the signed system trigger. */
                dryRun: z.boolean().optional(),
            })
        )
    )
    .output(runbookRunSchema)
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runbookApproveContract = runbookApprovalOps
    .create()
    .path('/runbooks/{id}/runs/{runId}/approve')
    .input((b) =>
        b.params(z.object({ id: z.uuid(), runId: z.uuid() })).body(
            z.object({
                comment: z.string().max(2_000).optional(),
            })
        )
    )
    .output(runbookRunSchema)
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runbookRejectContract = runbookApprovalOps
    .create()
    .path('/runbooks/{id}/runs/{runId}/reject')
    .input((b) =>
        b.params(z.object({ id: z.uuid(), runId: z.uuid() })).body(
            z.object({
                comment: z.string().max(2_000).optional(),
            })
        )
    )
    .output(runbookRunSchema)
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runbookListRunsContract = runbookRunOps
    .list()
    .path('/runbooks/{id}/runs')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).query(
            z.object({
                limit: z.number().int().min(1).max(200).default(50),
            })
        )
    )
    .output(z.object({ data: z.array(runbookRunSchema) }))
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runbookGetRunContract = runbookRunOps
    .read()
    .path('/runbooks/{id}/runs/{runId}')
    .input((b) => b.params(z.object({ id: z.uuid(), runId: z.uuid() })))
    .output(runbookRunDetailSchema)
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runbookCancelContract = runbookRunOps
    .create()
    .path('/runbooks/{id}/runs/{runId}/cancel')
    .input((b) =>
        b.params(z.object({ id: z.uuid(), runId: z.uuid() })).body(z.object({}))
    )
    .output(runbookRunSchema)
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// Paths below are absolute (`/runbooks…`); a prefix here would double them.
export const runbookContract = oc.meta(openapi({ tags: ['Runbooks'] })).router({
    list: runbookListContract,
    get: runbookGetContract,
    create: runbookCreateContract,
    update: runbookUpdateContract,
    delete: runbookDeleteContract,
    listActions: runbookListActionsContract,
    replaceActions: runbookReplaceActionsContract,
    trigger: runbookTriggerContract,
    systemTrigger: runbookSystemTriggerContract,
    dispatchSystem: runbookSystemDispatchContract,
    approve: runbookApproveContract,
    reject: runbookRejectContract,
    listRuns: runbookListRunsContract,
    getRun: runbookGetRunContract,
    cancel: runbookCancelContract,
})
