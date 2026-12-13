import { Context, Effect } from 'effect'

import { ResourceNotFound } from '@/modules/project/domain/project/project.errors'

import { ActivityInvalid } from '../domain/activity.errors'
import { ActivityStore } from '../repositories/activity.repository'

import type { ProjectActivityRecordInput } from '@deployer/project-contracts/modules/activity/index'

/**
 * The one writer door for the project activity feed (D05).
 *
 * ── WHO CALLS THIS ──────────────────────────────────────────────────────────
 * Owning services inside this tier (`comments.create` stamps
 * `comment_posted`; the deployment/service/membership writers the primary
 * integrates next — see the D05 integration report) and the tier-to-tier
 * `activity.record` procedure, which forwards here. Nobody else writes feed
 * rows: a second insert path would fork the fan-out recipients computation.
 *
 * ── WHAT IT GUARANTEES ──────────────────────────────────────────────────────
 * - A `user` act names its actor (the DB check, re-stated for direct callers
 *   who never crossed the contract's zod refine).
 * - `organizationId` is stamped from the PROJECT ROW, never from the caller:
 *   `activity.record` is a trusted peer door, and the tenant of a feed entry
 *   is its project's tenant.
 * - The row and its `project.activity.recorded` outbox envelope commit in
 *   one transaction (see `ActivityStore.recordWithOutbox`).
 */
class ActivityRecorderImpl {
    record(
        input: ProjectActivityRecordInput,
        options: {
            /** Mentioned users to union into the fan-out (`comment_posted`). */
            readonly mentionUserIds?: readonly string[]
        } = {}
    ) {
        return Effect.gen({ self: this }, function* () {
            if (input.actorKind === 'user' && !input.actorId) {
                return yield* Effect.fail(
                    new ActivityInvalid({
                        reason: 'actorId is required when actorKind is user',
                    })
                )
            }
            const store = yield* ActivityStore
            const organizationId = yield* store.findProjectOrganizationId(
                input.projectId
            )
            if (organizationId === null) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Project',
                        id: input.projectId,
                    })
                )
            }
            const written = yield* store.recordWithOutbox({
                organizationId,
                projectId: input.projectId,
                actorId: input.actorId ?? null,
                actorKind: input.actorKind,
                kind: input.kind,
                resourceKind: input.resourceKind,
                resourceId: input.resourceId,
                resourceLabel: input.resourceLabel ?? null,
                href: input.href,
                detail: input.detail ?? null,
                metadata: input.metadata ?? {},
                mentionUserIds: options.mentionUserIds ?? [],
            })
            return { id: written.id }
        })
    }
}

export type ActivityRecorderShape = ActivityRecorderImpl

/** Effect key = NestJS token; exported so owning services inject the recorder. */
export class ActivityRecorder extends Context.Service<
    ActivityRecorder,
    ActivityRecorderShape
>()('project/ActivityRecorder') {
    static readonly live: ActivityRecorderShape = new ActivityRecorderImpl()
}
