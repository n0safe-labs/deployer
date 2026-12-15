import { Effect } from 'effect'

import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../platform-audit/services/platform-audit.metadata'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

export type TlsAuditAction =
    | 'tls.certificate.upload'
    | 'tls.certificate.assign'
    | 'tls.certificate.revoke'
    | 'tls.settings.update'
    | 'tls.certificate.issue'

export type TlsAuditActor = {
    readonly actorUserId: string
    readonly actorLabel: string
    /** The BFF path that performed it; never a query string. */
    readonly path: string
}

export type TlsAuditFacts = {
    readonly resourceId?: string | null
    readonly summary: string
    readonly host?: string | null
    readonly version?: number | null
}

/** The clean resource kinds the audit trail names; never a secret value. */
export function tlsAuditResourceType(
    action: TlsAuditAction
): 'tls_certificate' | 'tls_settings' {
    return action === 'tls.settings.update' ? 'tls_settings' : 'tls_certificate'
}

/** Only field NAMES enter the metadata: no certificate, key or ACME secret material ever does. */
export function tlsAuditChangedKeys(action: TlsAuditAction): readonly string[] {
    switch (action) {
        case 'tls.certificate.upload':
            return ['host', 'version']
        case 'tls.certificate.assign':
            return ['hostname']
        case 'tls.certificate.revoke':
            return ['status', 'reason']
        case 'tls.settings.update':
            return ['policy', 'acme']
        case 'tls.certificate.issue':
            return ['domain', 'wildcard']
    }
}

/**
 * The one sentence an operator reads. `facts.summary` is built by the writer from
 * public identities (host, version, status) only; there is no branch that can
 * reach a certificate chain, private key or ACME account secret.
 */
export function tlsAuditSummary(facts: TlsAuditFacts): string {
    return facts.summary
}

/**
 * Append the named TLS event after the fleet call succeeded. A failure to record
 * never turns a successful write into an error: `recordQuietly` logs its own gap.
 */
export function recordTlsAudit(
    action: TlsAuditAction,
    facts: TlsAuditFacts,
    actor: TlsAuditActor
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
            action,
            resourceType: tlsAuditResourceType(action),
            resourceId: facts.resourceId ?? null,
            serviceId: null,
            summary: tlsAuditSummary(facts),
            metadata: requestAuditMetadata(
                'POST',
                actor.path,
                200,
                tlsAuditChangedKeys(action)
            ),
        })
    })
}
