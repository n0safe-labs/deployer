'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { declarativeEndpoints } from './endpoints'
import { declarativeInvalidations } from './invalidations'
import { promoteAwaitingApproval, promoteResultText } from './model'

/**
 * Data hooks for Settings → Environments (the declarative surfaces).
 *
 * Every procedure is `orpc.declarative.*` from the BFF screen contract. The
 * reads are one-shot (no polling): they refresh on open, after a write, or by
 * the page's Retry. The writes always separate preview from execution —
 * `matrix.preview`, a copy with `dryRun: true` and a clone with
 * `dryRun: true` change nothing, and only a second, explicit confirm sends
 * the write. A matrix save carries the preview's `expectedHash`; the panel,
 * not this hook, owns re-previewing after a stale-hash refusal.
 *
 * A secret value crosses none of these reads: matrix cells arrive masked
 * (hash only) and a secret binding is a name plus a pointer.
 */

// ─── Environments list (cross-project) ──────────────────────────────────────

/**
 * Every environment the caller can read, with the projects the selector
 * needs. With no `projectId` this asks for all projects; `notChecked` names
 * the sources that could not be read and is shown, never treated as empty.
 */
export function useDeclarativeEnvironments(projectId?: string) {
    return useQuery({
        ...declarativeEndpoints.environmentsList.queryOptions({
            input: {
                query:
                    projectId === undefined || projectId === ''
                        ? {}
                        : { projectId },
            },
        }),
        placeholderData: keepPreviousData,
    })
}

// ─── Per-project reads ──────────────────────────────────────────────────────:

/** The variable × environment grid for one project. Enabled once chosen. */
export function useDeclarativeMatrix(projectId: string | null) {
    return useQuery({
        ...declarativeEndpoints.matrixRead.queryOptions({
            input: { params: { projectId: projectId ?? '' } },
        }),
        enabled: projectId !== null && projectId !== '',
        placeholderData: keepPreviousData,
    })
}

/** The secret registry for one project: names and pointers, never values. */
export function useDeclarativeSecrets(projectId: string | null) {
    return useQuery({
        ...declarativeEndpoints.secretsList.queryOptions({
            input: { params: { projectId: projectId ?? '' } },
        }),
        enabled: projectId !== null && projectId !== '',
        placeholderData: keepPreviousData,
    })
}

/** The durable plan/apply log for one project, newest first page. */
export function useDeclarativeHistory(projectId: string | null, limit = 20) {
    return useQuery({
        ...declarativeEndpoints.history.queryOptions({
            input: {
                params: { projectId: projectId ?? '' },
                query: { limit, offset: 0 },
            },
        }),
        enabled: projectId !== null && projectId !== '',
        placeholderData: keepPreviousData,
    })
}

/** Field-name drift between live state and the applied document. Read-only. */
export function useDeclarativeDrift(projectId: string | null) {
    return useQuery({
        ...declarativeEndpoints.drift.queryOptions({
            input: { params: { projectId: projectId ?? '' } },
        }),
        enabled: projectId !== null && projectId !== '',
        placeholderData: keepPreviousData,
    })
}

// ─── Matrix writes: preview, then save; copy with a dry-run gate ───────────

/**
 * Preview a matrix write for one environment. No effects: the answer carries
 * the diff and the `hash` a save must send back as `expectedHash`.
 */
export function useMatrixPreview() {
    return useMutationToast({
        ...declarativeEndpoints.matrixPreview.mutationOptions(),
        label: 'Preview matrix',
        success: 'Preview ready — nothing saved yet',
    })
}

/**
 * Save the approved preview. The caller passes the preview's hash as
 * `expectedHash`; a stale hash is refused by the server and surfaced by the
 * toast — the panel then requires a fresh preview instead of retrying.
 */
export function useMatrixSave() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        declarativeEndpoints,
        declarativeInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.matrixSave.mutationOptions(),
        label: 'Save matrix',
        success: 'Matrix saved',
    })
}

/**
 * Copy rows between environments. `dryRun` defaults to true in the contract
 * and in this hook's callers: a dry run answers with the diff and copies
 * nothing; only the explicit confirm sends `dryRun: false`.
 */
export function useMatrixCopy() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        declarativeEndpoints,
        declarativeInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.matrixCopy.mutationOptions(),
        label: 'Copy variables',
        success: (_data, variables) =>
            variables.body.dryRun === false
                ? 'Variables copied'
                : 'Copy preview ready — nothing copied yet',
    })
}

// ─── Secret bindings: pointer only ─────────────────────────────────────────

/**
 * Bind a secret name to an existing environment variable. There is no value
 * in this body by contract: the value lives on the variables surface and this
 * only records the pointer.
 */
export function useCreateSecretBinding() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        declarativeEndpoints,
        declarativeInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.secretsCreate.mutationOptions(),
        label: 'Bind secret',
        success: 'Secret bound',
    })
}

/** Remove a binding. The underlying variable is kept (see the confirm copy). */
export function useRemoveSecretBinding() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        declarativeEndpoints,
        declarativeInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.secretsRemove.mutationOptions(),
        label: 'Remove secret binding',
        success: 'Secret binding removed',
    })
}

// ─── Environment lifecycle: clone (preview-gated), pause, promote ─────────

/**
 * Clone an environment into a new or existing target. A clone is not a
 * promotion: it copies declarations (services, variables, resources) and
 * starts as a dry-run preview. `dryRun: false` is sent only after the
 * preview's diff was confirmed.
 */
export function useCloneEnvironment() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        declarativeEndpoints,
        declarativeInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.environmentsClone.mutationOptions(),
        label: 'Clone environment',
        success: (_data, variables) =>
            variables.body.dryRun === false
                ? 'Environment cloned'
                : 'Clone preview ready — nothing created yet',
    })
}

/**
 * Pause or resume an environment. The body always carries `confirm: true`;
 * pausing stops new deployments and deletes nothing.
 */
export function usePauseEnvironment() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        declarativeEndpoints,
        declarativeInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.environmentsPause.mutationOptions(),
        label: 'Pause environment',
        success: (result) =>
            result.paused
                ? `${result.name} paused — no new deployments`
                : `${result.name} resumed`,
    })
}

/**
 * Promote a successful deployment into an environment, delegating to the
 * runtime's own promote (ledger + approval rules stay there). The answer's
 * `status` may be `awaiting_approval` when the target requires approval.
 */
export function usePromoteEnvironment(
    onDone?: (result: { status: string; message: string }) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        declarativeEndpoints,
        declarativeInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.environmentsPromote.mutationOptions({
            onSuccess: (result) => {
                onDone?.(result)
            },
        }),
        label: 'Promote deployment',
        success: (result) =>
            promoteAwaitingApproval(result.status)
                ? 'Promotion queued — awaiting approval'
                : promoteResultText(result),
    })
}

// ─── Plan / apply (document diff; hashes and refs only) ────────────────────

/**
 * Plan a `deployer.yaml` document: diff in, diff out, no effects. Callers
 * show the changes, the `planHash` and the secret refs (name/ref/hash) —
 * never a resolved value.
 */
export function useDeclarativePlan() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        declarativeEndpoints,
        declarativeInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.plan.mutationOptions(),
        label: 'Plan document',
        success: 'Plan ready — nothing applied yet',
    })
}

/**
 * Apply an approved plan. `expectedPlanHash` is required by the contract, so
 * a diff nobody approved cannot run; a stale one is refused, not retried.
 */
export function useDeclarativeApply() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        declarativeEndpoints,
        declarativeInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.apply.mutationOptions(),
        label: 'Apply document',
        success: 'Document applied',
    })
}
