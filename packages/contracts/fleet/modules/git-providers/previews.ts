/**
 * C06 / F05 — pull-request preview procedures.
 *
 * A preview row is the fleet's durable state machine for one PR; the list is
 * the operator's read model (joined to the deployment that backs it, and to
 * the last published status check), and `remove` tears one down by request.
 * The operator surfaces beside it — approval queue, protection state,
 * preview-scoped secret/dependency bindings and the action ledger — are
 * projections over real stored rows and typed refusals.
 */
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    gitProviderSchema,
    previewAccessOutputSchema,
    previewApprovalDecisionSchema,
    previewApprovalListSchema,
    previewApprovalsQuerySchema,
    previewDependencyBindingModeSchema,
    previewDependencyBindingSchema,
    previewDependencyBindingSeedSchema,
    previewDependencyBindingsOutputSchema,
    previewExtendOutputSchema,
    previewOperatorActionsOutputSchema,
    previewOperatorActionsQuerySchema,
    previewOperatorOutcomeSchema,
    previewRemoveBindingOutputSchema,
    previewSecretBindingClassificationSchema,
    previewSecretBindingSchema,
    previewSecretBindingsOutputSchema,
    previewSecretSourceSchema,
    pullRequestPreviewSchema,
    pullRequestPreviewStatusSchema,
} from './schema'

const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

// ─── Inputs ────────────────────────────────────────────────────────────────

export const listPullRequestPreviewsQuerySchema = z.object({
    projectId: z.uuid().optional(),
    serviceId: z.uuid().optional(),
    provider: gitProviderSchema.optional(),
    status: pullRequestPreviewStatusSchema.optional(),
    connectionId: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
})
export type ListPullRequestPreviewsQuery = z.output<
    typeof listPullRequestPreviewsQuerySchema
>

/** Destructive: tearing a preview down must be explicit. */
export const removePullRequestPreviewInputSchema = z.object({
    confirm: z.literal(true),
    reason: z.string().min(1).max(200).optional(),
})
export type RemovePullRequestPreviewInput = z.input<
    typeof removePullRequestPreviewInputSchema
>

export const triggerPullRequestPreviewInputSchema = z.object({
    serviceId: z.uuid(),
    connectionId: z.uuid(),
    pullRequestNumber: z.number().int().min(1),
    headSha: z.string().min(1).max(200),
    headBranch: z.string().min(1).max(500),
    baseBranch: z.string().min(1).max(500),
    pullRequestUrl: z.string().max(1000).optional(),
})
export type TriggerPullRequestPreviewInput = z.output<
    typeof triggerPullRequestPreviewInputSchema
>

export const extendPullRequestPreviewInputSchema = z.object({
    hours: z.number().int().min(1).max(2160).default(24),
})
export type ExtendPullRequestPreviewInput = z.output<
    typeof extendPullRequestPreviewInputSchema
>

export const rejectPreviewApprovalInputSchema = z.object({
    reason: z.string().min(1).max(500).optional(),
})
export type RejectPreviewApprovalInput = z.output<
    typeof rejectPreviewApprovalInputSchema
>

export const upsertPreviewSecretBindingInputSchema = z.object({
    serviceId: z.uuid(),
    key: z.string().regex(ENV_NAME_PATTERN).max(128),
    source: previewSecretSourceSchema,
    value: z.string().min(1).max(20_000).optional(),
    secretRef: z.string().min(1).max(500).optional(),
    required: z.boolean().optional(),
    classification: previewSecretBindingClassificationSchema.optional(),
    inheritFromBaseline: z.boolean().optional(),
})
export type UpsertPreviewSecretBindingInput = z.output<
    typeof upsertPreviewSecretBindingInputSchema
>

export const upsertPreviewDependencyBindingInputSchema = z.object({
    serviceId: z.uuid(),
    dependencyKey: z.string().min(1).max(200),
    dependencyServiceId: z.uuid().optional(),
    mode: previewDependencyBindingModeSchema,
    seed: previewDependencyBindingSeedSchema.default('none'),
    externalUrl: z.url().optional(),
    linkConfig: z
        .record(z.string().regex(ENV_NAME_PATTERN), z.string().min(1).max(4000))
        .optional(),
})
export type UpsertPreviewDependencyBindingInput = z.output<
    typeof upsertPreviewDependencyBindingInputSchema
>

export const removePreviewBindingInputSchema = z.object({
    confirm: z.literal(true),
})
export type RemovePreviewBindingInput = z.output<
    typeof removePreviewBindingInputSchema
>

// ─── Outputs ───────────────────────────────────────────────────────────────

const previewListSchema = z.object({
    previews: z.array(pullRequestPreviewSchema),
    total: z.number().int().nonnegative(),
    limit: z.number().int(),
    offset: z.number().int().nonnegative(),
})

const removePreviewOutputSchema = z.object({
    id: z.string(),
    destroyed: z.boolean(),
    alreadyGone: z.boolean(),
    /** True when the runner resource behind the preview was actually removed. */
    resourceRemoved: z.boolean(),
    status: pullRequestPreviewStatusSchema,
})

// ─── Contracts ─────────────────────────────────────────────────────────────

const previewOps = standard.zod(pullRequestPreviewSchema, 'pullRequestPreview')
const extendOps = standard.zod(previewExtendOutputSchema, 'previewExtend')
const retryOps = standard.zod(previewOperatorOutcomeSchema, 'previewRetry')
const redeployOps = standard.zod(
    previewOperatorOutcomeSchema,
    'previewRedeploy'
)
const triggerOps = standard.zod(previewOperatorOutcomeSchema, 'previewTrigger')
const approvalListOps = standard.zod(
    previewApprovalListSchema,
    'previewApprovalList'
)
const approveOps = standard.zod(
    previewApprovalDecisionSchema,
    'previewApprovalApprove'
)
const rejectOps = standard.zod(
    previewApprovalDecisionSchema,
    'previewApprovalReject'
)
const accessOps = standard.zod(previewAccessOutputSchema, 'previewAccess')
const secretBindingsOps = standard.zod(
    previewSecretBindingsOutputSchema,
    'previewSecretBindings'
)
const secretBindingOps = standard.zod(
    previewSecretBindingSchema,
    'previewSecretBinding'
)
const removeSecretBindingOps = standard.zod(
    previewRemoveBindingOutputSchema,
    'previewRemoveSecretBinding'
)
const dependencyBindingsOps = standard.zod(
    previewDependencyBindingsOutputSchema,
    'previewDependencyBindings'
)
const dependencyBindingOps = standard.zod(
    previewDependencyBindingSchema,
    'previewDependencyBinding'
)
const removeDependencyBindingOps = standard.zod(
    previewRemoveBindingOutputSchema,
    'previewRemoveDependencyBinding'
)
const actionsOps = standard.zod(
    previewOperatorActionsOutputSchema,
    'previewOperatorActions'
)

export const listPullRequestPreviewsContract = previewOps
    .list()
    .path('/git-providers/previews')
    .input((b) => b.query(listPullRequestPreviewsQuerySchema))
    .output(previewListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const getPullRequestPreviewContract = previewOps
    .read()
    .input((b) =>
        b.params((p) => p`/git-providers/previews/${p('id', z.uuid())}`)
    )
    .output(pullRequestPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Destroy a preview now: the deployment, its route/DNS and the row. The client
 * must confirm explicitly; the answer distinguishes "destroyed now" from
 * "already gone" instead of turning a repeated click into a 404.
 */
export const removePullRequestPreviewContract = previewOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/git-providers/previews/${p('id', z.uuid())}/remove`
            )
            .body(removePullRequestPreviewInputSchema)
    )
    .output(removePreviewOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const extendPullRequestPreviewContract = extendOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/git-providers/previews/${p('id', z.uuid())}/extend`
            )
            .body(extendPullRequestPreviewInputSchema)
    )
    .output(previewExtendOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const retryPullRequestPreviewContract = retryOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/git-providers/previews/${p('id', z.uuid())}/retry`
            )
            .body(z.object({}))
    )
    .output(previewOperatorOutcomeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const redeployPullRequestPreviewContract = redeployOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/git-providers/previews/${p('id', z.uuid())}/redeploy`
            )
            .body(z.object({}))
    )
    .output(previewOperatorOutcomeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const triggerPullRequestPreviewContract = triggerOps
    .create()
    .path('/git-providers/previews/trigger/manual')
    .input((b) => b.body(triggerPullRequestPreviewInputSchema))
    .output(previewOperatorOutcomeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const listPreviewApprovalsContract = approvalListOps
    .list()
    .path('/git-providers/previews/queue/approvals')
    .input((b) => b.query(previewApprovalsQuerySchema))
    .output(previewApprovalListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const approvePreviewApprovalContract = approveOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/git-providers/previews/queue/approvals/${p('approvalId', z.uuid())}/approve`
            )
            .body(z.object({}))
    )
    .output(previewApprovalDecisionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const rejectPreviewApprovalContract = rejectOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/git-providers/previews/queue/approvals/${p('approvalId', z.uuid())}/reject`
            )
            .body(rejectPreviewApprovalInputSchema)
    )
    .output(previewApprovalDecisionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const getPreviewAccessContract = accessOps
    .read()
    .input((b) =>
        b.params((p) => p`/git-providers/previews/${p('id', z.uuid())}/access`)
    )
    .output(previewAccessOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const listPreviewSecretBindingsContract = secretBindingsOps
    .list()
    .path('/git-providers/previews/bindings/secrets')
    .input((b) => b.query(z.object({ serviceId: z.uuid() })))
    .output(previewSecretBindingsOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const upsertPreviewSecretBindingContract = secretBindingOps
    .create()
    .path('/git-providers/previews/bindings/secrets')
    .input((b) => b.body(upsertPreviewSecretBindingInputSchema))
    .output(previewSecretBindingSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const removePreviewSecretBindingContract = removeSecretBindingOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/git-providers/previews/bindings/secrets/${p('id', z.uuid())}/remove`
            )
            .body(removePreviewBindingInputSchema)
    )
    .output(previewRemoveBindingOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const listPreviewDependencyBindingsContract = dependencyBindingsOps
    .list()
    .path('/git-providers/previews/bindings/dependencies')
    .input((b) => b.query(z.object({ serviceId: z.uuid() })))
    .output(previewDependencyBindingsOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const upsertPreviewDependencyBindingContract = dependencyBindingOps
    .create()
    .path('/git-providers/previews/bindings/dependencies')
    .input((b) => b.body(upsertPreviewDependencyBindingInputSchema))
    .output(previewDependencyBindingSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const removePreviewDependencyBindingContract = removeDependencyBindingOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/git-providers/previews/bindings/dependencies/${p('id', z.uuid())}/remove`
            )
            .body(removePreviewBindingInputSchema)
    )
    .output(previewRemoveBindingOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const listPreviewActionsContract = actionsOps
    .list()
    .input((b) =>
        b
            .params(
                (p) => p`/git-providers/previews/${p('id', z.uuid())}/actions`
            )
            .query(previewOperatorActionsQuerySchema)
    )
    .output(previewOperatorActionsOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const gitProviderPreviewsContract = {
    list: listPullRequestPreviewsContract,
    get: getPullRequestPreviewContract,
    remove: removePullRequestPreviewContract,
    extend: extendPullRequestPreviewContract,
    retry: retryPullRequestPreviewContract,
    redeploy: redeployPullRequestPreviewContract,
    trigger: triggerPullRequestPreviewContract,
    approvals: listPreviewApprovalsContract,
    approve: approvePreviewApprovalContract,
    reject: rejectPreviewApprovalContract,
    access: getPreviewAccessContract,
    secretBindings: listPreviewSecretBindingsContract,
    upsertSecretBinding: upsertPreviewSecretBindingContract,
    removeSecretBinding: removePreviewSecretBindingContract,
    dependencyBindings: listPreviewDependencyBindingsContract,
    upsertDependencyBinding: upsertPreviewDependencyBindingContract,
    removeDependencyBinding: removePreviewDependencyBindingContract,
    actions: listPreviewActionsContract,
}

export type GitProviderPreviewsContract = typeof gitProviderPreviewsContract
