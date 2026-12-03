import { Effect } from 'effect'

import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { requestAuditMetadata } from './platform-audit.metadata'
import {
    PlatformAuditService,
    type PlatformAuditServiceShape,
} from './platform-audit.service'

import type { PlatformAuditRepository } from '../repositories/platform-audit.repository'

type AuditRequirements =
    PlatformAuditService | PlatformAuditRepository | DatabasePort

export type ServiceVariableChange = {
    readonly kind: 'create' | 'update' | 'delete'
    readonly serviceId: string
    readonly variableId?: string | null
    /** The variable's NAME. A value is never part of this input. */
    readonly key?: string | null
    readonly method: 'POST' | 'PATCH' | 'DELETE'
    readonly path: string
    readonly actorUserId: string
    readonly actorLabel: string
}

/**
 * Record one environment-variable change, with the KEY only.
 *
 * The central interceptor cannot read the request body, and reading it there would consume the
 * stream the handler needs. This helper is called by the controller AFTER the write succeeds with
 * the key the validated input carried. On delete the key is not known from the request (only the
 * variable id is), so the row names the id and an empty `changedKeys`; that gap is preferable to
 * fetching the value to discover the key.
 */
export function recordServiceVariableChange(
    input: ServiceVariableChange
): Effect.Effect<void, never, AuditRequirements> {
    return Effect.gen(function* () {
        const audit = yield* PlatformAuditService
        const key =
            input.key === undefined || input.key === null || input.key === ''
                ? null
                : input.key.slice(0, 256)
        const verb =
            input.kind === 'create'
                ? 'Added'
                : input.kind === 'update'
                  ? 'Changed'
                  : 'Removed'
        const subject =
            key === null
                ? 'an environment variable'
                : `environment variable ${key}`
        yield* audit.recordQuietly({
            actorUserId: input.actorUserId,
            actorLabel: input.actorLabel,
            action: `service.variable.${input.kind}`,
            resourceType: 'environment_variable',
            resourceId: input.variableId ?? null,
            serviceId: input.serviceId,
            summary: `${verb} ${subject} of a service`,
            metadata: requestAuditMetadata(
                input.method,
                input.path,
                200,
                key === null ? undefined : [key]
            ),
        })
    })
}

export type DeployTriggerEvent = {
    readonly serviceId: string
    readonly releaseId: string | null
    readonly actorUserId: string
    readonly actorLabel: string
    readonly path: string
}

/**
 * Record a release trigger with the SERVICE it targeted. The service id exists only in the
 * validated body of `POST /releases`, which the central interceptor never sees; the controller
 * records this path explicitly and the interceptor skips it.
 */
export function recordDeployTrigger(
    input: DeployTriggerEvent
): Effect.Effect<void, never, AuditRequirements> {
    return Effect.gen(function* () {
        const audit: PlatformAuditServiceShape = yield* PlatformAuditService
        yield* audit.recordQuietly({
            actorUserId: input.actorUserId,
            actorLabel: input.actorLabel,
            action: 'deploy.trigger',
            resourceType: 'deployment',
            resourceId: input.releaseId,
            serviceId: input.serviceId,
            summary: 'Triggered a release of a service',
            metadata: requestAuditMetadata('POST', input.path, 200),
        })
    })
}
