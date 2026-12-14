/**
 * Publishes the pull-request status check to the provider.
 *
 * The platform's OWN state (the preview row + the check ledger) is written
 * first: a provider refusal is recorded as a typed `refusalReason`, never
 * thrown at the preview lifecycle. A retried delivery with the same
 * `(state, delivery)` is a no-op, so a webhook redelivery cannot post a second
 * check; a GitHub check run's id is carried into the next write so it is
 * UPDATED instead of duplicated.
 *
 * There is no polling here: the provider is called when the platform has
 * something to say, and its answer (or its refusal) is what the ledger holds.
 */
import { Context, Effect, Result } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import type { PullRequestPreviewRow } from '@deployer/schema/global/platform/preview-environment'
import type { PreviewStatusCheckRow } from '@deployer/schema/global/platform/preview-status-check'

import { GitHub } from '@/core/ports/github.port'
import { GitProviderConnectionsStore } from '@/modules/git-providers/repositories/git-provider-connections.repository'
import { GitProviderClientRegistry } from '@/modules/git-providers/services/git-provider-client/git-provider-client.registry'
import {
    GitProviderApiError,
    type GitProviderConnectionSecrets,
    type GitProviderStatusState,
} from '@/modules/git-providers/services/git-provider.types'

import {
    PreviewStatusChecksStore,
    type PreviewStatusChecksStoreShape,
} from '../../repositories/preview-status-checks.repository'

/** The one check name the console and the provider both show. */
export const PREVIEW_STATUS_CONTEXT = 'deployer/preview'

export type PreviewStatusRefusalReason =
    | 'provider_not_connected'
    | 'provider_unauthorized'
    | 'provider_unsupported'
    | 'provider_unreachable'
    | 'repository_not_found'
    | 'invalid_status_payload'

export type PreviewStatusTransitionInput = {
    /** What the check says, in operator language. */
    description: string
    /** The preview URL once one exists; null while the preview is still queued. */
    targetUrl?: string | null
    deliveryId: string
    /** Defaults to the preview's own head commit. */
    commitSha?: string
}

export type PreviewStatusTransitionResult = {
    /** The ledger row, or null when even the local write failed. */
    check: PreviewStatusCheckRow | null
    /** True when the provider was NOT told (no connection, no permission, …). */
    refused: boolean
}

type ConnectionsRequirements =
    | GitProviderConnectionsStore
    | RequirementsOf<Context.Service.Shape<typeof GitProviderConnectionsStore>>
type RegistryRequirements =
    | GitProviderClientRegistry
    | RequirementsOf<Context.Service.Shape<typeof GitProviderClientRegistry>>
type ChecksRequirements =
    PreviewStatusChecksStore | RequirementsOf<PreviewStatusChecksStoreShape>

export type PreviewStatusServiceShape = {
    readonly transition: (
        preview: PullRequestPreviewRow,
        state: GitProviderStatusState,
        input: PreviewStatusTransitionInput
    ) => Effect.Effect<
        PreviewStatusTransitionResult,
        unknown,
        | ConnectionsRequirements
        | RegistryRequirements
        | ChecksRequirements
        | GitHub
    >
    /** The check a torn-down preview leaves behind: success, "Preview removed", no link. */
    readonly remove: (
        preview: PullRequestPreviewRow,
        deliveryId: string
    ) => Effect.Effect<
        PreviewStatusTransitionResult,
        unknown,
        | ConnectionsRequirements
        | RegistryRequirements
        | ChecksRequirements
        | GitHub
    >
}

/** The stored connection's probe state, read without asserting a wider row type. */
function connectionStateOf(
    connection: GitProviderConnectionSecrets & {
        readonly status?: unknown
        readonly isActive?: unknown
    }
): {
    status: string | null
    active: boolean
} {
    return {
        status:
            typeof connection.status === 'string' ? connection.status : null,
        active:
            typeof connection.isActive === 'boolean'
                ? connection.isActive
                : true,
    }
}

/** Why a stored connection cannot publish a check, before the provider is called. */
function connectionRefusalOf(
    connection: GitProviderConnectionSecrets
): PreviewStatusRefusalReason | null {
    const state = connectionStateOf(connection)
    if (!state.active || state.status === 'not_configured') {
        return 'provider_not_connected'
    }
    if (state.status === 'unauthorized') return 'provider_unauthorized'
    return null
}

/** One provider failure, mapped onto the ledger's vocabulary. Never throws. */
function refusalOfApiError(
    error: GitProviderApiError
): PreviewStatusRefusalReason {
    switch (error.kind) {
        case 'unauthorized':
            return 'provider_unauthorized'
        case 'unsupported':
            return 'provider_unsupported'
        case 'not_found':
            return 'repository_not_found'
        case 'invalid':
            return 'invalid_status_payload'
        case 'unavailable':
            return 'provider_unreachable'
    }
}

/**
 * Tag and implementation together: the tag is the contract, `live` the one
 * implementation. A provider failure is a value here, never a failed Effect:
 * the preview lifecycle must not roll back because a check could not post.
 */
export class PreviewStatusService extends Context.Service<
    PreviewStatusService,
    PreviewStatusServiceShape
>()('fleet/PreviewStatusService') {
    static readonly live = class PreviewStatusServiceImpl implements PreviewStatusServiceShape {
        transition(
            preview: PullRequestPreviewRow,
            state: GitProviderStatusState,
            input: PreviewStatusTransitionInput
        ): ReturnType<PreviewStatusServiceShape['transition']> {
            return Effect.gen({ self: this }, function* () {
                const connections = yield* GitProviderConnectionsStore
                const checks = yield* PreviewStatusChecksStore
                const commitSha = input.commitSha ?? preview.headSha
                const targetUrl = input.targetUrl ?? null
                const ledger = {
                    previewId: preview.id,
                    provider: preview.provider,
                    repositoryFullName: preview.repositoryFullName,
                    commitSha,
                    state,
                    context: PREVIEW_STATUS_CONTEXT,
                    targetUrl,
                    externalCheckId: null,
                    deliveryId: input.deliveryId,
                }

                const connection = yield* connections.findById(
                    preview.connectionId
                )
                if (connection === null) {
                    const { row } = yield* checks.upsert({
                        ...ledger,
                        refusalReason: 'provider_not_connected',
                    })
                    return { check: row, refused: true }
                }
                const refusal = connectionRefusalOf(connection)
                if (refusal !== null) {
                    const { row } = yield* checks.upsert({
                        ...ledger,
                        refusalReason: refusal,
                    })
                    return { check: row, refused: true }
                }

                const written = yield* checks.upsert({
                    ...ledger,
                    refusalReason: null,
                })
                // The same delivery writing the same state is a retry: the
                // provider already answered it, so answer with the stored row.
                if (
                    written.previous !== null &&
                    written.previous.state === state &&
                    written.previous.deliveryId === input.deliveryId
                ) {
                    return {
                        check: written.previous,
                        refused: written.previous.refusalReason !== null,
                    }
                }

                const registry = yield* GitProviderClientRegistry
                const posted = yield* Effect.result(
                    registry.postStatus(connection, {
                        repositoryFullName: preview.repositoryFullName,
                        commitSha,
                        state,
                        context: PREVIEW_STATUS_CONTEXT,
                        description: input.description,
                        targetUrl,
                        externalCheckId:
                            written.row.externalCheckId ?? undefined,
                    })
                )
                if (Result.isFailure(posted)) {
                    const reason = refusalOfApiError(posted.failure)
                    const row = yield* checks.markRefusal(
                        written.row.id,
                        reason
                    )
                    return { check: row ?? written.row, refused: true }
                }

                const externalId = posted.success.externalId
                if (
                    externalId === null ||
                    externalId === written.row.externalCheckId
                ) {
                    return { check: written.row, refused: false }
                }
                const row = yield* checks.markExternalId(
                    written.row.id,
                    externalId
                )
                return { check: row ?? written.row, refused: false }
            })
        }

        remove(
            preview: PullRequestPreviewRow,
            deliveryId: string
        ): ReturnType<PreviewStatusServiceShape['remove']> {
            return Effect.gen({ self: this }, function* () {
                return yield* this.transition(preview, 'success', {
                    description: 'Preview removed',
                    targetUrl: null,
                    deliveryId,
                })
            })
        }
    }
}
