import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { DatabasePort, type StorageFailure } from '../../database/storage'

import {
    certificateProbe,
    type CertificateProbeShape,
} from './tls-certificate.probe'

import type { DomainCertificateRepositoryShape } from './domain-certificate.repository'
import type { ProjectDomainRepositoryShape } from '../repositories/project-domain.repository'

/** A certificate is "expiring" this long before it stops working; alerts start here. */
export const CERTIFICATE_EXPIRING_WINDOW_MS = 30 * 24 * 60 * 60 * 1000
/** One sweep a day: Let's Encrypt renews at ~30 days, so a day of granularity is enough. */
const SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000

export type CertificateStatus = 'valid' | 'expiring' | 'expired' | 'missing'

export type CertificateView = {
    readonly id: string
    readonly projectDomainId: string
    readonly host: string
    readonly status: CertificateStatus
    readonly issuer: string | null
    readonly subject: string | null
    readonly notBefore: string | null
    readonly notAfter: string | null
    readonly lastError: string | null
    readonly lastCheckedAt: string
}

/** The outbox dispatcher, structurally: the shared domain module must not import the events module. */
export type CertificateEventPublisher = {
    readonly enqueue: (input: {
        readonly topic: string
        readonly payload: Record<string, unknown>
    }) => Effect.Effect<void, unknown>
}

export type CertificateInventoryServiceShape = ServiceLifecycleShape & {
    /** Every row the last probes produced. */
    readonly list: () => Effect.Effect<
        CertificateView[],
        StorageFailure,
        DatabasePort
    >
    /** Probe every verified domain now. Never fails: one host's failure is that host's row. */
    readonly refresh: () => Effect.Effect<void, never, DatabasePort>
    /** The daily sweep. `ServiceLifecycleShape` members carry no requirement, so the port is settled in `run`. */
    readonly run: () => Effect.Effect<void>
}

/** Pure: the status a certificate has at `now`, from its expiry alone. */
export function certificateStatus(
    notAfter: Date | null,
    now: Date
): CertificateStatus {
    if (notAfter === null) return 'missing'
    const remaining = notAfter.getTime() - now.getTime()
    if (remaining <= 0) return 'expired'
    return remaining <= CERTIFICATE_EXPIRING_WINDOW_MS ? 'expiring' : 'valid'
}

const asIso = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

/**
 * The certificate inventory (NET-032): a real TLS handshake per verified domain,
 * one row per host, and an alert when a certificate is close to expiry.
 *
 * It reports what it saw. A host that refuses the connection, does not resolve,
 * or presents no certificate is `missing` with the reason — never a fabricated
 * "valid" row, and never a silent absence.
 */
export class CertificateInventoryService extends Context.Service<
    CertificateInventoryService,
    CertificateInventoryServiceShape
>()('shared/CertificateInventoryService') {
    static readonly live = class CertificateInventoryServiceImpl implements CertificateInventoryServiceShape {
        constructor(
            private readonly domains: ProjectDomainRepositoryShape,
            private readonly certificates: DomainCertificateRepositoryShape,
            private readonly database: Context.Service.Shape<
                typeof DatabasePort
            >,
            private readonly publisher: CertificateEventPublisher | null = null,
            private readonly probe: CertificateProbeShape = certificateProbe,
            private readonly intervalMs: number = SWEEP_INTERVAL_MS,
            private readonly now: () => Date = () => new Date()
        ) {}

        list(): ReturnType<CertificateInventoryServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* this.certificates.list()
                return rows.map((row): CertificateView => ({
                    id: row.id,
                    projectDomainId: row.projectDomainId,
                    host: row.host,
                    status: row.status,
                    issuer: row.issuer,
                    subject: row.subject,
                    notBefore: asIso(row.notBefore),
                    notAfter: asIso(row.notAfter),
                    lastError: row.lastError,
                    lastCheckedAt: row.lastCheckedAt.toISOString(),
                }))
            })
        }

        refresh(): ReturnType<CertificateInventoryServiceShape['refresh']> {
            return Effect.gen({ self: this }, function* () {
                const domains = yield* this.domains.findVerified()
                yield* Effect.forEach(
                    domains,
                    (domain) => this.inspect(domain),
                    { concurrency: 4 }
                )
            }).pipe(
                Effect.catch((error) =>
                    Effect.logError(
                        `Certificate inventory sweep failed: ${error instanceof Error ? error.message : String(error)}`
                    )
                )
            )
        }

        private inspect(domain: {
            readonly id: string
            readonly projectId: string
            readonly domain: string
        }): Effect.Effect<void, StorageFailure, DatabasePort> {
            const { probe } = this
            return Effect.gen({ self: this }, function* () {
                const now = this.now()
                const { id: projectDomainId, domain: host } = domain
                // Read before writing: recovery is a transition, and the new row already
                // says `valid`, so the previous status is the only evidence it was alerted.
                const previous = yield* this.certificates.find(
                    projectDomainId,
                    host
                )
                const result = yield* probe.probe(host)
                const isPresent = result.status === 'present'
                const status = isPresent
                    ? certificateStatus(result.notAfter, now)
                    : 'missing'
                const row = yield* this.certificates.upsert({
                    projectDomainId,
                    host,
                    status,
                    issuer: isPresent ? result.issuer : null,
                    subject: isPresent ? result.subject : null,
                    notBefore: isPresent ? result.notBefore : null,
                    notAfter: isPresent ? result.notAfter : null,
                    lastError: isPresent ? null : result.reason,
                    lastCheckedAt: now,
                    updatedAt: now,
                })

                const wasAlerting =
                    previous !== null &&
                    (previous.status === 'expiring' ||
                        previous.status === 'expired')

                // A healthy certificate is not an incident; only a transition alerts.
                const eventType =
                    status === 'expired'
                        ? 'certificate.expired'
                        : status === 'expiring'
                          ? 'certificate.expiring'
                          : status === 'valid' && wasAlerting
                            ? 'certificate.renewed'
                            : null
                if (eventType === null) return
                if (this.publisher === null) return

                const notAfter = isPresent ? result.notAfter : null
                yield* this.publisher
                    .enqueue({
                        topic: eventType,
                        payload: {
                            eventId: randomUUID(),
                            aggregateType: 'certificate',
                            aggregateId: row.id,
                            eventType,
                            version: '1',
                            occurredAt: now.toISOString(),
                            payload: {
                                certificateId: row.id,
                                host,
                                // Lets a project-scoped channel receive its own domain's alert.
                                projectId: domain.projectId,
                                status,
                                notAfter: asIso(notAfter),
                                link: '/dashboard/network/certificates',
                            },
                        },
                    })
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Certificate alert for ${host} could not be queued: ${String(cause)}`
                            )
                        )
                    )
            })
        }

        run(): Effect.Effect<void> {
            return Effect.provideService(
                Effect.forever(
                    Effect.andThen(
                        Effect.sleep(this.intervalMs),
                        // The first sweep waits one interval: a boot does not open a TLS connection
                        // to every verified domain at once.
                        this.refresh()
                    )
                ),
                DatabasePort,
                this.database
            )
        }
    }
}
