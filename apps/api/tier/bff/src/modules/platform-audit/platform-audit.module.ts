import { Effect } from 'effect'

import { createGlobalModule } from '@deployer/nest-effect'
import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import type { SessionResolverShape } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { IdentityClient } from '@/clients/identity/identity.client'

import { ComplianceController } from './controllers/compliance.controller'
import { PlatformAuditController } from './controllers/platform-audit.controller'
import {
    DSAR_EXPORT_SOURCES,
    planErasureRedactions,
} from './domain/compliance.dsar'
import { PlatformAuditInterceptor } from './interceptors/platform-audit.interceptor'
import { ComplianceRepository } from './repositories/compliance.repository'
import { PlatformAuditRetentionRepository } from './repositories/platform-audit-retention.repository'
import { PlatformAuditRepository } from './repositories/platform-audit.repository'
import { AuditRecorderPort } from './services/compliance.audit-recorder.port'
import { DsarSubjectReadPort } from './services/compliance.dsar-read.port'
import { DsarErasurePort } from './services/compliance.erasure.port'
import { ComplianceService } from './services/compliance.service'
import { PlatformAuditRetentionEnforcement } from './services/platform-audit-retention-enforcement.service'
import { recordComplianceAuditEvent } from './services/platform-audit.recorded-events'
import { PlatformAuditService } from './services/platform-audit.service'

import type { ComplianceRepositoryShape } from './repositories/compliance.repository'
import type { PlatformAuditRepositoryShape } from './repositories/platform-audit.repository'
import type { AuditRecorderPortShape } from './services/compliance.audit-recorder.port'
import type { DsarSubjectReadPortShape } from './services/compliance.dsar-read.port'
import type {
    DsarErasurePortInput,
    DsarErasurePortShape,
} from './services/compliance.erasure.port'
import type { PlatformAuditServiceShape } from './services/platform-audit.service'

/**
 * The platform audit log: its one writer, its reader, and the oRPC interceptor that feeds it.
 *
 * ── WHY GLOBAL ──────────────────────────────────────────────────────────────
 * `createOrpcModule` is an imported dynamic module, and a Nest imported module's factory cannot
 * see a provider declared in the importer. The interceptor must be visible to that factory, so the
 * module exports it globally — the same reason `EffectHostModule` is global.
 *
 * Registered once in the BFF because that is the only process that sees a browser mutation with
 * both the actor and the route. The table lives in the global database; no service contract is
 * involved because no service owns "what the edge did on the caller's behalf".
 *
 * `ServiceClients` and `PlatformSecret` are extra context keys because the retention repository
 * routes `auth_audit` legal holds to identity's internal contract with a signed system-actor claim.
 * The scheduled retention loop runs in the standalone platform worker (`platform.audit-retention.run`),
 * not in the API process.
 */
export class PlatformAuditModule extends createGlobalModule(
    {
        controllers: [PlatformAuditController, ComplianceController],
        providers: [
            {
                provide: PlatformAuditRepository,
                useClass: PlatformAuditRepository.live,
            },
            {
                provide: PlatformAuditRetentionRepository,
                useClass: PlatformAuditRetentionRepository.live,
            },
            {
                provide: PlatformAuditService,
                useClass: PlatformAuditService.live,
            },
            {
                provide: PlatformAuditRetentionEnforcement,
                useClass: PlatformAuditRetentionEnforcement.live,
            },
            {
                provide: ComplianceRepository,
                useClass: ComplianceRepository.live,
            },
            {
                provide: ComplianceService,
                useClass: ComplianceService.live,
            },
            {
                // The compliance service's narrow recorder is the SAME quiet writer
                // the interceptor uses: one append path, one chain.
                provide: AuditRecorderPort,
                useFactory: (
                    audit: PlatformAuditServiceShape,
                    repository: PlatformAuditRepositoryShape
                ): AuditRecorderPortShape => ({
                    record: (input) =>
                        recordComplianceAuditEvent(input).pipe(
                            Effect.provideService(PlatformAuditService, audit),
                            Effect.provideService(
                                PlatformAuditRepository,
                                repository
                            )
                        ),
                }),
                inject: [PlatformAuditService, PlatformAuditRepository],
            },
            {
                // Identity answers the sources the BFF must not read itself; the
                // repository still answers memberships, grants and audit rows.
                provide: DsarSubjectReadPort,
                useFactory: (
                    identity: IdentityClient,
                    repository: ComplianceRepositoryShape
                ): DsarSubjectReadPortShape => ({
                    read: (subject) =>
                        Effect.gen(function* () {
                            const base = yield* repository
                                .readDsarSubject(subject)
                                .pipe(
                                    Effect.match({
                                        onFailure: (error) => ({
                                            ok: false as const,
                                            error,
                                        }),
                                        onSuccess: (value) => ({
                                            ok: true as const,
                                            value,
                                        }),
                                    })
                                )
                            let reads = base.ok ? [...base.value.reads] : []
                            let unavailable = base.ok
                                ? [...base.value.unavailable]
                                : DSAR_EXPORT_SOURCES.map((source) => ({
                                      source,
                                      reason: `The BFF-readable sources failed: ${messageOf(base.error)}`,
                                  }))

                            const identitySources = new Set<string>([
                                'account',
                                'sessions',
                                'api-keys',
                                'notifications',
                            ])
                            const addIdentityUnavailable = (
                                reason: string
                            ): void => {
                                unavailable = [
                                    ...unavailable.filter(
                                        (entry) =>
                                            !identitySources.has(entry.source)
                                    ),
                                    ...[
                                        'account',
                                        'sessions',
                                        'api-keys',
                                        'notifications',
                                    ].map((source) => ({
                                        source: source as
                                            | 'account'
                                            | 'sessions'
                                            | 'api-keys'
                                            | 'notifications',
                                        reason,
                                    })),
                                ]
                            }

                            if (subject.userId === null) {
                                addIdentityUnavailable(
                                    'No user id was resolved for the subject, so identity could not read its sources.'
                                )
                            } else {
                                const identityResult =
                                    yield* identity.effect.user
                                        .dsarSubject({
                                            params: { id: subject.userId },
                                            query: {},
                                            body: {},
                                            headers: {},
                                        })
                                        .pipe(
                                            Effect.match({
                                                onFailure: (error) => ({
                                                    ok: false as const,
                                                    error,
                                                }),
                                                onSuccess: (value) => ({
                                                    ok: true as const,
                                                    value,
                                                }),
                                            })
                                        )
                                if (identityResult.ok) {
                                    unavailable = unavailable.filter(
                                        (entry) =>
                                            !identitySources.has(entry.source)
                                    )
                                    reads = [
                                        ...reads,
                                        {
                                            source: 'account',
                                            rows: [
                                                {
                                                    ...identityResult.value
                                                        .account,
                                                    createdAt:
                                                        identityResult.value.account.createdAt.toISOString(),
                                                    updatedAt:
                                                        identityResult.value.account.updatedAt.toISOString(),
                                                },
                                            ],
                                        },
                                        {
                                            source: 'sessions',
                                            rows: identityResult.value.sessions.map(
                                                (row) => ({
                                                    ...row,
                                                    createdAt:
                                                        row.createdAt.toISOString(),
                                                    expiresAt:
                                                        row.expiresAt.toISOString(),
                                                })
                                            ),
                                        },
                                        {
                                            source: 'api-keys',
                                            rows: identityResult.value.apiKeys.map(
                                                (row) => ({
                                                    ...row,
                                                    createdAt:
                                                        row.createdAt.toISOString(),
                                                    expiresAt:
                                                        row.expiresAt?.toISOString() ??
                                                        null,
                                                    lastUsedAt:
                                                        row.lastUsedAt?.toISOString() ??
                                                        null,
                                                    rotationEndsAt:
                                                        row.rotationEndsAt?.toISOString() ??
                                                        null,
                                                    revokedAt:
                                                        row.revokedAt?.toISOString() ??
                                                        null,
                                                })
                                            ),
                                        },
                                        {
                                            source: 'notifications',
                                            rows: identityResult.value.pushSubscriptions.map(
                                                (row) => ({
                                                    ...row,
                                                    createdAt:
                                                        row.createdAt.toISOString(),
                                                    lastUsedAt:
                                                        row.lastUsedAt?.toISOString() ??
                                                        null,
                                                })
                                            ),
                                        },
                                    ]
                                } else {
                                    addIdentityUnavailable(
                                        `Identity could not read the subject's sources: ${messageOf(identityResult.error)}`
                                    )
                                }
                            }
                            return { reads, unavailable }
                        }),
                }),
                inject: [IdentityClient, ComplianceRepository],
            },
            {
                // A real identity anonymisation; never a no-op. A failure is caught
                // by ComplianceService and persisted as `failed`.
                provide: DsarErasurePort,
                useFactory: (
                    identity: IdentityClient
                ): DsarErasurePortShape => ({
                    erase: (input: DsarErasurePortInput) =>
                        identity.effect.user
                            .anonymize({
                                params: { id: input.subjectUserId },
                                query: {},
                                body: {
                                    reason: `DSAR erasure requested by ${input.requestedBy}`,
                                },
                                headers: {},
                            })
                            .pipe(
                                Effect.map(() => ({
                                    applied: planErasureRedactions(
                                        input.subjectUserId
                                    ).redactions,
                                    erasedAt: new Date(),
                                }))
                            ),
                }),
                inject: [IdentityClient],
            },
            {
                provide: PlatformAuditInterceptor,
                useFactory: (
                    audit: PlatformAuditServiceShape,
                    repository: PlatformAuditRepositoryShape,
                    sessions: SessionResolverShape,
                    clients: ServiceClients['Service'],
                    secrets: PlatformSecret['Service']
                ) =>
                    new PlatformAuditInterceptor.live(
                        audit,
                        repository,
                        sessions,
                        clients,
                        secrets
                    ),
                inject: [
                    PlatformAuditService,
                    PlatformAuditRepository,
                    SessionResolver,
                    ServiceClients,
                    PlatformSecret,
                ],
            },
        ],
        exports: [
            PlatformAuditRepository,
            PlatformAuditRetentionRepository,
            PlatformAuditService,
            PlatformAuditRetentionEnforcement,
            PlatformAuditInterceptor,
        ],
    },
    ServiceClients,
    PlatformSecret
) {}

/** A dependency error as a sentence for the DSAR source reason. */
function messageOf(error: unknown): string {
    if (error instanceof Error) return error.message
    if (typeof error === 'string') return error
    try {
        return JSON.stringify(error)
    } catch {
        return String(error)
    }
}
