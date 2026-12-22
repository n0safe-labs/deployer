import { Context, Effect } from 'effect'

import type { ServiceDraftListOutput } from '@deployer/bff-contracts'

import { BffClient } from '../../../client/bff-client'
import { CliError } from '../../../runtime/output-errors/errors'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

export type ServiceDraftListOptions = {
    readonly projectId?: string
    readonly groupId?: string
    readonly limit: number
    readonly offset: number
}

export type ServiceDraftUpdateOptions = {
    readonly draftId: string
    readonly expectedRevision: number
    readonly name?: string
    readonly description?: string
    readonly port?: number
}

export type ServiceDraftPublishOptions = {
    readonly draftId: string
    readonly expectedRevision: number
}

export type ServiceDraftDiscardOptions = {
    readonly draftId: string
    readonly expectedRevision: number
    readonly yes: boolean
}

export interface ServiceDraftRecord {
    readonly id: string
    readonly name: string
    readonly state?: 'active' | 'draft'
    readonly revision?: number
    readonly setup?: { unmet: string[]; intent?: unknown } | null
}

function record(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

/**
 * Turn the BFF's typed `DRAFT_CONFLICT` into a CLI error whose hint names the
 * refresh/revision step, so a two-tab stale write never looks like a crash.
 */
export function mapDraftError(error: unknown): CommandError {
    const top = record(error)
    const data = record(top?.data)
    if (top?.code === 'DRAFT_CONFLICT' || data?.code === 'draft_conflict') {
        const revision =
            typeof data?.currentRevision === 'number'
                ? String(data.currentRevision)
                : 'unknown'
        return new CliError({
            code: 'DRAFT_CONFLICT',
            exitCode: 1,
            reason:
                typeof top?.message === 'string'
                    ? top.message
                    : 'The draft changed on the server.',
            hint: `Run \`deployer service-drafts list\`, take the latest revision (${revision}), and retry with --revision.`,
        })
    }
    if (top?.code === 'DRAFT_NOT_READY' || data?.code === 'draft_not_ready') {
        const unmet = Array.isArray(data?.unmet)
            ? data.unmet.filter(
                  (item): item is string => typeof item === 'string'
              )
            : []
        return new CliError({
            code: 'DRAFT_NOT_READY',
            exitCode: 1,
            reason:
                unmet.length > 0
                    ? `Draft still has unmet requirements: ${unmet.join(', ')}`
                    : 'Draft setup is not finished.',
            hint: 'Fix the blockers in the dashboard setup, then publish again.',
        })
    }
    return error
}

function catchDraft<A, E, R>(effect: Effect.Effect<A, E, R>) {
    return effect.pipe(
        Effect.catch((error: E) => Effect.fail(mapDraftError(error)))
    )
}

export type ServiceDraftsCommandServiceShape = {
    readonly list: (
        options: ServiceDraftListOptions
    ) => Effect.Effect<
        CommandResult<ServiceDraftListOutput>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly update: (
        options: ServiceDraftUpdateOptions
    ) => Effect.Effect<
        CommandResult<ServiceDraftRecord>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly publish: (
        options: ServiceDraftPublishOptions
    ) => Effect.Effect<
        CommandResult<ServiceDraftRecord>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly discard: (
        options: ServiceDraftDiscardOptions
    ) => Effect.Effect<
        CommandResult<{ readonly success: boolean }>,
        CommandError,
        BffClient | CredentialStore
    >
}

export function renderServiceDrafts(page: ServiceDraftListOutput): string {
    if (page.items.length === 0) return 'No draft services.'
    const lines = page.items.map((draft) => {
        const unmet =
            draft.setup?.unmet.length === 0
                ? 'ready'
                : `blocked: ${(draft.setup?.unmet ?? []).join(', ')}`
        return `${draft.id}  ${draft.name}  rev ${String(draft.revision)}  ${unmet}`
    })
    lines.push(`Total: ${String(page.total)}`)
    return lines.join('\n')
}

class ServiceDraftsCommandServiceImpl implements ServiceDraftsCommandServiceShape {
    list(
        options: ServiceDraftListOptions
    ): ReturnType<ServiceDraftsCommandServiceShape['list']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const page = yield* catchDraft(
                client.services.drafts.list({
                    query: {
                        limit: options.limit,
                        offset: options.offset,
                        ...(options.projectId === undefined
                            ? {}
                            : { projectId: options.projectId }),
                        ...(options.groupId === undefined
                            ? {}
                            : { groupId: options.groupId }),
                    },
                })
            )
            return { data: page, human: renderServiceDrafts(page) }
        }).pipe(Effect.withSpan('cli.service-drafts.list'))
    }

    update(
        options: ServiceDraftUpdateOptions
    ): ReturnType<ServiceDraftsCommandServiceShape['update']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const updated = yield* catchDraft(
                client.services.drafts.update({
                    params: { draftId: options.draftId },
                    body: {
                        expectedRevision: options.expectedRevision,
                        ...(options.name === undefined
                            ? {}
                            : { name: options.name }),
                        ...(options.description === undefined
                            ? {}
                            : { description: options.description }),
                        ...(options.port === undefined
                            ? {}
                            : { port: options.port }),
                    },
                })
            )
            return {
                data: updated,
                human: `Updated draft ${updated.name} (revision ${String(updated.revision)}).`,
            }
        }).pipe(Effect.withSpan('cli.service-drafts.update'))
    }

    publish(
        options: ServiceDraftPublishOptions
    ): ReturnType<ServiceDraftsCommandServiceShape['publish']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const published = yield* catchDraft(
                client.services.drafts.publish({
                    params: { draftId: options.draftId },
                    body: { expectedRevision: options.expectedRevision },
                })
            )
            return {
                data: published,
                human: `Published draft ${published.name} (${published.id}).`,
            }
        }).pipe(Effect.withSpan('cli.service-drafts.publish'))
    }

    discard(
        options: ServiceDraftDiscardOptions
    ): ReturnType<ServiceDraftsCommandServiceShape['discard']> {
        return Effect.gen(function* () {
            if (!options.yes) {
                return yield* Effect.fail(
                    new CliError({
                        code: 'CONFIRMATION_REQUIRED',
                        exitCode: 1,
                        reason: 'Discarding a draft deletes it and its owned config.',
                        hint: 'Re-run with --yes to confirm the discard.',
                    })
                )
            }
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* catchDraft(
                client.services.drafts.discard({
                    params: { draftId: options.draftId },
                    query: { expectedRevision: options.expectedRevision },
                })
            )
            return {
                data: result,
                human: `Discarded draft ${options.draftId}.`,
            }
        }).pipe(Effect.withSpan('cli.service-drafts.discard'))
    }
}

export class ServiceDraftsCommandService extends Context.Service<
    ServiceDraftsCommandService,
    ServiceDraftsCommandServiceShape
>()('cli/commands/ServiceDraftsCommandService') {
    static readonly live = ServiceDraftsCommandServiceImpl
}
