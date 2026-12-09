import { Context, Effect } from 'effect'

import type {
    StatusCheckPublicView,
    StatusCheckRefreshResult,
    StatusCheckService,
    StatusCheckView,
} from '@deployer/fleet-contracts'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import type { ServiceClientRegistry } from '@/clients/service-registry'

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
    /**
     * When the published settings last changed.
     *
     * The anonymous answer's `generatedAt` is the newest of this, an open incident and
     * the last check sample, so an unchanged page keeps the same timestamp instead of
     * looking fresh on every read.
     */
    readonly settingsUpdatedAt: Date | null
    readonly services: readonly StatusPageComponentView[]
}

export type StatusPageProjectReads = {
    readonly read: (
        slug: string
    ) => Effect.Effect<
        StatusPageProjectView | null,
        StorageFailure,
        DatabasePort
    >
    /**
     * Is `slug` already claimed by a DIFFERENT published root?
     *
     * Publishing is still `groups.save`, which does not validate setting values; the
     * panel calls the BFF validation first, and this is the reservation query it
     * runs. A slug only matters while it is published, so an unpublished draft
     * elsewhere does not block the address.
     */
    readonly slugTaken: (
        slug: string,
        excludeRootId: string
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>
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

/**
 * The fleet client the checks read forwards to.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`, so a
 * procedure cannot `yield*` it. This port names the one member used, exactly like the
 * other modules' clients ports.
 */
export class StatusPageClientsPort extends Context.Service<
    StatusPageClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/StatusPageClientsPort') {}

/**
 * The synthetic checks, read through fleet.
 *
 * Public reads map the same rows to fewer fields; the operator surfaces forward the
 * fleet shape. Keeping the forwarder behind this port is what lets a spec assert the BFF
 * sends the published service ids and never a URL.
 */
export type StatusPageChecksReads = {
    /** The anonymous read: fleet's schema has already dropped hosts, errors and names. */
    readonly publicView: (
        serviceIds: readonly string[]
    ) => Effect.Effect<StatusCheckPublicView, unknown, StatusPageClientsPort>
    readonly list: (
        serviceIds: readonly string[]
    ) => Effect.Effect<StatusCheckView, unknown, StatusPageClientsPort>
    /**
     * Accept a manual sweep. Fleet answers with a token immediately and owns the probes
     * in its scheduler/refresh fiber; the BFF never waits for the full sweep.
     */
    readonly refresh: (
        serviceIds?: readonly string[]
    ) => Effect.Effect<StatusCheckRefreshResult, unknown, StatusPageClientsPort>
    readonly setEnabled: (
        serviceId: string,
        enabled: boolean
    ) => Effect.Effect<StatusCheckService, unknown, StatusPageClientsPort>
}

export class StatusPageChecksPort extends Context.Service<
    StatusPageChecksPort,
    StatusPageChecksReads
>()('bff/StatusPageChecksPort') {}
