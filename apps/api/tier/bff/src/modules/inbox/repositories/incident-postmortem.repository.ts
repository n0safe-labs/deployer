import { Context, Effect } from 'effect'

import type {
    InboxPostmortemActionPriority,
    InboxPostmortemActionStatus,
    InboxPostmortemStatus,
    InboxPostmortemTimelineEntry,
} from '@deployer/bff-contracts'
import {
    identityInternalContract,
    type IdentityPostmortemActionRecord,
    type IdentityPostmortemRecord,
} from '@deployer/identity-contracts'
import type { EffectServiceClient } from '@deployer/service-client'
import { identityInternalToken } from '@deployer/shared/core/authz/identity-internal-token'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import { ServiceClients } from '@deployer/shared/server'

import type {
    PostmortemActionRecord,
    PostmortemRecord,
} from '../incident-postmortem/incident-postmortem.model'

type IdentityInternalClient = EffectServiceClient<
    typeof identityInternalContract
>['raw']

/** The columns one document write may set. Lifecycle columns are added by the method. */
export type PostmortemPatch = {
    readonly title?: string
    readonly summary?: string
    readonly rootCause?: string
    readonly impact?: string
    readonly detection?: string
    readonly contributingFactors?: readonly string[]
    readonly lessons?: readonly string[]
    readonly timeline?: readonly InboxPostmortemTimelineEntry[]
    readonly status?: InboxPostmortemStatus
    readonly approvedBy?: string | null
    readonly approvedAt?: Date | null
    readonly publishedAt?: Date | null
    readonly updatedBy?: string | null
}

/** The fields a draft insert needs. */
export type NewPostmortemRecord = {
    readonly incidentId: string
    readonly resourceKey: string
    readonly organizationId?: string | null
    readonly title: string
    readonly summary?: string
    readonly rootCause?: string
    readonly impact?: string
    readonly detection?: string
    readonly contributingFactors?: readonly string[]
    readonly lessons?: readonly string[]
    readonly timeline?: readonly InboxPostmortemTimelineEntry[]
    readonly createdBy: string | null
}

/** The fields one action insert needs. */
export type NewPostmortemAction = {
    readonly postmortemId: string
    readonly position?: number
    readonly title: string
    readonly description?: string
    readonly ownerUserId?: string | null
    readonly ownerLabel?: string | null
    readonly priority?: InboxPostmortemActionPriority
    readonly dueAt?: Date | null
    readonly createdBy: string | null
}

/** The fields one action update may set. */
export type PostmortemActionPatch = {
    readonly position?: number
    readonly title?: string
    readonly description?: string
    readonly ownerUserId?: string | null
    readonly ownerLabel?: string | null
    readonly priority?: InboxPostmortemActionPriority
    readonly status?: InboxPostmortemActionStatus
    readonly dueAt?: Date | null
    readonly completedAt?: Date | null
}

const withIdentity = <A>(
    run: (client: IdentityInternalClient) => Effect.Effect<A, unknown>
): Effect.Effect<A, StorageFailure, ServiceClients | PlatformSecret> =>
    Effect.gen(function* () {
        const clients = yield* ServiceClients
        const token = yield* identityInternalToken({ source: 'svc-bff' })
        const client = clients.systemActorEffectFor(
            'identity',
            identityInternalContract,
            token
        )
        return yield* run(client)
    }).pipe(
        Effect.mapError((cause) =>
            cause instanceof StorageFailure
                ? cause
                : new StorageFailure({ cause })
        )
    )

export type IncidentPostmortemRepositoryShape = {
    readonly findByIncidentId: (
        incidentId: string
    ) => Effect.Effect<
        PostmortemRecord | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly insert: (
        input: NewPostmortemRecord
    ) => Effect.Effect<
        PostmortemRecord,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /** Answers `null` when the stored version differs from `expectedRowVersion`. */
    readonly update: (
        id: string,
        patch: PostmortemPatch,
        expectedRowVersion: number
    ) => Effect.Effect<
        PostmortemRecord | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly listActions: (
        postmortemId: string
    ) => Effect.Effect<
        PostmortemActionRecord[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly insertAction: (
        input: NewPostmortemAction
    ) => Effect.Effect<
        PostmortemActionRecord,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly updateAction: (
        postmortemId: string,
        actionId: string,
        patch: PostmortemActionPatch
    ) => Effect.Effect<
        PostmortemActionRecord | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly deleteAction: (
        postmortemId: string,
        actionId: string
    ) => Effect.Effect<boolean, StorageFailure, ServiceClients | PlatformSecret>
}

const toPostmortem = (
    row: IdentityPostmortemRecord
): PostmortemRecord => row

const toAction = (
    row: IdentityPostmortemActionRecord
): PostmortemActionRecord => row

export class IncidentPostmortemRepository extends Context.Service<
    IncidentPostmortemRepository,
    IncidentPostmortemRepositoryShape
>()('bff/IncidentPostmortemRepository') {
    static readonly live = class IncidentPostmortemRepositoryImpl implements IncidentPostmortemRepositoryShape {
        findByIncidentId(
            incidentId: string
        ): ReturnType<IncidentPostmortemRepositoryShape['findByIncidentId']> {
            return withIdentity((client) =>
                client
                    .findIncidentPostmortem({ incidentId })
                    .pipe(Effect.map((row) => (row === null ? null : toPostmortem(row))))
            )
        }

        insert(
            input: NewPostmortemRecord
        ): ReturnType<IncidentPostmortemRepositoryShape['insert']> {
            return withIdentity((client) =>
                client
                    .insertIncidentPostmortem({
                        incidentId: input.incidentId,
                        resourceKey: input.resourceKey,
                        ...(input.organizationId === undefined
                            ? {}
                            : { organizationId: input.organizationId }),
                        title: input.title,
                        ...(input.summary === undefined
                            ? {}
                            : { summary: input.summary }),
                        ...(input.rootCause === undefined
                            ? {}
                            : { rootCause: input.rootCause }),
                        ...(input.impact === undefined
                            ? {}
                            : { impact: input.impact }),
                        ...(input.detection === undefined
                            ? {}
                            : { detection: input.detection }),
                        ...(input.contributingFactors === undefined
                            ? {}
                            : {
                                  contributingFactors: [
                                      ...input.contributingFactors,
                                  ],
                              }),
                        ...(input.lessons === undefined
                            ? {}
                            : { lessons: [...input.lessons] }),
                        ...(input.timeline === undefined
                            ? {}
                            : { timeline: [...input.timeline] }),
                        createdBy: input.createdBy,
                    })
                    .pipe(Effect.map(toPostmortem))
            )
        }

        update(
            id: string,
            patch: PostmortemPatch,
            expectedRowVersion: number
        ): ReturnType<IncidentPostmortemRepositoryShape['update']> {
            return withIdentity((client) =>
                client
                    .updateIncidentPostmortem({
                        id,
                        expectedRowVersion,
                        patch: {
                            ...(patch.title === undefined
                                ? {}
                                : { title: patch.title }),
                            ...(patch.summary === undefined
                                ? {}
                                : { summary: patch.summary }),
                            ...(patch.rootCause === undefined
                                ? {}
                                : { rootCause: patch.rootCause }),
                            ...(patch.impact === undefined
                                ? {}
                                : { impact: patch.impact }),
                            ...(patch.detection === undefined
                                ? {}
                                : { detection: patch.detection }),
                            ...(patch.contributingFactors === undefined
                                ? {}
                                : {
                                      contributingFactors: [
                                          ...patch.contributingFactors,
                                      ],
                                  }),
                            ...(patch.lessons === undefined
                                ? {}
                                : { lessons: [...patch.lessons] }),
                            ...(patch.timeline === undefined
                                ? {}
                                : { timeline: [...patch.timeline] }),
                            ...(patch.status === undefined
                                ? {}
                                : { status: patch.status }),
                            ...(patch.approvedBy === undefined
                                ? {}
                                : { approvedBy: patch.approvedBy }),
                            ...(patch.approvedAt === undefined
                                ? {}
                                : { approvedAt: patch.approvedAt }),
                            ...(patch.publishedAt === undefined
                                ? {}
                                : { publishedAt: patch.publishedAt }),
                            ...(patch.updatedBy === undefined
                                ? {}
                                : { updatedBy: patch.updatedBy }),
                        },
                    })
                    .pipe(
                        Effect.map((row) =>
                            row === null ? null : toPostmortem(row)
                        )
                    )
            )
        }

        listActions(
            postmortemId: string
        ): ReturnType<IncidentPostmortemRepositoryShape['listActions']> {
            return withIdentity((client) =>
                client
                    .listIncidentPostmortemActions({ postmortemId })
                    .pipe(Effect.map((result) => result.actions.map(toAction)))
            )
        }

        insertAction(
            input: NewPostmortemAction
        ): ReturnType<IncidentPostmortemRepositoryShape['insertAction']> {
            return withIdentity((client) =>
                client
                    .insertIncidentPostmortemAction({
                        postmortemId: input.postmortemId,
                        ...(input.position === undefined
                            ? {}
                            : { position: input.position }),
                        title: input.title,
                        ...(input.description === undefined
                            ? {}
                            : { description: input.description }),
                        ...(input.ownerUserId === undefined
                            ? {}
                            : { ownerUserId: input.ownerUserId }),
                        ...(input.ownerLabel === undefined
                            ? {}
                            : { ownerLabel: input.ownerLabel }),
                        ...(input.priority === undefined
                            ? {}
                            : { priority: input.priority }),
                        ...(input.dueAt === undefined
                            ? {}
                            : { dueAt: input.dueAt }),
                        createdBy: input.createdBy,
                    })
                    .pipe(Effect.map(toAction))
            )
        }

        updateAction(
            postmortemId: string,
            actionId: string,
            patch: PostmortemActionPatch
        ): ReturnType<IncidentPostmortemRepositoryShape['updateAction']> {
            return withIdentity((client) =>
                client
                    .updateIncidentPostmortemAction({
                        postmortemId,
                        actionId,
                        patch: {
                            ...(patch.position === undefined
                                ? {}
                                : { position: patch.position }),
                            ...(patch.title === undefined
                                ? {}
                                : { title: patch.title }),
                            ...(patch.description === undefined
                                ? {}
                                : { description: patch.description }),
                            ...(patch.ownerUserId === undefined
                                ? {}
                                : { ownerUserId: patch.ownerUserId }),
                            ...(patch.ownerLabel === undefined
                                ? {}
                                : { ownerLabel: patch.ownerLabel }),
                            ...(patch.priority === undefined
                                ? {}
                                : { priority: patch.priority }),
                            ...(patch.status === undefined
                                ? {}
                                : { status: patch.status }),
                            ...(patch.dueAt === undefined
                                ? {}
                                : { dueAt: patch.dueAt }),
                            ...(patch.completedAt === undefined
                                ? {}
                                : { completedAt: patch.completedAt }),
                        },
                    })
                    .pipe(
                        Effect.map((row) =>
                            row === null ? null : toAction(row)
                        )
                    )
            )
        }

        deleteAction(
            postmortemId: string,
            actionId: string
        ): ReturnType<IncidentPostmortemRepositoryShape['deleteAction']> {
            return withIdentity((client) =>
                client
                    .deleteIncidentPostmortemAction({
                        postmortemId,
                        actionId,
                    })
                    .pipe(Effect.map((result) => result.deleted))
            )
        }
    }
}
