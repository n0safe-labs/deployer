import { Context, Effect } from 'effect'

import type {
    Runbook,
    RunbookCreateBody,
    RunbookReplaceActionsBody,
    RunbookRun,
    RunbookRunDetail,
    RunbookUpdateBody,
} from '@deployer/bff-contracts/modules/runbooks/runbooks'
import { runbookContract as runtimeRunbookContract } from '@deployer/runtime-contracts/modules/automation'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../../platform-audit/services/platform-audit.metadata'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'

import { RunbooksClientsPort } from '../runbooks.clients.port'

/** The audit actor a request writes as; `platformAuditActor(user)` produces it. */
export type RunbookAuditActor = {
    readonly userId: string | null
    readonly label: string
}

/** The typed runtime client, resolved per call so a restarted client is picked up. */
function runtimeRunbooks() {
    return Effect.gen(function* () {
        const clients = yield* RunbooksClientsPort
        return clients.effectFor('runtime', runtimeRunbookContract)
    })
}

/** Audit summary: ids, names, run ids, status and dry-run only — never action config or output. */
const bounded = (value: string): string => value.slice(0, 240)

type AuditRequirements =
    PlatformAuditService | PlatformAuditRepository | DatabasePort

type MutationRequirements = RunbooksClientsPort | AuditRequirements

export type RunbookListQuery = {
    readonly projectId?: string
    readonly serviceId?: string
    readonly triggerKind?: Runbook['triggerKind']
    readonly limit: number
}

export type RunbooksServiceShape = {
    readonly list: (
        query: RunbookListQuery
    ) => Effect.Effect<
        { readonly data: Runbook[] },
        unknown,
        RunbooksClientsPort
    >
    readonly get: (
        id: string
    ) => Effect.Effect<Runbook, unknown, RunbooksClientsPort>
    readonly create: (
        actor: RunbookAuditActor,
        input: RunbookCreateBody
    ) => Effect.Effect<Runbook, unknown, MutationRequirements>
    readonly update: (
        actor: RunbookAuditActor,
        id: string,
        input: RunbookUpdateBody
    ) => Effect.Effect<Runbook, unknown, MutationRequirements>
    readonly remove: (
        actor: RunbookAuditActor,
        id: string
    ) => Effect.Effect<
        { readonly deleted: true },
        unknown,
        MutationRequirements
    >
    readonly listActions: (
        id: string
    ) => Effect.Effect<
        { readonly data: Runbook['actions'] },
        unknown,
        RunbooksClientsPort
    >
    readonly replaceActions: (
        actor: RunbookAuditActor,
        id: string,
        input: RunbookReplaceActionsBody
    ) => Effect.Effect<
        { readonly data: Runbook['actions'] },
        unknown,
        MutationRequirements
    >
    readonly trigger: (
        actor: RunbookAuditActor,
        id: string,
        input: { readonly dryRun?: boolean }
    ) => Effect.Effect<RunbookRun, unknown, MutationRequirements>
    readonly approve: (
        actor: RunbookAuditActor,
        id: string,
        runId: string,
        input: { readonly comment?: string }
    ) => Effect.Effect<RunbookRun, unknown, MutationRequirements>
    readonly reject: (
        actor: RunbookAuditActor,
        id: string,
        runId: string,
        input: { readonly comment?: string }
    ) => Effect.Effect<RunbookRun, unknown, MutationRequirements>
    readonly listRuns: (
        id: string,
        limit: number
    ) => Effect.Effect<
        { readonly data: RunbookRun[] },
        unknown,
        RunbooksClientsPort
    >
    readonly getRun: (
        id: string,
        runId: string
    ) => Effect.Effect<RunbookRunDetail, unknown, RunbooksClientsPort>
    readonly cancel: (
        actor: RunbookAuditActor,
        id: string,
        runId: string
    ) => Effect.Effect<RunbookRun, unknown, MutationRequirements>
}

/**
 * Runbooks, forwarded to the runtime.
 *
 * The runtime owns every rule: approval gating, expiry, dry-run, retries, executor
 * outcomes (including unsupported actions), optimistic locking and project/service
 * access. The BFF adds the platform audit rows for edits, triggers and decisions,
 * with safe summaries that never carry action configs, commands or outputs.
 *
 * `systemTrigger` is not forwarded: it is the signed system-actor door for peers.
 */
export class RunbooksService extends Context.Service<
    RunbooksService,
    RunbooksServiceShape
>()('bff/RunbooksService') {
    static readonly live = class RunbooksServiceImpl {
        list(
            query: RunbookListQuery
        ): ReturnType<RunbooksServiceShape['list']> {
            return Effect.gen(function* () {
                const runbooks = yield* runtimeRunbooks()
                const result = yield* runbooks.list({
                    query: {
                        ...(query.projectId === undefined
                            ? {}
                            : { projectId: query.projectId }),
                        ...(query.serviceId === undefined
                            ? {}
                            : { serviceId: query.serviceId }),
                        ...(query.triggerKind === undefined
                            ? {}
                            : { triggerKind: query.triggerKind }),
                        limit: query.limit,
                    },
                })
                return { data: result.data as Runbook[] }
            })
        }

        get(id: string): ReturnType<RunbooksServiceShape['get']> {
            return Effect.gen(function* () {
                const runbooks = yield* runtimeRunbooks()
                return (yield* runbooks.get({ params: { id } })) as Runbook
            })
        }

        create(
            actor: RunbookAuditActor,
            input: RunbookCreateBody
        ): ReturnType<RunbooksServiceShape['create']> {
            return Effect.gen(function* () {
                const runbooks = yield* runtimeRunbooks()
                const audit = yield* PlatformAuditService
                const row = (yield* runbooks.create({
                    body: input,
                })) as Runbook
                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'runbook.created',
                    resourceType: 'runbook',
                    resourceId: row.id,
                    projectId: row.projectId,
                    serviceId: row.serviceId,
                    summary: bounded(`Created runbook '${row.name}'`),
                    metadata: requestAuditMetadata('POST', '/runbooks', 200),
                })
                return row
            })
        }

        update(
            actor: RunbookAuditActor,
            id: string,
            input: RunbookUpdateBody
        ): ReturnType<RunbooksServiceShape['update']> {
            return Effect.gen(function* () {
                const runbooks = yield* runtimeRunbooks()
                const audit = yield* PlatformAuditService
                const row = (yield* runbooks.update({
                    params: { id },
                    body: input,
                })) as Runbook
                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'runbook.updated',
                    resourceType: 'runbook',
                    resourceId: row.id,
                    projectId: row.projectId,
                    serviceId: row.serviceId,
                    summary: bounded(`Updated runbook '${row.name}'`),
                    metadata: requestAuditMetadata(
                        'PATCH',
                        `/runbooks/${id}`,
                        200
                    ),
                })
                return row
            })
        }

        remove(
            actor: RunbookAuditActor,
            id: string
        ): ReturnType<RunbooksServiceShape['remove']> {
            return Effect.gen(function* () {
                const runbooks = yield* runtimeRunbooks()
                const audit = yield* PlatformAuditService
                const book = yield* runbooks.get({ params: { id } }).pipe(
                    Effect.map((row) => row as Runbook),
                    Effect.catch(() => Effect.succeed(null))
                )
                const result = yield* runbooks.delete({ params: { id } })
                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'runbook.deleted',
                    resourceType: 'runbook',
                    resourceId: id,
                    projectId: book?.projectId ?? null,
                    serviceId: book?.serviceId ?? null,
                    summary: bounded(`Deleted runbook '${book?.name ?? id}'`),
                    metadata: requestAuditMetadata(
                        'DELETE',
                        `/runbooks/${id}`,
                        200
                    ),
                })
                return result
            })
        }

        listActions(
            id: string
        ): ReturnType<RunbooksServiceShape['listActions']> {
            return Effect.gen(function* () {
                const runbooks = yield* runtimeRunbooks()
                const result = yield* runbooks.listActions({
                    params: { id },
                })
                return { data: result.data as Runbook['actions'] }
            })
        }

        replaceActions(
            actor: RunbookAuditActor,
            id: string,
            input: RunbookReplaceActionsBody
        ): ReturnType<RunbooksServiceShape['replaceActions']> {
            return Effect.gen(function* () {
                const runbooks = yield* runtimeRunbooks()
                const audit = yield* PlatformAuditService
                const book = yield* runbooks.get({ params: { id } }).pipe(
                    Effect.map((row) => row as Runbook),
                    Effect.catch(() => Effect.succeed(null))
                )
                const result = yield* runbooks.replaceActions({
                    params: { id },
                    body: input,
                })
                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'runbook.actions-replaced',
                    resourceType: 'runbook',
                    resourceId: id,
                    projectId: book?.projectId ?? null,
                    serviceId: book?.serviceId ?? null,
                    summary: bounded(
                        `Replaced actions for runbook '${book?.name ?? id}'`
                    ),
                    metadata: requestAuditMetadata(
                        'PUT',
                        `/runbooks/${id}/actions`,
                        200
                    ),
                })
                return { data: result.data as Runbook['actions'] }
            })
        }

        trigger(
            actor: RunbookAuditActor,
            id: string,
            input: { readonly dryRun?: boolean }
        ): ReturnType<RunbooksServiceShape['trigger']> {
            return Effect.gen(function* () {
                const runbooks = yield* runtimeRunbooks()
                const audit = yield* PlatformAuditService
                const book = yield* runbooks.get({ params: { id } }).pipe(
                    Effect.map((row) => row as Runbook),
                    Effect.catch(() => Effect.succeed(null))
                )
                const run = (yield* runbooks.trigger({
                    params: { id },
                    body: input,
                })) as RunbookRun
                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'runbook.triggered',
                    resourceType: 'runbook',
                    resourceId: id,
                    projectId: book?.projectId ?? null,
                    serviceId: book?.serviceId ?? null,
                    summary: bounded(
                        `Triggered runbook '${book?.name ?? id}' run ${run.id} (${run.status}, dryRun=${String(run.dryRun)})`
                    ),
                    metadata: requestAuditMetadata(
                        'POST',
                        `/runbooks/${id}/run`,
                        200
                    ),
                })
                return run
            })
        }

        approve(
            actor: RunbookAuditActor,
            id: string,
            runId: string,
            input: { readonly comment?: string }
        ): ReturnType<RunbooksServiceShape['approve']> {
            return Effect.gen(function* () {
                const runbooks = yield* runtimeRunbooks()
                const audit = yield* PlatformAuditService
                const book = yield* runbooks.get({ params: { id } }).pipe(
                    Effect.map((row) => row as Runbook),
                    Effect.catch(() => Effect.succeed(null))
                )
                const run = (yield* runbooks.approve({
                    params: { id, runId },
                    body: input,
                })) as RunbookRun
                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'runbook.approved',
                    resourceType: 'runbook',
                    resourceId: id,
                    projectId: book?.projectId ?? null,
                    serviceId: book?.serviceId ?? null,
                    summary: bounded(
                        `Approved run ${runId} of runbook '${book?.name ?? id}' (${run.status})`
                    ),
                    metadata: requestAuditMetadata(
                        'POST',
                        `/runbooks/${id}/runs/${runId}/approve`,
                        200
                    ),
                })
                return run
            })
        }

        reject(
            actor: RunbookAuditActor,
            id: string,
            runId: string,
            input: { readonly comment?: string }
        ): ReturnType<RunbooksServiceShape['reject']> {
            return Effect.gen(function* () {
                const runbooks = yield* runtimeRunbooks()
                const audit = yield* PlatformAuditService
                const book = yield* runbooks.get({ params: { id } }).pipe(
                    Effect.map((row) => row as Runbook),
                    Effect.catch(() => Effect.succeed(null))
                )
                const run = (yield* runbooks.reject({
                    params: { id, runId },
                    body: input,
                })) as RunbookRun
                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'runbook.rejected',
                    resourceType: 'runbook',
                    resourceId: id,
                    projectId: book?.projectId ?? null,
                    serviceId: book?.serviceId ?? null,
                    summary: bounded(
                        `Rejected run ${runId} of runbook '${book?.name ?? id}' (${run.status})`
                    ),
                    metadata: requestAuditMetadata(
                        'POST',
                        `/runbooks/${id}/runs/${runId}/reject`,
                        200
                    ),
                })
                return run
            })
        }

        listRuns(
            id: string,
            limit: number
        ): ReturnType<RunbooksServiceShape['listRuns']> {
            return Effect.gen(function* () {
                const runbooks = yield* runtimeRunbooks()
                const result = yield* runbooks.listRuns({
                    params: { id },
                    query: { limit },
                })
                return { data: result.data as RunbookRun[] }
            })
        }

        getRun(
            id: string,
            runId: string
        ): ReturnType<RunbooksServiceShape['getRun']> {
            return Effect.gen(function* () {
                const runbooks = yield* runtimeRunbooks()
                return (yield* runbooks.getRun({
                    params: { id, runId },
                })) as RunbookRunDetail
            })
        }

        cancel(
            actor: RunbookAuditActor,
            id: string,
            runId: string
        ): ReturnType<RunbooksServiceShape['cancel']> {
            return Effect.gen(function* () {
                const runbooks = yield* runtimeRunbooks()
                const audit = yield* PlatformAuditService
                const book = yield* runbooks.get({ params: { id } }).pipe(
                    Effect.map((row) => row as Runbook),
                    Effect.catch(() => Effect.succeed(null))
                )
                const run = (yield* runbooks.cancel({
                    params: { id, runId },
                    body: {},
                })) as RunbookRun
                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'runbook.cancelled',
                    resourceType: 'runbook',
                    resourceId: id,
                    projectId: book?.projectId ?? null,
                    serviceId: book?.serviceId ?? null,
                    summary: bounded(
                        `Cancelled run ${runId} of runbook '${book?.name ?? id}' (${run.status})`
                    ),
                    metadata: requestAuditMetadata(
                        'POST',
                        `/runbooks/${id}/runs/${runId}/cancel`,
                        200
                    ),
                })
                return run
            })
        }
    }
}
