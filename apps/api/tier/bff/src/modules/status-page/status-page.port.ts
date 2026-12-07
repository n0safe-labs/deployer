import { Context, Effect } from 'effect'

import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

/** The root group's published configuration, as stored. */
export type StatusPageSettingsView = {
    readonly slug: string
    readonly title: string
    readonly message: string
}

/** One stored service of the published tree; the id stays internal to the BFF. */
export type StatusPageComponentView = {
    readonly id: string
    readonly name: string
    readonly active: boolean
}

export type StatusPageProjectView = {
    readonly settings: StatusPageSettingsView
    readonly services: readonly StatusPageComponentView[]
}

export type StatusPageProjectReads = {
    readonly read: (
        slug: string
    ) => Effect.Effect<StatusPageProjectView | null, unknown, DatabasePort>
}

/**
 * The published tree, read at request time.
 *
 * ── WHY THIS IS A PORT OVER THE PROJECT TABLES ─────────────────────────────
 * `group.tree` is the project service's authenticated read: it requires a user and
 * filters by that user's id. A published status page has no user, so the BFF cannot
 * fan that call out anonymously. The rows the screen needs are the same ones the tree
 * exposes to its owner, so this read-only port names exactly those columns and nothing
 * else. It is deliberately narrow: no group ids, no settings other than `statusPage.*`,
 * no hosts, no variables.
 */
export class StatusPageProjectPort extends Context.Service<
    StatusPageProjectPort,
    StatusPageProjectReads
>()('bff/StatusPageProjectPort') {}
