import { Context, Effect } from 'effect'

import type {
    InboxPostmortem,
    InboxPostmortemAction,
    InboxPostmortemActionCreateInput,
    InboxPostmortemActionUpdateInput,
    InboxPostmortemCreateInput,
    InboxPostmortemUpdateInput,
} from '@deployer/bff-contracts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { ServiceClients } from '@deployer/shared/server'

import {
    IncidentPostmortemActionNotFoundError,
    IncidentPostmortemExistsError,
    IncidentPostmortemInvalidError,
    IncidentPostmortemNotFoundError,
    IncidentPostmortemStateError,
    IncidentPostmortemStaleError,
} from '../../inbox.errors'
import {
    areActionsEditable,
    checkApproval,
    checkDraftTransition,
    checkPublish,
    completedAtFor,
    isPostmortemEditable,
    missingApprovalFields,
    toPostmortem,
    toPostmortemAction,
    validateActionFields,
    validatePostmortemFields,
    type PostmortemActionRecord,
    type PostmortemFields,
    type PostmortemRecord,
} from '../../incident-postmortem/incident-postmortem.model'
import { IncidentPostmortemRepository } from '../../repositories/incident-postmortem.repository'

import { IncidentService } from '../incident/incident.service'

import type { IncidentRepository } from '../../repositories/incident.repository'

/**
 * The postmortem editor.
 *
 * ── WHY THE INCIDENT IS VALIDATED HERE ──────────────────────────────────────
 * A document is about an incident that exists. `IncidentService.head` reads the
 * generation out of the ledger without composing the whole detail, so an unknown id
 * is refused before a row is written and the stored resource key is the ledger's,
 * not a client's claim.
 *
 * ── WHY THE TRANSITIONS ARE NOT A STATUS FIELD ON UPDATE ────────────────────
 * Approval has a precondition (a summary and a root cause) and a recorded approver;
 * publishing is the last write. Exposing them as ordinary status values would let any
 * PATCH body skip the gate. They are separate procedures, and the model owns the
 * allowed moves.
 *
 * ── WHY EVERY WRITE NAMES A VERSION ─────────────────────────────────────────
 * A postmortem is edited by people over minutes, often in two tabs. The update
 * carries the `rowVersion` it read and the repository refuses a stale one, so the
 * second save is a visible conflict instead of a silent overwrite.
 */

type IncidentHead = {
    readonly incidentId: string
    readonly resourceKey: string
    readonly title: string
}

/** Every collaborator a method may yield, named once. */
type IncidentServiceReads =
    | IncidentService
    | IncidentPostmortemRepository
    | IncidentRepository
    | ServiceClients
    | PlatformSecret

export type IncidentPostmortemServiceShape = {
    readonly get: (
        incidentId: string
    ) => Effect.Effect<InboxPostmortem | null, unknown, IncidentServiceReads>
    readonly create: (
        userId: string,
        incidentId: string,
        input: InboxPostmortemCreateInput
    ) => Effect.Effect<InboxPostmortem, unknown, IncidentServiceReads>
    readonly update: (
        userId: string,
        incidentId: string,
        input: InboxPostmortemUpdateInput
    ) => Effect.Effect<InboxPostmortem, unknown, IncidentServiceReads>
    readonly approve: (
        userId: string,
        incidentId: string
    ) => Effect.Effect<InboxPostmortem, unknown, IncidentServiceReads>
    readonly publish: (
        userId: string,
        incidentId: string
    ) => Effect.Effect<InboxPostmortem, unknown, IncidentServiceReads>
    readonly createAction: (
        userId: string,
        incidentId: string,
        input: InboxPostmortemActionCreateInput
    ) => Effect.Effect<InboxPostmortemAction, unknown, IncidentServiceReads>
    readonly updateAction: (
        userId: string,
        incidentId: string,
        actionId: string,
        input: InboxPostmortemActionUpdateInput
    ) => Effect.Effect<InboxPostmortemAction, unknown, IncidentServiceReads>
    readonly deleteAction: (
        userId: string,
        incidentId: string,
        actionId: string
    ) => Effect.Effect<{ deleted: boolean }, unknown, IncidentServiceReads>
}

/** Only the keys the caller actually sent; an omitted field is left alone. */
function documentFields(input: InboxPostmortemUpdateInput): PostmortemFields {
    return {
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.summary === undefined ? {} : { summary: input.summary }),
        ...(input.rootCause === undefined
            ? {}
            : { rootCause: input.rootCause }),
        ...(input.impact === undefined ? {} : { impact: input.impact }),
        ...(input.detection === undefined
            ? {}
            : { detection: input.detection }),
        ...(input.contributingFactors === undefined
            ? {}
            : { contributingFactors: input.contributingFactors }),
        ...(input.lessons === undefined ? {} : { lessons: input.lessons }),
        ...(input.timeline === undefined ? {} : { timeline: input.timeline }),
    }
}

const invalid = (reason: string) =>
    new IncidentPostmortemInvalidError({ reason })

const state = (status: string, reason: string) =>
    new IncidentPostmortemStateError({ status, reason })

class IncidentPostmortemServiceImpl implements IncidentPostmortemServiceShape {
    private incidentHead(
        incidentId: string
    ): Effect.Effect<
        IncidentHead,
        unknown,
        | IncidentService
        | IncidentRepository
        | ServiceClients
        | PlatformSecret
    > {
        return Effect.gen(function* () {
            const incidents = yield* IncidentService
            return yield* incidents.head(incidentId)
        })
    }

    /** The incident and its document, or a 404 that says which half is missing. */
    private document(incidentId: string): Effect.Effect<
        {
            head: IncidentHead
            record: PostmortemRecord
            actions: PostmortemActionRecord[]
        },
        unknown,
        IncidentServiceReads
    > {
        return Effect.gen({ self: this }, function* () {
            const head = yield* this.incidentHead(incidentId)
            const repository = yield* IncidentPostmortemRepository
            const record = yield* repository.findByIncidentId(incidentId)
            if (record === null) {
                return yield* new IncidentPostmortemNotFoundError({
                    incidentId,
                })
            }
            const actions = yield* repository.listActions(record.id)
            return { head, record, actions }
        })
    }

    private view(
        record: PostmortemRecord,
        actions: readonly PostmortemActionRecord[],
        head: IncidentHead
    ): InboxPostmortem {
        return toPostmortem(record, actions, head.title)
    }

    get(incidentId: string): ReturnType<IncidentPostmortemServiceShape['get']> {
        return Effect.gen({ self: this }, function* () {
            const head = yield* this.incidentHead(incidentId)
            const repository = yield* IncidentPostmortemRepository
            const record = yield* repository.findByIncidentId(incidentId)
            if (record === null) return null
            const actions = yield* repository.listActions(record.id)
            return this.view(record, actions, head)
        })
    }

    create(
        userId: string,
        incidentId: string,
        input: InboxPostmortemCreateInput
    ): ReturnType<IncidentPostmortemServiceShape['create']> {
        return Effect.gen({ self: this }, function* () {
            const head = yield* this.incidentHead(incidentId)
            const repository = yield* IncidentPostmortemRepository
            const existing = yield* repository.findByIncidentId(incidentId)
            if (existing !== null) {
                return yield* new IncidentPostmortemExistsError({ incidentId })
            }
            const fields = documentFields(input)
            const problems = validatePostmortemFields(fields)
            if (problems.length > 0) return yield* invalid(problems.join('; '))
            const record = yield* repository.insert({
                incidentId,
                resourceKey: head.resourceKey,
                // The incident's own title is the honest default: the document is
                // about it, and an empty title button is a worse screen.
                title: input.title ?? head.title,
                summary: input.summary,
                rootCause: input.rootCause,
                impact: input.impact,
                detection: input.detection,
                contributingFactors: input.contributingFactors,
                lessons: input.lessons,
                timeline: input.timeline,
                createdBy: userId,
            })
            return this.view(record, [], head)
        })
    }

    update(
        userId: string,
        incidentId: string,
        input: InboxPostmortemUpdateInput
    ): ReturnType<IncidentPostmortemServiceShape['update']> {
        return Effect.gen({ self: this }, function* () {
            const { head, record, actions } = yield* this.document(incidentId)
            if (!isPostmortemEditable(record.status)) {
                return yield* state(
                    record.status,
                    `This postmortem is ${record.status}; it can no longer be edited.`
                )
            }
            if (input.status !== undefined) {
                const guard = checkDraftTransition(record.status, input.status)
                if (!guard.ok) return yield* state(record.status, guard.reason)
            }
            const fields = documentFields(input)
            const problems = validatePostmortemFields(fields)
            if (problems.length > 0) return yield* invalid(problems.join('; '))

            const repository = yield* IncidentPostmortemRepository
            const updated = yield* repository.update(
                record.id,
                {
                    ...fields,
                    ...(input.status === undefined
                        ? {}
                        : { status: input.status }),
                    updatedBy: userId,
                },
                input.expectedRowVersion ?? record.rowVersion
            )
            if (updated === null) {
                return yield* new IncidentPostmortemStaleError({
                    expectedRowVersion:
                        input.expectedRowVersion ?? record.rowVersion,
                })
            }
            return this.view(updated, actions, head)
        })
    }

    approve(
        userId: string,
        incidentId: string
    ): ReturnType<IncidentPostmortemServiceShape['approve']> {
        return Effect.gen({ self: this }, function* () {
            const { head, record, actions } = yield* this.document(incidentId)
            const guard = checkApproval(record.status)
            if (!guard.ok) return yield* state(record.status, guard.reason)
            const missing = missingApprovalFields(record)
            if (missing.length > 0) {
                return yield* invalid(
                    `Write the ${missing.join(' and ')} before approving this postmortem.`
                )
            }
            const repository = yield* IncidentPostmortemRepository
            const updated = yield* repository.update(
                record.id,
                {
                    status: 'approved',
                    approvedBy: userId,
                    approvedAt: new Date(),
                    updatedBy: userId,
                },
                record.rowVersion
            )
            if (updated === null) {
                return yield* new IncidentPostmortemStaleError({
                    expectedRowVersion: record.rowVersion,
                })
            }
            return this.view(updated, actions, head)
        })
    }

    publish(
        userId: string,
        incidentId: string
    ): ReturnType<IncidentPostmortemServiceShape['publish']> {
        return Effect.gen({ self: this }, function* () {
            const { head, record, actions } = yield* this.document(incidentId)
            const guard = checkPublish(record.status)
            if (!guard.ok) return yield* state(record.status, guard.reason)
            const repository = yield* IncidentPostmortemRepository
            const updated = yield* repository.update(
                record.id,
                {
                    status: 'published',
                    publishedAt: new Date(),
                    updatedBy: userId,
                },
                record.rowVersion
            )
            if (updated === null) {
                return yield* new IncidentPostmortemStaleError({
                    expectedRowVersion: record.rowVersion,
                })
            }
            return this.view(updated, actions, head)
        })
    }

    createAction(
        userId: string,
        incidentId: string,
        input: InboxPostmortemActionCreateInput
    ): ReturnType<IncidentPostmortemServiceShape['createAction']> {
        return Effect.gen({ self: this }, function* () {
            const { record } = yield* this.document(incidentId)
            if (!areActionsEditable(record.status)) {
                return yield* state(
                    record.status,
                    'This postmortem is published; its action items are read-only.'
                )
            }
            const problems = validateActionFields({
                title: input.title,
                description: input.description,
                ownerLabel: input.ownerLabel,
            })
            if (problems.length > 0) return yield* invalid(problems.join('; '))

            const repository = yield* IncidentPostmortemRepository
            const inserted = yield* repository.insertAction({
                postmortemId: record.id,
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
                    : {
                          dueAt:
                              input.dueAt === null
                                  ? null
                                  : new Date(input.dueAt),
                      }),
                createdBy: userId,
            })
            return toPostmortemAction(inserted)
        })
    }

    updateAction(
        userId: string,
        incidentId: string,
        actionId: string,
        input: InboxPostmortemActionUpdateInput
    ): ReturnType<IncidentPostmortemServiceShape['updateAction']> {
        return Effect.gen({ self: this }, function* () {
            const { record, actions } = yield* this.document(incidentId)
            if (!areActionsEditable(record.status)) {
                return yield* state(
                    record.status,
                    'This postmortem is published; its action items are read-only.'
                )
            }
            const action = actions.find(
                (candidate) => candidate.id === actionId
            )
            if (action === undefined) {
                return yield* new IncidentPostmortemActionNotFoundError({
                    actionId,
                })
            }
            const problems = validateActionFields({
                title: input.title,
                description: input.description,
                ownerLabel: input.ownerLabel,
            })
            if (problems.length > 0) return yield* invalid(problems.join('; '))

            const now = new Date().toISOString()
            const nextStatus = input.status ?? action.status
            const completedAtValue =
                input.status === undefined
                    ? undefined
                    : completedAtFor({
                          status: nextStatus,
                          previous: action.completedAt,
                          now,
                      })
            const completion =
                completedAtValue === undefined
                    ? {}
                    : {
                          completedAt:
                              completedAtValue === null
                                  ? null
                                  : new Date(completedAtValue),
                      }

            const repository = yield* IncidentPostmortemRepository
            const updated = yield* repository.updateAction(
                record.id,
                actionId,
                {
                    ...(input.title === undefined
                        ? {}
                        : { title: input.title }),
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
                    ...(input.position === undefined
                        ? {}
                        : { position: input.position }),
                    ...(input.status === undefined
                        ? {}
                        : { status: input.status }),
                    ...(input.dueAt === undefined
                        ? {}
                        : {
                              dueAt:
                                  input.dueAt === null
                                      ? null
                                      : new Date(input.dueAt),
                          }),
                    ...completion,
                }
            )
            if (updated === null) {
                return yield* new IncidentPostmortemActionNotFoundError({
                    actionId,
                })
            }
            return toPostmortemAction(updated)
        })
    }

    deleteAction(
        userId: string,
        incidentId: string,
        actionId: string
    ): ReturnType<IncidentPostmortemServiceShape['deleteAction']> {
        return Effect.gen({ self: this }, function* () {
            const { record, actions } = yield* this.document(incidentId)
            if (!areActionsEditable(record.status)) {
                return yield* state(
                    record.status,
                    'This postmortem is published; its action items are read-only.'
                )
            }
            if (!actions.some((candidate) => candidate.id === actionId)) {
                return yield* new IncidentPostmortemActionNotFoundError({
                    actionId,
                })
            }
            const repository = yield* IncidentPostmortemRepository
            const deleted = yield* repository.deleteAction(record.id, actionId)
            if (!deleted) {
                return yield* new IncidentPostmortemActionNotFoundError({
                    actionId,
                })
            }
            return { deleted: true }
        })
    }
}

export class IncidentPostmortemService extends Context.Service<
    IncidentPostmortemService,
    IncidentPostmortemServiceShape
>()('bff/IncidentPostmortemService') {
    static readonly live = IncidentPostmortemServiceImpl
}
