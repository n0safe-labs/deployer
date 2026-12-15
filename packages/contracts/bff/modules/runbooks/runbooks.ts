import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    runbookActionInputSchema,
    runbookActionKindSchema,
    runbookActionRunSchema,
    runbookActionSchema,
    runbookApprovalSchema,
    runbookApprovalStatusSchema,
    runbookCreateBodySchema,
    runbookEventSchema,
    runbookReplaceActionsBodySchema,
    runbookRunDetailSchema,
    runbookRunSchema,
    runbookRunStatusSchema,
    runbookSchema,
    runbookTriggerKindSchema,
    runbookUpdateBodySchema,
} from '@deployer/runtime-contracts/modules/automation'

/**
 * RUNBOOKS — the console's view of executable runbooks.
 *
 * The runtime owns every rule (approval gate, retries, dry-run, redaction, schedule
 * validation, optimistic locking, project/service access). This contract mirrors the
 * runtime's browser procedures with absolute `/runbooks…` paths and re-exports the
 * runtime's own schemas so the two shapes cannot drift.
 *
 * `systemTrigger` is deliberately absent: it is the signed system-actor door for
 * alert/incident peers, not something a browser session may call.
 *
 * Every exported symbol is prefixed `runbook…` because `index.ts` re-exports every
 * module with `export *`.
 */

export {
    runbookActionInputSchema,
    runbookActionKindSchema,
    runbookActionRunSchema,
    runbookActionSchema,
    runbookApprovalSchema,
    runbookApprovalStatusSchema,
    runbookCreateBodySchema,
    runbookEventSchema,
    runbookReplaceActionsBodySchema,
    runbookRunDetailSchema,
    runbookRunSchema,
    runbookRunStatusSchema,
    runbookSchema,
    runbookTriggerKindSchema,
    runbookUpdateBodySchema,
}

export type Runbook = z.output<typeof runbookSchema>
export type RunbookTriggerKind = z.output<typeof runbookTriggerKindSchema>
export type RunbookActionKind = z.output<typeof runbookActionKindSchema>
export type RunbookAction = z.output<typeof runbookActionSchema>
export type RunbookActionInput = z.output<typeof runbookActionInputSchema>
export type RunbookActionRun = z.output<typeof runbookActionRunSchema>
export type RunbookActionRunStatus = z.output<
    typeof runbookActionRunSchema.shape.status
>
export type RunbookApproval = z.output<typeof runbookApprovalSchema>
export type RunbookApprovalStatus = z.output<typeof runbookApprovalStatusSchema>
export type RunbookEvent = z.output<typeof runbookEventSchema>
export type RunbookRun = z.output<typeof runbookRunSchema>
export type RunbookRunStatus = z.output<typeof runbookRunStatusSchema>
export type RunbookRunDetail = z.output<typeof runbookRunDetailSchema>
export type RunbookCreateBody = z.output<typeof runbookCreateBodySchema>
export type RunbookUpdateBody = z.output<typeof runbookUpdateBodySchema>
export type RunbookReplaceActionsBody = z.output<
    typeof runbookReplaceActionsBodySchema
>

const runbookListQuerySchema = z.object({
    projectId: z.string().min(1).max(64).optional(),
    serviceId: z.uuid().optional(),
    triggerKind: runbookTriggerKindSchema.optional(),
    limit: z.number().int().min(1).max(200).default(50),
})

const runbookRunListQuerySchema = z.object({
    limit: z.number().int().min(1).max(200).default(50),
})

const runbookTriggerBodySchema = z.object({
    dryRun: z.boolean().optional(),
})

const runbookDecisionBodySchema = z.object({
    comment: z.string().max(2_000).optional(),
})

const runbookDeleteResultSchema = z.object({ deleted: z.literal(true) })
export type RunbookDeleteResult = z.output<typeof runbookDeleteResultSchema>

const runbookOps = standard.zod(runbookSchema, 'runbook')
const runbookActionOps = standard.zod(runbookActionSchema, 'runbookAction')
const runbookRunOps = standard.zod(runbookRunSchema, 'runbookRun')
const runbookRunDetailOps = standard.zod(
    runbookRunDetailSchema,
    'runbookRunDetail'
)

export const bffRunbookListContract = runbookOps
    .list()
    .path('/runbooks')
    .input((b) => b.query(runbookListQuerySchema))
    .output(z.object({ data: z.array(runbookSchema) }))
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRunbookGetContract = runbookOps
    .read()
    .path('/runbooks/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(runbookSchema)
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRunbookCreateContract = runbookOps
    .create()
    .path('/runbooks')
    .input((b) => b.body(runbookCreateBodySchema))
    .output(runbookSchema)
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRunbookUpdateContract = runbookOps
    .patch()
    .path('/runbooks/{id}')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(runbookUpdateBodySchema)
    )
    .output(runbookSchema)
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRunbookDeleteContract = runbookOps
    .delete()
    .path('/runbooks/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(runbookDeleteResultSchema)
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRunbookListActionsContract = runbookActionOps
    .list()
    .path('/runbooks/{id}/actions')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(z.object({ data: z.array(runbookActionSchema) }))
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRunbookReplaceActionsContract = runbookActionOps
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

export const bffRunbookTriggerContract = runbookRunOps
    .create()
    .path('/runbooks/{id}/run')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(runbookTriggerBodySchema)
    )
    .output(runbookRunSchema)
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRunbookApproveContract = runbookRunOps
    .create()
    .path('/runbooks/{id}/runs/{runId}/approve')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid(), runId: z.uuid() }))
            .body(runbookDecisionBodySchema)
    )
    .output(runbookRunSchema)
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRunbookRejectContract = runbookRunOps
    .create()
    .path('/runbooks/{id}/runs/{runId}/reject')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid(), runId: z.uuid() }))
            .body(runbookDecisionBodySchema)
    )
    .output(runbookRunSchema)
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRunbookListRunsContract = runbookRunOps
    .list()
    .path('/runbooks/{id}/runs')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).query(runbookRunListQuerySchema)
    )
    .output(z.object({ data: z.array(runbookRunSchema) }))
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRunbookGetRunContract = runbookRunDetailOps
    .read({ idFieldName: 'runId', idSchema: z.uuid() })
    .path('/runbooks/{id}/runs/{runId}')
    .input((b) => b.params(z.object({ id: z.uuid(), runId: z.uuid() })))
    .output(runbookRunDetailSchema)
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRunbookCancelContract = runbookRunOps
    .create()
    .path('/runbooks/{id}/runs/{runId}/cancel')
    .input((b) =>
        b.params(z.object({ id: z.uuid(), runId: z.uuid() })).body(z.object({}))
    )
    .output(runbookRunSchema)
    .tags('Runbooks')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The browser contract; `systemTrigger` is intentionally not routed here. */
export const runbooksContract = oc.router({
    list: bffRunbookListContract,
    get: bffRunbookGetContract,
    create: bffRunbookCreateContract,
    update: bffRunbookUpdateContract,
    delete: bffRunbookDeleteContract,
    listActions: bffRunbookListActionsContract,
    replaceActions: bffRunbookReplaceActionsContract,
    trigger: bffRunbookTriggerContract,
    approve: bffRunbookApproveContract,
    reject: bffRunbookRejectContract,
    listRuns: bffRunbookListRunsContract,
    getRun: bffRunbookGetRunContract,
    cancel: bffRunbookCancelContract,
})

export type RunbooksContract = typeof runbooksContract
