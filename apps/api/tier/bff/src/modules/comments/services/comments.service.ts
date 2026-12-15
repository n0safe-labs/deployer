import { Context, Effect } from 'effect'

import { commentsContract } from '@deployer/project-contracts/modules/comments/index'
import type {
    ResourceComment,
    ResourceCommentCreateInput,
    ResourceCommentListInput,
    ResourceCommentUpdateInput,
} from '@deployer/project-contracts/modules/comments/index'

import { ServiceClients } from '@/clients/service-clients'
import { ProjectReadsPort } from '@/clients/service-clients.clients.port'
import {
    findGeneration,
    parseIncidentId,
} from '@/modules/inbox/incident-read-model/incident-read-model'
import { ScreenReadService } from '@/shared/screen-read/services/screen-read.service'

import { IncidentNotFoundError } from '../../inbox/inbox.errors'
import { IncidentRepository } from '../../inbox/repositories/incident.repository'


type BffComment = ResourceComment & {
    readonly canEdit: boolean
    readonly canDelete: boolean
}

type AdminRole = 'owner' | 'maintainer'

/**
 * Comments at the edge (D05): forward, gate project-less incidents, enrich
 * the affordances a screen renders.
 *
 * ── WHAT THE BFF DECIDES HERE ───────────────────────────────────────────────
 * Only two things, both stated in the contract's header:
 *
 * 1. Project-less incident visibility. With `projectId` null the project
 *    tier cannot know whether the caller may see the incident, so BEFORE
 *    forwarding a list/create the BFF proves the incident exists in this
 *    tenant's ledger (`IncidentRepository` rows for its resource key, the
 *    same generation fold the inbox detail read uses). Inbox incidents are
 *    tenant-wide authenticated reads — there is no per-person ACL to apply —
 *    so existence is the gate, and a miss answers the inbox's own 404
 *    (`IncidentNotFoundError`), never a leak that the thread exists.
 *    Update/remove/history name only a comment id: the BFF cannot know the
 *    resource key before the row is loaded, so those forward to the project
 *    tier, which enforces author/read/admin there (documented limitation in
 *    the D05 report — the project tier's degraded path).
 *
 * 2. `canEdit`/`canDelete`. Edit is author-only (`author.id === caller`).
 *    Delete is author-or-project-admin, and the role IS honestly readable
 *    here: the project row (owner) plus its collaborator list, through the
 *    same reads the Projects members screen uses. When that read cannot
 *    answer, `canDelete` falls back to author-only rather than guessing —
 *    the control stays hidden instead of offered-then-refused.
 *
 * Everything else — mention validation, authorship, soft delete — is the
 * project tier's, forwarded with the caller's claim by the service client.
 */
class BffCommentsServiceImpl {
    list(input: ResourceCommentListInput, callerId: string) {
        return Effect.gen({ self: this }, function* () {
            yield* this.gateProjectlessIncident(input)
            const client = yield* this.client()
            const page = yield* client.list({ query: input })
            const admin = yield* this.callerIsProjectAdmin(
                input.projectId ?? null,
                callerId
            )
            return {
                items: page.items.map((comment) =>
                    this.enrich(comment, callerId, admin)
                ),
                total: page.total,
                page: page.page,
                pageSize: page.pageSize,
            }
        })
    }

    create(input: ResourceCommentCreateInput, callerId: string) {
        return Effect.gen({ self: this }, function* () {
            yield* this.gateProjectlessIncident(input)
            const client = yield* this.client()
            const created = yield* client.create(input)
            const admin = yield* this.callerIsProjectAdmin(
                created.projectId,
                callerId
            )
            return this.enrich(created, callerId, admin)
        })
    }

    update(
        commentId: string,
        input: ResourceCommentUpdateInput,
        callerId: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const client = yield* this.client()
            const updated = yield* client.update({
                params: { commentId },
                body: input,
            })
            const admin = yield* this.callerIsProjectAdmin(
                updated.projectId,
                callerId
            )
            return this.enrich(updated, callerId, admin)
        })
    }

    remove(commentId: string, _callerId: string) {
        return Effect.gen({ self: this }, function* () {
            const client = yield* this.client()
            // Unwatch/delete semantics: the project tier stamps `deleted_at`
            // and every read filters it out. Nothing to enrich here.
            return yield* client.remove({ params: { commentId } })
        })
    }

    history(commentId: string, _callerId: string) {
        return Effect.gen({ self: this }, function* () {
            const client = yield* this.client()
            return yield* client.history({ params: { commentId } })
        })
    }

    private client() {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceClients
            return clients.effectFor('project', commentsContract)
        })
    }

    /**
     * The project-less incident gate described in the class docs. A
     * project-scoped or non-incident target is not this gate's business.
     */
    private gateProjectlessIncident(input: {
        readonly projectId?: string | null
        readonly resourceKind: string
        readonly resourceId: string
    }) {
        return Effect.gen({ self: this }, function* () {
            if (
                (input.projectId ?? null) !== null ||
                input.resourceKind !== 'incident'
            ) {
                return
            }
            const parsed = parseIncidentId(input.resourceId)
            if (parsed === null) {
                return yield* Effect.fail(
                    new IncidentNotFoundError({
                        incidentId: input.resourceId,
                    })
                )
            }
            const incidents = yield* IncidentRepository
            const rows = yield* incidents.findRowsByResourceKey(
                parsed.resourceKey
            )
            if (findGeneration(rows, input.resourceId) === null) {
                return yield* Effect.fail(
                    new IncidentNotFoundError({
                        incidentId: input.resourceId,
                    })
                )
            }
        })
    }

    /** True when the caller owns the project or holds maintainer rank on it. */
    private callerIsProjectAdmin(
        projectId: string | null,
        callerId: string
    ): Effect.Effect<boolean, never, ProjectReadsPort | ScreenReadService> {
        if (projectId === null) return Effect.succeed(false)
        return Effect.gen({ self: this }, function* () {
            const role = yield* this.callerProjectRole(projectId, callerId)
            return role === 'owner' || role === 'maintainer'
        })
    }

    private callerProjectRole(
        projectId: string,
        callerId: string
    ): Effect.Effect<
        AdminRole | null,
        never,
        ProjectReadsPort | ScreenReadService
    > {
        return Effect.gen({ self: this }, function* () {
            const reads = yield* ScreenReadService
            const project = yield* reads
                .findProject(projectId)
                .pipe(Effect.catch(() => Effect.succeed(null)))
            if (project === null) return null
            if (project.ownerId === callerId) return 'owner'

            const projects = yield* ProjectReadsPort
            const collaborators = yield* projects.effect.project
                .getCollaborators({ params: { id: projectId } })
                .pipe(Effect.catch(() => Effect.succeed(null)))
            const role = collaborators?.collaborators.find(
                (collaborator) => collaborator.userId === callerId
            )?.role
            return role === 'owner' || role === 'maintainer' ? role : null
        })
    }

    private enrich(
        comment: ResourceComment,
        callerId: string,
        callerIsAdmin: boolean
    ): BffComment {
        const canEdit = comment.author?.id === callerId
        return {
            ...comment,
            canEdit,
            canDelete: canEdit || callerIsAdmin,
        }
    }
}

export type BffCommentsServiceShape = BffCommentsServiceImpl

export class BffCommentsService extends Context.Service<
    BffCommentsService,
    BffCommentsServiceShape
>()('bff/BffCommentsService') {
    static readonly live = BffCommentsServiceImpl
}
