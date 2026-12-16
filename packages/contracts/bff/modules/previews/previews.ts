import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    createGitProviderConnectionInputSchema,
    extendPullRequestPreviewInputSchema,
    gitProviderBranchSchema,
    gitProviderConnectionSchema,
    gitProviderProbeSchema,
    gitProviderRepositorySchema,
    gitProviderWebhookRegistrationSchema,
    listGitProviderRepositoriesQuerySchema,
    listPullRequestPreviewsQuerySchema,
    previewAccessOutputSchema,
    previewApprovalDecisionSchema,
    previewApprovalListSchema,
    previewApprovalsQuerySchema,
    previewDependencyBindingSchema,
    previewDependencyBindingsOutputSchema,
    previewExtendOutputSchema,
    previewOperatorActionsOutputSchema,
    previewOperatorActionsQuerySchema,
    previewOperatorOutcomeSchema,
    previewRemoveBindingOutputSchema,
    previewSecretBindingSchema,
    previewSecretBindingsOutputSchema,
    pullRequestPreviewSchema,
    pullRequestPreviewStatusSchema,
    registerGitProviderWebhookInputSchema,
    rejectPreviewApprovalInputSchema,
    removeGitProviderConnectionInputSchema,
    removePreviewBindingInputSchema,
    removePullRequestPreviewInputSchema,
    triggerPullRequestPreviewInputSchema,
    updateGitProviderConnectionInputSchema,
    upsertPreviewDependencyBindingInputSchema,
    upsertPreviewSecretBindingInputSchema,
} from '@deployer/fleet-contracts/modules/git-providers/index'
import {
    previewProtectionBindingSchema,
    previewProtectionBindingsOutputSchema,
    removePreviewProtectionBindingInputSchema,
    upsertPreviewProtectionBindingInputSchema,
} from '@deployer/fleet-contracts/modules/previews/protection'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Previews — the dashboard's git-provider connections and pull-request previews.
 *
 * ── WHY THESE TWO SCREENS SHARE ONE CONTRACT ────────────────────────────────
 * A preview is created by a provider webhook and read through its connection:
 * the list names the connection, the repository and the status check it
 * published. Splitting them would make two namespaces that must agree about
 * which connection owns a preview, so they are one surface.
 *
 * ── WHAT THE BROWSER NEVER GETS ─────────────────────────────────────────────
 * Fleet's connection view has no credential field, and this module reuses it
 * rather than restating it. A secret travels one way only: a create/update body
 * may carry one, and no output ever returns it.
 *
 * ── WHY THE PROCEDURES ARE HTTP SHAPED, NOT DOMAIN SHAPED ───────────────────
 * The paths are the routes the BFF serves under `/previews`; the fleet's own
 * `/git-providers` prefix is an internal detail the browser never learns.
 */

export {
    createGitProviderConnectionInputSchema,
    extendPullRequestPreviewInputSchema,
    gitProviderBranchSchema,
    gitProviderConnectionSchema,
    gitProviderProbeSchema,
    gitProviderRepositorySchema,
    gitProviderWebhookRegistrationSchema,
    listGitProviderRepositoriesQuerySchema,
    listPullRequestPreviewsQuerySchema,
    previewAccessModeSchema,
    previewAccessOutputSchema,
    previewAccessStateSchema,
    previewAccessStatusSchema,
    previewApprovalDecisionSchema,
    previewApprovalListSchema,
    previewApprovalSchema,
    previewApprovalStatusSchema,
    previewApprovalsQuerySchema,
    previewDependencyBindingModeSchema,
    previewDependencyBindingSchema,
    previewDependencyBindingSeedSchema,
    previewDependencyBindingsOutputSchema,
    previewExtendOutputSchema,
    previewOperatorActionSchema,
    previewOperatorActionsOutputSchema,
    previewOperatorActionsQuerySchema,
    previewOperatorOutcomeSchema,
    previewRemoveBindingOutputSchema,
    previewSecretBindingSchema,
    previewSecretBindingsOutputSchema,
    previewSecretSourceSchema,
    previewStatusCheckViewSchema,
    previewStatusStateSchema,
    pullRequestPreviewSchema,
    pullRequestPreviewStatusSchema,
    registerGitProviderWebhookInputSchema,
    rejectPreviewApprovalInputSchema,
    removeGitProviderConnectionInputSchema,
    removePreviewBindingInputSchema,
    removePullRequestPreviewInputSchema,
    triggerPullRequestPreviewInputSchema,
    updateGitProviderConnectionInputSchema,
    upsertPreviewDependencyBindingInputSchema,
    upsertPreviewSecretBindingInputSchema,
} from '@deployer/fleet-contracts/modules/git-providers/index'
export type {
    CreateGitProviderConnectionInput,
    ExtendPullRequestPreviewInput,
    GitConnectionAuthKind,
    GitConnectionStatus,
    GitProvider,
    GitProviderBranchView as GitProviderBranch,
    GitProviderCapabilities,
    GitProviderConnectionView as GitProviderConnection,
    GitProviderProbeView as GitProviderProbe,
    GitProviderRepositoryView as GitProviderRepository,
    GitProviderWebhookRegistrationView as GitProviderWebhookRegistration,
    ListGitProviderRepositoriesQuery,
    ListPullRequestPreviewsQuery,
    PreviewAccessMode,
    PreviewAccessOutput,
    PreviewAccessState,
    PreviewAccessStatus,
    PreviewApproval,
    PreviewApprovalDecision,
    PreviewApprovalList,
    PreviewApprovalStatus,
    PreviewApprovalsQuery,
    PreviewDependencyBinding,
    PreviewDependencyBindingMode,
    PreviewDependencyBindingSeed,
    PreviewDependencyBindingsOutput,
    PreviewExtendOutput,
    PreviewOperatorAction,
    PreviewOperatorActionsOutput,
    PreviewOperatorActionsQuery,
    PreviewOperatorOutcome,
    PreviewRemoveBindingOutput,
    PreviewSecretBinding,
    PreviewSecretBindingsOutput,
    PreviewSecretSource,
    PreviewStatusCheckView,
    PreviewStatusState,
    PullRequestPreviewStatus,
    PullRequestPreviewView as PullRequestPreview,
    RegisterGitProviderWebhookInput,
    RejectPreviewApprovalInput,
    RemovePreviewBindingInput,
    RemovePullRequestPreviewInput,
    TriggerPullRequestPreviewInput,
    UpdateGitProviderConnectionInput,
    UpsertPreviewDependencyBindingInput,
    UpsertPreviewSecretBindingInput,
} from '@deployer/fleet-contracts/modules/git-providers/index'
export {
    previewProtectionBindingModeSchema,
    previewProtectionBindingSchema,
    previewProtectionBindingsOutputSchema,
    previewProtectionTokenStatusSchema,
    removePreviewProtectionBindingInputSchema,
    upsertPreviewProtectionBindingInputSchema,
} from '@deployer/fleet-contracts/modules/previews/protection'
export type {
    PreviewProtectionBinding,
    UpsertPreviewProtectionBindingInput,
} from '@deployer/fleet-contracts/modules/previews/protection'

/** A connection write answers the saved row and the probe it ran. */
export const previewsConnectionSavedSchema = z.object({
    connection: gitProviderConnectionSchema,
    probe: gitProviderProbeSchema,
})
export type PreviewsConnectionSaved = z.output<
    typeof previewsConnectionSavedSchema
>

export const previewsConnectionListSchema = z.object({
    connections: z.array(gitProviderConnectionSchema),
})
export type PreviewsConnectionList = z.output<
    typeof previewsConnectionListSchema
>

/** Repositories are bounded; `truncated` says whether the provider had more. */
export const previewsRepositoriesSchema = z.object({
    repositories: z.array(gitProviderRepositorySchema),
    truncated: z.boolean(),
})
export type PreviewsRepositories = z.output<typeof previewsRepositoriesSchema>

export const previewsBranchesSchema = z.object({
    branches: z.array(gitProviderBranchSchema),
})
export type PreviewsBranches = z.output<typeof previewsBranchesSchema>

/**
 * Removing a connection is idempotent: `alreadyGone` says the row was already
 * absent, so a repeated click is not a 404.
 */
export const previewsConnectionRemovedSchema = z.object({
    id: z.string(),
    removed: z.boolean(),
    alreadyGone: z.boolean(),
})
export type PreviewsConnectionRemoved = z.output<
    typeof previewsConnectionRemovedSchema
>

export const previewsListSchema = z.object({
    previews: z.array(pullRequestPreviewSchema),
    total: z.number().int().nonnegative(),
    limit: z.number().int(),
    offset: z.number().int().nonnegative(),
})
export type PreviewsList = z.output<typeof previewsListSchema>

/**
 * Removing a preview is the operator's teardown: the deployment, its route/DNS
 * and the row. `alreadyGone` keeps a redelivery/repeat click honest.
 */
export const previewsRemovedSchema = z.object({
    id: z.string(),
    destroyed: z.boolean(),
    alreadyGone: z.boolean(),
    resourceRemoved: z.boolean(),
    status: pullRequestPreviewStatusSchema,
})
export type PreviewsRemoved = z.output<typeof previewsRemovedSchema>

/** Removing a protection binding is idempotent; `alreadyGone` keeps repeats honest. */
export const previewsProtectionBindingRemovedSchema = z.object({
    id: z.string(),
    removed: z.boolean(),
    alreadyGone: z.boolean(),
})
export type PreviewsProtectionBindingRemoved = z.output<
    typeof previewsProtectionBindingRemovedSchema
>

const connectionOps = standard.zod(
    gitProviderConnectionSchema,
    'previewsConnection'
)
const connectionListOps = standard.zod(
    previewsConnectionListSchema,
    'previewsConnections'
)
const connectionSavedOps = standard.zod(
    previewsConnectionSavedSchema,
    'previewsConnectionSaved'
)
const connectionRemovedOps = standard.zod(
    previewsConnectionRemovedSchema,
    'previewsConnectionRemoved'
)
const probeOps = standard.zod(gitProviderProbeSchema, 'previewsProbe')
const repositoriesOps = standard.zod(
    previewsRepositoriesSchema,
    'previewsRepositories'
)
const branchesOps = standard.zod(previewsBranchesSchema, 'previewsBranches')
const webhookOps = standard.zod(
    gitProviderWebhookRegistrationSchema,
    'previewsWebhookRegistration'
)
const previewOps = standard.zod(pullRequestPreviewSchema, 'previewsPreview')
const previewListOps = standard.zod(previewsListSchema, 'previewsList')
const previewRemovedOps = standard.zod(previewsRemovedSchema, 'previewsRemoved')
const previewExtendOps = standard.zod(
    previewExtendOutputSchema,
    'previewsExtend'
)
const previewOutcomeOps = standard.zod(
    previewOperatorOutcomeSchema,
    'previewsOperatorOutcome'
)
const previewApprovalListOps = standard.zod(
    previewApprovalListSchema,
    'previewsApprovals'
)
const previewApprovalDecisionOps = standard.zod(
    previewApprovalDecisionSchema,
    'previewsApprovalDecision'
)
const previewAccessOps = standard.zod(
    previewAccessOutputSchema,
    'previewsAccess'
)
const previewSecretBindingsOps = standard.zod(
    previewSecretBindingsOutputSchema,
    'previewsSecretBindings'
)
const previewSecretBindingOps = standard.zod(
    previewSecretBindingSchema,
    'previewsSecretBinding'
)
const previewDependencyBindingsOps = standard.zod(
    previewDependencyBindingsOutputSchema,
    'previewsDependencyBindings'
)
const previewDependencyBindingOps = standard.zod(
    previewDependencyBindingSchema,
    'previewsDependencyBinding'
)
const previewRemoveBindingOps = standard.zod(
    previewRemoveBindingOutputSchema,
    'previewsRemoveBinding'
)
const previewProtectionBindingsOps = standard.zod(
    previewProtectionBindingsOutputSchema,
    'previewsProtectionBindings'
)
const previewProtectionBindingOps = standard.zod(
    previewProtectionBindingSchema,
    'previewsProtectionBinding'
)
const previewProtectionBindingRemovedOps = standard.zod(
    previewsProtectionBindingRemovedSchema,
    'previewsProtectionBindingRemoved'
)
const previewActionsOps = standard.zod(
    previewOperatorActionsOutputSchema,
    'previewsActions'
)

const connectionId = z.uuid()
const previewId = z.uuid()
const serviceBindingQuery = z.object({ serviceId: z.uuid() })

// ─── Connections ────────────────────────────────────────────────────────────

/** Every saved provider connection. The list never carries a secret. */
export const previewsConnectionsListContract = connectionListOps
    .list()
    .path('/previews/connections')
    .input(z.object({}))
    .output(previewsConnectionListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewsConnectionGetContract = connectionOps
    .read()
    .input((b) =>
        b.params((p) => p`/previews/connections/${p('id', connectionId)}`)
    )
    .output(gitProviderConnectionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Save a connection. The answer carries the probe that just ran, so the table
 * can show the new status without a second read.
 */
export const previewsConnectionCreateContract = connectionSavedOps
    .create()
    .path('/previews/connections')
    .input((b) => b.body(createGitProviderConnectionInputSchema))
    .output(previewsConnectionSavedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Patch a connection. An omitted credential keeps the stored one. */
export const previewsConnectionUpdateContract = connectionSavedOps
    .patch()
    .input((b) =>
        b
            .params((p) => p`/previews/connections/${p('id', connectionId)}`)
            .body(updateGitProviderConnectionInputSchema)
    )
    .output(previewsConnectionSavedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Probe one saved credential now. A refusal is the answer, not an HTTP 401. */
export const previewsConnectionProbeContract = probeOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/previews/connections/${p('id', connectionId)}/probe`
            )
            .body(z.object({}))
    )
    .output(gitProviderProbeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Destructive, so the client must confirm explicitly; the call is idempotent. */
export const previewsConnectionRemoveContract = connectionRemovedOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/previews/connections/${p('id', connectionId)}/remove`
            )
            .body(removeGitProviderConnectionInputSchema)
    )
    .output(previewsConnectionRemovedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Every repository the connection can read, for the source and webhook pickers. */
export const previewsConnectionRepositoriesContract = repositoriesOps
    .list()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/previews/connections/${p('id', connectionId)}/repositories`
            )
            .query(listGitProviderRepositoriesQuerySchema)
    )
    .output(previewsRepositoriesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewsConnectionBranchesContract = branchesOps
    .list()
    .input((b) =>
        b.params(
            (p) =>
                p`/previews/connections/${p('id', connectionId)}/branches/${p(
                    'owner',
                    z.string().min(1)
                )}/${p('repository', z.string().min(1))}`
        )
    )
    .output(previewsBranchesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Register the provider-side webhook for one repository. */
export const previewsConnectionRegisterWebhookContract = webhookOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/previews/connections/${p('id', connectionId)}/webhooks`
            )
            .body(registerGitProviderWebhookInputSchema)
    )
    .output(gitProviderWebhookRegistrationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewsConnectionsContract = oc.router({
    list: previewsConnectionsListContract,
    get: previewsConnectionGetContract,
    create: previewsConnectionCreateContract,
    update: previewsConnectionUpdateContract,
    probe: previewsConnectionProbeContract,
    remove: previewsConnectionRemoveContract,
    repositories: previewsConnectionRepositoriesContract,
    branches: previewsConnectionBranchesContract,
    registerWebhook: previewsConnectionRegisterWebhookContract,
})

// ─── Pull-request previews ──────────────────────────────────────────────────

export const previewsListContract = previewListOps
    .list()
    .path('/previews')
    .input((b) => b.query(listPullRequestPreviewsQuerySchema))
    .output(previewsListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewsGetContract = previewOps
    .read()
    .input((b) => b.params((p) => p`/previews/${p('id', z.uuid())}`))
    .output(pullRequestPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Tear a preview down now: the deployment, its route/DNS and the row. */
export const previewsRemoveContract = previewRemovedOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/previews/${p('id', z.uuid())}/remove`)
            .body(removePullRequestPreviewInputSchema)
    )
    .output(previewsRemovedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewsExtendContract = previewExtendOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/previews/${p('id', previewId)}/extend`)
            .body(extendPullRequestPreviewInputSchema)
    )
    .output(previewExtendOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewsRetryContract = previewOutcomeOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/previews/${p('id', previewId)}/retry`)
            .body(z.object({}))
    )
    .output(previewOperatorOutcomeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewsRedeployContract = previewOutcomeOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/previews/${p('id', previewId)}/redeploy`)
            .body(z.object({}))
    )
    .output(previewOperatorOutcomeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewsTriggerContract = previewOutcomeOps
    .create()
    .path('/previews/trigger/manual')
    .input((b) => b.body(triggerPullRequestPreviewInputSchema))
    .output(previewOperatorOutcomeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewsApprovalsListContract = previewApprovalListOps
    .list()
    .path('/previews/queue/approvals')
    .input((b) => b.query(previewApprovalsQuerySchema))
    .output(previewApprovalListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewsApproveContract = previewApprovalDecisionOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/previews/queue/approvals/${p('approvalId', z.uuid())}/approve`
            )
            .body(z.object({}))
    )
    .output(previewApprovalDecisionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewsRejectContract = previewApprovalDecisionOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/previews/queue/approvals/${p('approvalId', z.uuid())}/reject`
            )
            .body(rejectPreviewApprovalInputSchema)
    )
    .output(previewApprovalDecisionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewsAccessContract = previewAccessOps
    .read()
    .input((b) => b.params((p) => p`/previews/${p('id', previewId)}/access`))
    .output(previewAccessOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewsSecretBindingsListContract = previewSecretBindingsOps
    .list()
    .path('/previews/bindings/secrets')
    .input((b) => b.query(serviceBindingQuery))
    .output(previewSecretBindingsOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewsSecretBindingUpsertContract = previewSecretBindingOps
    .create()
    .path('/previews/bindings/secrets')
    .input((b) => b.body(upsertPreviewSecretBindingInputSchema))
    .output(previewSecretBindingSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewsSecretBindingRemoveContract = previewRemoveBindingOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/previews/bindings/secrets/${p('id', previewId)}/remove`
            )
            .body(removePreviewBindingInputSchema)
    )
    .output(previewRemoveBindingOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewsDependencyBindingsListContract =
    previewDependencyBindingsOps
        .list()
        .path('/previews/bindings/dependencies')
        .input((b) => b.query(serviceBindingQuery))
        .output(previewDependencyBindingsOutputSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const previewsDependencyBindingUpsertContract =
    previewDependencyBindingOps
        .create()
        .path('/previews/bindings/dependencies')
        .input((b) => b.body(upsertPreviewDependencyBindingInputSchema))
        .output(previewDependencyBindingSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const previewsDependencyBindingRemoveContract = previewRemoveBindingOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/previews/bindings/dependencies/${p('id', previewId)}/remove`
            )
            .body(removePreviewBindingInputSchema)
    )
    .output(previewRemoveBindingOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewsProtectionBindingsListContract =
    previewProtectionBindingsOps
        .list()
        .path('/previews/bindings/protection')
        .input((b) => b.query(serviceBindingQuery))
        .output(previewProtectionBindingsOutputSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const previewsProtectionBindingUpsertContract =
    previewProtectionBindingOps
        .create()
        .path('/previews/bindings/protection')
        .input((b) => b.body(upsertPreviewProtectionBindingInputSchema))
        .output(previewProtectionBindingSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const previewsProtectionBindingRemoveContract =
    previewProtectionBindingRemovedOps
        .create()
        .input((b) =>
            b
                .params(
                    (p) =>
                        p`/previews/bindings/protection/${p('id', previewId)}/remove`
                )
                .body(removePreviewProtectionBindingInputSchema)
        )
        .output(previewsProtectionBindingRemovedSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const previewsActionsContract = previewActionsOps
    .list()
    .input((b) =>
        b
            .params((p) => p`/previews/${p('id', previewId)}/actions`)
            .query(previewOperatorActionsQuerySchema)
    )
    .output(previewOperatorActionsOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewsBffContract = oc.router({
    connections: previewsConnectionsContract,
    list: previewsListContract,
    get: previewsGetContract,
    remove: previewsRemoveContract,
    extend: previewsExtendContract,
    retry: previewsRetryContract,
    redeploy: previewsRedeployContract,
    trigger: previewsTriggerContract,
    approvals: previewsApprovalsListContract,
    approve: previewsApproveContract,
    reject: previewsRejectContract,
    access: previewsAccessContract,
    secretBindings: previewsSecretBindingsListContract,
    upsertSecretBinding: previewsSecretBindingUpsertContract,
    removeSecretBinding: previewsSecretBindingRemoveContract,
    dependencyBindings: previewsDependencyBindingsListContract,
    upsertDependencyBinding: previewsDependencyBindingUpsertContract,
    removeDependencyBinding: previewsDependencyBindingRemoveContract,
    protectionBindings: previewsProtectionBindingsListContract,
    upsertProtectionBinding: previewsProtectionBindingUpsertContract,
    removeProtectionBinding: previewsProtectionBindingRemoveContract,
    actions: previewsActionsContract,
})

export type PreviewsBffContract = typeof previewsBffContract
