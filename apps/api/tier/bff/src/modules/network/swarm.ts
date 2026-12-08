import { Effect } from 'effect'

import type {
    NetworkSwarmData,
    NetworkSwarmDataKind,
} from '@deployer/bff-contracts'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../platform-audit/services/platform-audit.metadata'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

/**
 * What the runtime's summary row looks like. `data` is optional and never
 * expected: the runtime's list/create answers have no such field. It is
 * declared here so a future row that starts carrying one cannot pass through
 * this mapper by structural accident.
 */
export type RuntimeSwarmDataRow = {
    id: string
    kind: NetworkSwarmDataKind
    name: string
    labels: Record<string, string>
    createdAt: string
    updatedAt: string
    data?: unknown
}

/**
 * Drop everything that is not a summary, including a value if one ever appears.
 *
 * The copy is explicit field-by-field rather than `{ ...row, data: undefined }`:
 * a spread would keep a new sensitive field the runtime adds tomorrow, while an
 * explicit projection can only expose what this line names.
 */
export function toNetworkSwarmData(row: RuntimeSwarmDataRow): NetworkSwarmData {
    return {
        id: row.id,
        kind: row.kind,
        name: row.name,
        labels: row.labels,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export type SwarmAuditAction =
    'create' | 'remove' | 'rotate' | 'mount' | 'unmount'

export type SwarmAuditFacts = {
    kind: NetworkSwarmDataKind
    action: SwarmAuditAction
    /** The object's engine name; never its value. */
    name: string
    /** Present for mount/unmount. */
    serviceName?: string
    /** Present for rotate. */
    updatedServices?: readonly string[]
    /** Present for rotate; false means a service still references the old name. */
    removedOld?: boolean
}

const RESOURCE_TYPE = {
    secret: 'swarm_secret',
    config: 'swarm_config',
} as const

const VERB: Record<SwarmAuditAction, string> = {
    create: 'Created',
    remove: 'Removed',
    rotate: 'Rotated',
    mount: 'Mounted',
    unmount: 'Unmounted',
}

/** `swarm.secret.create` — one stable action per object kind and verb. */
export function swarmAuditAction(
    kind: NetworkSwarmDataKind,
    action: SwarmAuditAction
): string {
    return `swarm.${kind}.${action}`
}

export function swarmAuditResourceType(
    kind: NetworkSwarmDataKind
): (typeof RESOURCE_TYPE)[NetworkSwarmDataKind] {
    return RESOURCE_TYPE[kind]
}

/**
 * The sentence an operator reads. It names the object and, where relevant, the
 * service(s); there is no branch that can reach the value because the facts
 * type has no field for it.
 */
export function swarmAuditSummary(facts: SwarmAuditFacts): string {
    const object = `swarm ${facts.kind} ${facts.name}`
    switch (facts.action) {
        case 'rotate': {
            const services = facts.updatedServices?.length ?? 0
            return services === 0
                ? `Rotated ${object}; no service mounted it`
                : `Rotated ${object} and repointed ${String(services)} ${services === 1 ? 'service' : 'services'}`
        }
        case 'mount':
            return `Mounted ${object} on ${facts.serviceName ?? 'a service'}`
        case 'unmount':
            return `Unmounted ${object} from ${facts.serviceName ?? 'a service'}`
        default:
            return `${VERB[facts.action]} ${object}`
    }
}

/**
 * The changed field NAMES the audit metadata may carry. A value's name is
 * deliberately not included: the row's subject is the object, and the log is
 * read by people who should not learn that a rotation touched `data`.
 */
export function swarmAuditChangedKeys(
    facts: SwarmAuditFacts
): readonly string[] {
    switch (facts.action) {
        case 'rotate':
            return ['version']
        case 'mount':
        case 'unmount':
            return ['mount']
        default:
            return ['name']
    }
}

export type SwarmAuditActor = {
    readonly actorUserId: string
    readonly actorLabel: string
    /** The BFF path that performed it; never a query string. */
    readonly path: string
}

/**
 * Append the named event after the runtime answered. A failure to record never
 * turns a successful rotation into an error: `recordQuietly` logs its own gap.
 *
 * There is no branch that accepts a value: `facts` has no value field, and the
 * metadata allowlist has no body/field-value slot even if one were added.
 */
export function recordSwarmAudit(
    facts: SwarmAuditFacts,
    actor: SwarmAuditActor
): Effect.Effect<
    void,
    never,
    PlatformAuditService | PlatformAuditRepository | DatabasePort
> {
    return Effect.gen(function* () {
        const audit = yield* PlatformAuditService
        yield* audit.recordQuietly({
            actorUserId: actor.actorUserId,
            actorLabel: actor.actorLabel,
            action: swarmAuditAction(facts.kind, facts.action),
            resourceType: swarmAuditResourceType(facts.kind),
            resourceId: facts.name,
            // The runtime's service name is not the project service id, so it is
            // named in the summary instead of being written into `serviceId`.
            serviceId: null,
            summary: swarmAuditSummary(facts),
            metadata: requestAuditMetadata('POST', actor.path, 200, [
                ...swarmAuditChangedKeys(facts),
            ]),
        })
    })
}
