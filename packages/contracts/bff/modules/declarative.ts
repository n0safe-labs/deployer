import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    environmentKindSchema,
    environmentStatusSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    declarativeApplyInputSchema,
    declarativeApplyResultSchema,
    declarativeDriftSchema,
    declarativeEnvironmentCloneInputSchema,
    declarativeEnvironmentCloneResultSchema,
    declarativeEnvironmentPauseInputSchema,
    declarativeEnvironmentPauseResultSchema,
    declarativeHistoryPageSchema,
    declarativeHistoryQuerySchema,
    declarativePlanInputSchema,
    declarativePlanSchema,
    declarativeSecretBindingSchema,
    declarativeSecretCreateInputSchema,
    declarativeSecretListSchema,
    declarativeSecretNameSchema,
    declarativeSecretRemoveResultSchema,
    matrixCopyInputSchema,
    matrixCopyResultSchema,
    matrixPreviewInputSchema,
    matrixPreviewSchema,
    matrixSaveInputSchema,
    matrixViewSchema,
} from '@deployer/project-contracts/modules/declarative/index'
import { deploymentPromoteOutputSchema } from '@deployer/runtime-contracts/modules/deployment/crud'

/**
 * Declarative configuration — the screen's view of `deployer.yaml`, its secret
 * registry, the environment matrix and the environment lifecycle actions.
 *
 * ── WHY THE SCHEMAS ARE THE PROJECT SERVICE'S ───────────────────────────────
 * The owner parses the document, computes the diff, decides whether a stale
 * hash is refused and owns the environment rows. Every body/output below is
 * the project contract's own schema, so the screen can only render what the
 * service actually answers; this module adds the BFF's full paths and the two
 * composed reads (`environments.list`, `environments.promote`) it alone can
 * produce.
 *
 * ── WHY PROMOTE IS HERE AND NOT IN THE PROJECT CONTRACT ─────────────────────
 * Promotion is the runtime's `deployment.promote`: it keeps the ledger and the
 * approval rules. The BFF delegates to it and returns its answer untouched; a
 * second promote rule here would be a second source of truth.
 *
 * ── WHAT NEVER CROSSES THIS SURFACE ─────────────────────────────────────────
 * A secret value. The registry is a name and a pointer; the matrix exposes
 * presence, a hash and a masked flag. `value` is a WRITE-ONLY field on the
 * matrix save body, and no read returns it.
 *
 * Every exported symbol is prefixed `declarative…`: the BFF barrel re-exports
 * every module with `export *`.
 */

export type {
    DeclarativeApplyInput,
    DeclarativeApplyResult,
    DeclarativeDrift,
    DeclarativeEnvironmentCloneChange,
    DeclarativeEnvironmentCloneCopy,
    DeclarativeEnvironmentCloneInput,
    DeclarativeEnvironmentCloneResult,
    DeclarativeEnvironmentCloneTarget,
    DeclarativeEnvironmentPauseInput,
    DeclarativeEnvironmentPauseResult,
    DeclarativeHistoryEntry,
    DeclarativeHistoryPage,
    DeclarativeHistoryQuery,
    DeclarativePlan,
    DeclarativePlanInput,
    DeclarativeSecretBinding,
    DeclarativeSecretCreateInput,
    DeclarativeSecretList,
    DeclarativeSecretReference,
    DeclarativeSecretRemoveResult,
    MatrixCell,
    MatrixChange,
    MatrixCopyInput,
    MatrixCopyResult,
    MatrixEnvironment,
    MatrixPreview,
    MatrixPreviewInput,
    MatrixRowInput,
    MatrixRowView,
    MatrixSaveInput,
    MatrixScope,
    MatrixValueType,
    MatrixView,
} from '@deployer/project-contracts/modules/declarative/index'

// ── Plan / apply / drift / history ──────────────────────────────────────────

const declarativePlanParamsSchema = z.object({ projectId: z.uuid() })

const declarativePlanOps = standard.zod(
    declarativePlanSchema,
    'declarativePlan'
)

/**
 * POST /projects/{projectId}/declarative/plan
 *
 * Diff in, diff out — no effects. The returned `planHash` is the hash `apply`
 * accepts, so the plan a person approved is the plan that runs.
 */
export const bffDeclarativePlanContract = declarativePlanOps
    .create()
    .path('/projects/{projectId}/declarative/plan')
    .input((b) =>
        b.params(declarativePlanParamsSchema).body(declarativePlanInputSchema)
    )
    .output(declarativePlanSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const declarativeApplyOps = standard.zod(
    declarativeApplyResultSchema,
    'declarativeApply'
)

/**
 * POST /projects/{projectId}/declarative/apply
 *
 * Idempotent and ordered. `expectedPlanHash` is required by the owner's body:
 * apply refuses a diff the caller never showed a person.
 */
export const bffDeclarativeApplyContract = declarativeApplyOps
    .create()
    .path('/projects/{projectId}/declarative/apply')
    .input((b) =>
        b.params(declarativePlanParamsSchema).body(declarativeApplyInputSchema)
    )
    .output(declarativeApplyResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const declarativeDriftOps = standard.zod(
    declarativeDriftSchema,
    'declarativeDrift'
)

/** GET /projects/{projectId}/declarative/drift — field names only, never values. */
export const bffDeclarativeDriftContract = declarativeDriftOps
    .read()
    .path('/projects/{projectId}/declarative/drift')
    .input((b) => b.params(declarativePlanParamsSchema))
    .output(declarativeDriftSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const declarativeHistoryOps = standard.zod(
    declarativeHistoryPageSchema,
    'declarativeHistory'
)

/** GET /projects/{projectId}/declarative/history — the durable plan/apply log. */
export const bffDeclarativeHistoryContract = declarativeHistoryOps
    .list()
    .path('/projects/{projectId}/declarative/history')
    .input((b) =>
        b
            .params(declarativePlanParamsSchema)
            .query(declarativeHistoryQuerySchema)
    )
    .output(declarativeHistoryPageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Secrets (names and pointers, never values) ──────────────────────────────

const declarativeSecretOps = standard.zod(
    declarativeSecretBindingSchema,
    'declarativeSecret'
)

export const bffDeclarativeSecretListContract = declarativeSecretOps
    .list()
    .path('/projects/{projectId}/declarative/secrets')
    .input((b) => b.params(declarativePlanParamsSchema))
    .output(declarativeSecretListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffDeclarativeSecretCreateContract = declarativeSecretOps
    .create()
    .path('/projects/{projectId}/declarative/secrets')
    .input((b) =>
        b
            .params(declarativePlanParamsSchema)
            .body(declarativeSecretCreateInputSchema)
    )
    .output(declarativeSecretBindingSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const declarativeSecretRemoveParamsSchema = z.object({
    projectId: z.uuid(),
    name: declarativeSecretNameSchema,
})

export const bffDeclarativeSecretRemoveContract = declarativeSecretOps
    .delete()
    .path('/projects/{projectId}/declarative/secrets/{name}')
    .input((b) => b.params(declarativeSecretRemoveParamsSchema))
    .output(declarativeSecretRemoveResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Environment matrix ──────────────────────────────────────────────────────

const declarativeMatrixOps = standard.zod(matrixViewSchema, 'declarativeMatrix')

export const bffDeclarativeMatrixReadContract = declarativeMatrixOps
    .read()
    .path('/projects/{projectId}/declarative/matrix')
    .input((b) => b.params(declarativePlanParamsSchema))
    .output(matrixViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffDeclarativeMatrixPreviewContract = declarativeMatrixOps
    .create()
    .path('/projects/{projectId}/declarative/matrix/preview')
    .input((b) =>
        b.params(declarativePlanParamsSchema).body(matrixPreviewInputSchema)
    )
    .output(matrixPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffDeclarativeMatrixSaveContract = declarativeMatrixOps
    .update()
    .path('/projects/{projectId}/declarative/matrix')
    .input((b) =>
        b.params(declarativePlanParamsSchema).body(matrixSaveInputSchema)
    )
    .output(matrixPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffDeclarativeMatrixCopyContract = declarativeMatrixOps
    .create()
    .path('/projects/{projectId}/declarative/matrix/copy')
    .input((b) =>
        b.params(declarativePlanParamsSchema).body(matrixCopyInputSchema)
    )
    .output(matrixCopyResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Environments: the composed list, clone, pause, promote ──────────────────

/**
 * One row of the environment table.
 *
 * `active` is the environment's own `is_active`; `status` is the health status
 * the project service last recorded. They are different facts on purpose: a
 * paused environment can still be healthy for the workloads already running.
 */
export const declarativeEnvironmentRowSchema = z.object({
    projectId: z.uuid(),
    projectName: z.string(),
    id: z.uuid(),
    name: z.string(),
    slug: z.string(),
    kind: environmentKindSchema,
    active: z.boolean(),
    requireApproval: z.boolean(),
    status: environmentStatusSchema,
})
export type DeclarativeEnvironmentRow = z.output<
    typeof declarativeEnvironmentRowSchema
>

export const declarativeEnvironmentsListQuerySchema = z.object({
    projectId: z.uuid().optional(),
})

/**
 * Every environment the caller can read, with the project list the selector
 * needs.
 *
 * `notChecked` names the projects whose environment read failed (or
 * `project list` for the whole source): an empty table must never be mistaken
 * for "there are no environments".
 */
export const declarativeEnvironmentsListSchema = z.object({
    projects: z.array(z.object({ id: z.uuid(), name: z.string() })),
    items: z.array(declarativeEnvironmentRowSchema),
    notChecked: z.array(z.string()),
    generatedAt: z.string(),
})
export type DeclarativeEnvironmentsList = z.output<
    typeof declarativeEnvironmentsListSchema
>

const declarativeEnvironmentsOps = standard.zod(
    declarativeEnvironmentsListSchema,
    'declarativeEnvironments'
)

/** GET /declarative/environments — the settings table, across projects. */
export const declarativeEnvironmentsListContract = declarativeEnvironmentsOps
    .list()
    .path('/declarative/environments')
    .input((b) => b.query(declarativeEnvironmentsListQuerySchema))
    .output(declarativeEnvironmentsListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const declarativeEnvironmentParamsSchema = z.object({
    projectId: z.uuid(),
    environmentId: z.uuid(),
})

const declarativeEnvironmentCloneOps = standard.zod(
    declarativeEnvironmentCloneResultSchema,
    'declarativeEnvironmentClone'
)

/** POST …/environments/{environmentId}/clone — `environmentId` is the SOURCE. */
export const bffDeclarativeEnvironmentCloneContract =
    declarativeEnvironmentCloneOps
        .create()
        .path(
            '/projects/{projectId}/declarative/environments/{environmentId}/clone'
        )
        .input((b) =>
            b
                .params(declarativeEnvironmentParamsSchema)
                .body(declarativeEnvironmentCloneInputSchema)
        )
        .output(declarativeEnvironmentCloneResultSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const declarativeEnvironmentPauseOps = standard.zod(
    declarativeEnvironmentPauseResultSchema,
    'declarativeEnvironmentPause'
)

/**
 * PUT …/environments/{environmentId}/pause
 *
 * Pause stops NEW deployments; running workloads keep serving and nothing is
 * deleted. The owner's body requires `confirm: true`.
 */
export const bffDeclarativeEnvironmentPauseContract =
    declarativeEnvironmentPauseOps
        .update()
        .path(
            '/projects/{projectId}/declarative/environments/{environmentId}/pause'
        )
        .input((b) =>
            b
                .params(declarativeEnvironmentParamsSchema)
                .body(declarativeEnvironmentPauseInputSchema)
        )
        .output(declarativeEnvironmentPauseResultSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const declarativeEnvironmentPromoteInputSchema = z.object({
    deploymentId: z.uuid(),
    note: z.string().max(500).optional(),
})
export type DeclarativeEnvironmentPromoteInput = z.output<
    typeof declarativeEnvironmentPromoteInputSchema
>

const declarativeEnvironmentPromoteOps = standard.zod(
    deploymentPromoteOutputSchema,
    'declarativeEnvironmentPromote'
)

/**
 * POST …/environments/{environmentId}/promote
 *
 * The body names a SUCCESSFUL deployment; the runtime replays its exact image
 * and digest into this environment. The route's environment is the target —
 * the same fact the runtime's own promote body carries — and the runtime still
 * owns the promotion ledger and the approval rule. The BFF never bypasses
 * either: it forwards the call and the refusal unchanged.
 */
export const declarativeEnvironmentPromoteContract =
    declarativeEnvironmentPromoteOps
        .create()
        .path(
            '/projects/{projectId}/declarative/environments/{environmentId}/promote'
        )
        .input((b) =>
            b
                .params(declarativeEnvironmentParamsSchema)
                .body(declarativeEnvironmentPromoteInputSchema)
        )
        .output(deploymentPromoteOutputSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

// ── The router ──────────────────────────────────────────────────────────────

export const bffDeclarativeContract = oc.router({
    plan: bffDeclarativePlanContract,
    apply: bffDeclarativeApplyContract,
    drift: bffDeclarativeDriftContract,
    history: bffDeclarativeHistoryContract,
    secrets: oc.router({
        list: bffDeclarativeSecretListContract,
        create: bffDeclarativeSecretCreateContract,
        remove: bffDeclarativeSecretRemoveContract,
    }),
    matrix: oc.router({
        read: bffDeclarativeMatrixReadContract,
        preview: bffDeclarativeMatrixPreviewContract,
        save: bffDeclarativeMatrixSaveContract,
        copy: bffDeclarativeMatrixCopyContract,
    }),
    environments: oc.router({
        list: declarativeEnvironmentsListContract,
        clone: bffDeclarativeEnvironmentCloneContract,
        pause: bffDeclarativeEnvironmentPauseContract,
        promote: declarativeEnvironmentPromoteContract,
    }),
})

export type DeclarativeContract = typeof bffDeclarativeContract
