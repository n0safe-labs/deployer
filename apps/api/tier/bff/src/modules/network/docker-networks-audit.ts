import { Effect } from 'effect'

import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../platform-audit/services/platform-audit.metadata'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

export type DockerNetworkAuditAction =
    'create' | 'remove' | 'connect' | 'disconnect'

export type DockerNetworkAuditFacts = {
    readonly action: DockerNetworkAuditAction
    readonly networkName: string
    readonly containerId?: string
}

export type DockerNetworkAuditActor = {
    readonly actorUserId: string
    readonly actorLabel: string
    readonly path: string
}

export function dockerNetworkAuditAction(
    action: DockerNetworkAuditAction
): string {
    return `docker.network.${action}`
}

export function dockerNetworkAuditSummary(
    facts: DockerNetworkAuditFacts
): string {
    switch (facts.action) {
        case 'create':
            return `Created Docker network ${facts.networkName}`
        case 'remove':
            return `Removed Docker network ${facts.networkName}`
        case 'connect':
            return `Connected container ${facts.containerId ?? 'unknown'} to Docker network ${facts.networkName}`
        case 'disconnect':
            return `Disconnected container ${facts.containerId ?? 'unknown'} from Docker network ${facts.networkName}`
    }
}

export function dockerNetworkAuditChangedKeys(
    action: DockerNetworkAuditAction
): readonly string[] {
    switch (action) {
        case 'create':
            return ['name', 'driver']
        case 'remove':
            return ['name']
        case 'connect':
            return ['containerId', 'aliases']
        case 'disconnect':
            return ['containerId']
    }
}

export function recordDockerNetworkAudit(
    facts: DockerNetworkAuditFacts,
    actor: DockerNetworkAuditActor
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
            action: dockerNetworkAuditAction(facts.action),
            resourceType: 'docker_network',
            resourceId: facts.networkName,
            serviceId: null,
            summary: dockerNetworkAuditSummary(facts),
            metadata: requestAuditMetadata('POST', actor.path, 200, [
                ...dockerNetworkAuditChangedKeys(facts.action),
            ]),
        })
    })
}
