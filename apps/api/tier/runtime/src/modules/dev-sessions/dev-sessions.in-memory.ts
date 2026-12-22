import { Effect } from 'effect'

import { DEV_SESSION_LIVE_STATES } from './dev-sessions.types'

import type { DevSessionRepositoryShape } from './dev-sessions.ports'
import type {
    DevSessionLedgerEvent,
    DevSessionRecord,
    DevSessionState,
    ServiceEnvironmentCapability,
} from './dev-sessions.types'

function cloneSession(record: DevSessionRecord): DevSessionRecord {
    return { ...record }
}

function cloneCapability(
    row: ServiceEnvironmentCapability
): ServiceEnvironmentCapability {
    return { ...row }
}

/**
 * In-memory fake of the dev-session repository: the seam specs run against
 * and the module's default binding until the primary wires the DB repository
 * for `service_environment_capabilities` and the session/ledger tables.
 * It is process-local and loses state on restart — never a production store.
 */
export class InMemoryDevSessionRepository implements DevSessionRepositoryShape {
    readonly sessions = new Map<string, DevSessionRecord>()
    readonly events: DevSessionLedgerEvent[] = []
    readonly capabilities = new Map<string, ServiceEnvironmentCapability>()

    private static key(serviceId: string, environment: string): string {
        return `${serviceId}::${environment}`
    }

    findById = (id: string) =>
        Effect.sync(() => {
            const found = this.sessions.get(id)
            return found === undefined ? null : cloneSession(found)
        })

    // Expiry-by-clock is the service's call (it owns the injected clock);
    // the repository only answers "is there a live-state row".
    findLiveByService = (serviceId: string) =>
        Effect.sync(() => {
            let best: DevSessionRecord | null = null
            for (const record of this.sessions.values()) {
                if (record.serviceId !== serviceId) continue
                if (!DEV_SESSION_LIVE_STATES.includes(record.state)) {
                    continue
                }
                const candidate = cloneSession(record)
                if (
                    best === null ||
                    candidate.createdAt.getTime() >= best.createdAt.getTime()
                ) {
                    best = candidate
                }
            }
            return best
        })

    findLatestByService = (serviceId: string) =>
        Effect.sync(() => {
            let best: DevSessionRecord | null = null
            for (const record of this.sessions.values()) {
                if (record.serviceId !== serviceId) continue
                const candidate = cloneSession(record)
                if (
                    best === null ||
                    candidate.createdAt.getTime() >= best.createdAt.getTime()
                ) {
                    best = candidate
                }
            }
            return best
        })

    listByStates = (states: readonly DevSessionState[]) =>
        Effect.sync(() =>
            [...this.sessions.values()]
                .filter((record) => states.includes(record.state))
                .map(cloneSession)
        )

    create = (record: DevSessionRecord) =>
        Effect.sync(() => {
            this.sessions.set(record.id, cloneSession(record))
            return cloneSession(record)
        })

    update = (id: string, patch: Partial<DevSessionRecord>) =>
        Effect.sync(() => {
            const current = this.sessions.get(id)
            if (current === undefined) return null
            const next = { ...current, ...patch }
            this.sessions.set(id, next)
            return cloneSession(next)
        })

    appendEvent = (event: DevSessionLedgerEvent) =>
        Effect.sync(() => {
            this.events.push({
                ...event,
                ...(event.metadata === undefined || event.metadata === null
                    ? {}
                    : { metadata: { ...event.metadata } }),
            })
        })

    listEvents = (sessionId: string) =>
        Effect.sync(() =>
            this.events
                .filter((event) => event.sessionId === sessionId)
                .map((event) => ({
                    ...event,
                    ...(event.metadata === undefined || event.metadata === null
                        ? {}
                        : { metadata: { ...event.metadata } }),
                }))
        )

    findCapability = (serviceId: string, environment: string) =>
        Effect.sync(() => {
            const found = this.capabilities.get(
                InMemoryDevSessionRepository.key(serviceId, environment)
            )
            return found === undefined ? null : cloneCapability(found)
        })

    upsertCapability = (row: ServiceEnvironmentCapability) =>
        Effect.sync(() => {
            this.capabilities.set(
                InMemoryDevSessionRepository.key(
                    row.serviceId,
                    row.environment
                ),
                cloneCapability(row)
            )
            return cloneCapability(row)
        })
}
