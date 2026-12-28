import { Context, Effect } from 'effect'

import type {
    StatusCheckPublicView,
    StatusCheckRefreshResult,
    StatusCheckService,
    StatusCheckView,
} from '@deployer/fleet-contracts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type {
    ServiceClientRegistry,
    ServiceClients,
} from '@deployer/shared/server'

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
    /** The published root group; absent in older fakes/rows. */
    readonly rootGroupId?: string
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
        ServiceClients | PlatformSecret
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
    ) => Effect.Effect<boolean, StorageFailure, ServiceClients | PlatformSecret>
}

/**
 * The published tree, read at request time.
 *
 * ── WHY THIS IS A PORT OVER PROJECT'S INTERNAL READS ─────────────────────────
 * `group.tree` is the project service's authenticated read: it requires a user and
 * filters by that user's id. A published status page has no user, so the BFF calls
 * project's system-actor internal reads instead. The view names only the fields the
 * screen needs: no hosts, no variables.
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
    Pick<ServiceClientRegistry, 'bindEffect'>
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

// ── Canonical rows (C09): status_pages and friends ───────────────────────────
//
// The records below are the BFF's own view of Worker A's tables. The repository
// maps rows onto them; services never see a Drizzle row, so a column rename in
// the schema package is a one-file fix in the repository.

export type StatusPageRecord = {
    readonly id: string
    readonly organizationId: string
    readonly rootGroupId: string
    readonly slug: string
    readonly title: string
    readonly message: string
    readonly description: string
    readonly isEnabled: boolean
    readonly updatedAt: Date
}

export type StatusPageComponentRecord = {
    readonly id: string
    readonly statusPageId: string
    readonly serviceId: string
    /** Null renders the service's own name (schema precedent). */
    readonly displayName: string | null
    readonly sortOrder: number
    readonly isShown: boolean
}

export type StatusPageIncidentStatus =
    'investigating' | 'identified' | 'monitoring' | 'resolved'

export type StatusPageIncidentRecord = {
    readonly id: string
    readonly statusPageId: string
    readonly incidentKey: string
    readonly title: string
    readonly status: StatusPageIncidentStatus
    readonly severity: 'blocking' | 'action'
    readonly openedAt: Date
}

export type StatusPageIncidentUpdateKind =
    'investigating' | 'identified' | 'monitoring' | 'resolved' | 'note'

export type StatusPageIncidentUpdateRecord = {
    readonly id: string
    readonly statusPageId: string
    readonly incidentId: string | null
    readonly incidentKey: string
    readonly kind: StatusPageIncidentUpdateKind
    readonly body: string
    readonly authorUserId: string | null
    readonly createdAt: Date
}

export type StatusPageSubscriberStatus =
    'pending' | 'confirmed' | 'unsubscribed'

export type StatusPageSubscriberRecord = {
    readonly id: string
    readonly statusPageId: string
    readonly channel: 'email' | 'webhook'
    readonly address: string
    readonly status: StatusPageSubscriberStatus
    readonly confirmTokenHash: string
    readonly unsubscribeTokenHash: string
    readonly confirmExpiresAt: Date
    readonly confirmedAt: Date | null
    readonly unsubscribedAt: Date | null
    readonly createdAt: Date
}

export type StatusPageDeliveryRecord = {
    readonly id: string
    readonly subscriberId: string
    readonly incidentUpdateId: string | null
    readonly attempt: number
    readonly responseStatus: number | null
    readonly error: string | null
    readonly deliveredAt: Date | null
}

export type NewStatusPageSubscriber = {
    readonly statusPageId: string
    readonly channel: 'email' | 'webhook'
    readonly address: string
    readonly confirmTokenHash: string
    readonly unsubscribeTokenHash: string
    readonly confirmExpiresAt: Date
}

export type NewStatusPageIncident = {
    readonly statusPageId: string
    readonly incidentKey: string
    readonly title: string
    readonly status: StatusPageIncidentStatus
    readonly severity: 'blocking' | 'action'
}

export type NewStatusPageIncidentUpdate = {
    readonly statusPageId: string
    readonly incidentId: string | null
    readonly incidentKey: string
    readonly kind: StatusPageIncidentUpdateKind
    readonly body: string
    readonly authorUserId: string | null
}

export type NewStatusPageDelivery = {
    readonly subscriberId: string
    readonly incidentUpdateId: string | null
    readonly attempt: number
    readonly responseStatus: number | null
    readonly error: string | null
    readonly deliveredAt: Date | null
}

export type StatusPageStoreReads = {
    /**
     * The published canonical page for a slug, with its curated components.
     * Two enabled rows claiming one slug answer `null` (404), like the legacy path.
     */
    readonly findPublishedBySlug: (slug: string) => Effect.Effect<
        {
            readonly page: StatusPageRecord
            readonly components: readonly StatusPageComponentRecord[]
        } | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /** The canonical page of one root group, published or not. */
    readonly findByRootGroupId: (
        rootGroupId: string
    ) => Effect.Effect<
        StatusPageRecord | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /**
     * The canonical page of a root, created (draft, `is_enabled=false`) when the
     * root has none yet — incident writes on a legacy-published page land here.
     */
    readonly ensurePageForRoot: (input: {
        readonly organizationId: string
        readonly rootGroupId: string
        readonly slug: string
        readonly title: string
        readonly message: string
    }) => Effect.Effect<
        StatusPageRecord,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /** Open persisted incidents of a page, oldest first. */
    readonly listOpenIncidents: (
        statusPageId: string
    ) => Effect.Effect<
        readonly StatusPageIncidentRecord[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /** Every persisted incident of a page, newest first, with its updates. */
    readonly listIncidents: (statusPageId: string) => Effect.Effect<
        readonly (StatusPageIncidentRecord & {
            readonly updates: readonly StatusPageIncidentUpdateRecord[]
        })[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly createIncident: (
        input: NewStatusPageIncident
    ) => Effect.Effect<
        StatusPageIncidentRecord,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findIncidentById: (
        id: string
    ) => Effect.Effect<
        StatusPageIncidentRecord | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findIncidentByKey: (
        statusPageId: string,
        incidentKey: string
    ) => Effect.Effect<
        StatusPageIncidentRecord | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly addIncidentUpdate: (
        input: NewStatusPageIncidentUpdate
    ) => Effect.Effect<
        StatusPageIncidentUpdateRecord,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /** The updates of one page's incidents, oldest first. */
    readonly listIncidentUpdates: (
        statusPageId: string
    ) => Effect.Effect<
        readonly StatusPageIncidentUpdateRecord[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly createSubscriber: (
        input: NewStatusPageSubscriber
    ) => Effect.Effect<
        StatusPageSubscriberRecord,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findSubscriberByConfirmHash: (
        confirmTokenHash: string
    ) => Effect.Effect<
        StatusPageSubscriberRecord | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findSubscriberByUnsubscribeHash: (
        unsubscribeTokenHash: string
    ) => Effect.Effect<
        StatusPageSubscriberRecord | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly setSubscriberStatus: (
        id: string,
        patch: {
            readonly status: StatusPageSubscriberStatus
            readonly confirmedAt?: Date | null
            readonly unsubscribedAt?: Date | null
        }
    ) => Effect.Effect<
        StatusPageSubscriberRecord,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /** Confirmed subscribers of a page — the delivery list for an update. */
    readonly listConfirmedSubscribers: (
        statusPageId: string
    ) => Effect.Effect<
        readonly StatusPageSubscriberRecord[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly recordDelivery: (
        input: NewStatusPageDelivery
    ) => Effect.Effect<
        StatusPageDeliveryRecord,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /** How many attempts were already recorded for one subscriber + update. */
    readonly countDeliveries: (
        subscriberId: string,
        incidentUpdateId: string | null
    ) => Effect.Effect<number, StorageFailure, ServiceClients | PlatformSecret>
}

export class StatusPageStorePort extends Context.Service<
    StatusPageStorePort,
    StatusPageStoreReads
>()('bff/StatusPageStorePort') {}

/** The one email face the subscription flow uses. Tests substitute a fake. */
export type StatusPageEmailSender = {
    readonly send: (input: {
        readonly to: string
        readonly subject: string
        readonly text: string
    }) => Effect.Effect<void, unknown>
}

export class StatusPageEmailPort extends Context.Service<
    StatusPageEmailPort,
    StatusPageEmailSender
>()('bff/StatusPageEmailPort') {}

/**
 * The outcome of one guarded webhook delivery. A refusal is a value, not a
 * thrown error: the caller records it as a delivery row either way.
 */
export type StatusPageWebhookOutcome = {
    readonly delivered: boolean
    readonly responseStatus: number | null
    readonly error: string | null
}

export type StatusPageWebhookDeliverer = {
    readonly deliver: (input: {
        readonly url: string
        readonly body: string
        /** When set, the request is HMAC-signed over `<timestamp>.<body>`. */
        readonly signingSecret?: string
    }) => Effect.Effect<StatusPageWebhookOutcome>
}

export class StatusPageWebhookPort extends Context.Service<
    StatusPageWebhookPort,
    StatusPageWebhookDeliverer
>()('bff/StatusPageWebhookPort') {}
