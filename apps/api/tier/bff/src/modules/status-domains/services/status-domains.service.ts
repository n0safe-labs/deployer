import { randomBytes } from 'node:crypto'

import { Context, Effect, Option } from 'effect'

import type {
    StatusDomain,
    StatusDomainAddInput,
    StatusDomainHistory,
    StatusDomainList,
    StatusDomainRemoveResult,
    StatusDomainVerificationAttempt,
    StatusDomainVerifyResult,
} from '@deployer/bff-contracts/modules/status-domains/status-domains'
import type { GroupTreeView } from '@deployer/project-contracts'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import { requestAuditMetadata } from '../../platform-audit/services/platform-audit.metadata'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    StatusDomainAcmeSolverUnavailableError,
    StatusDomainCertificateFailedError,
    StatusDomainCertificateInvalidError,
    StatusDomainDnsUnavailableError,
    StatusDomainHostnameInvalidError,
    StatusDomainHostnameTakenError,
    StatusDomainNotFoundError,
    StatusDomainNotVerifiedError,
    StatusDomainPageUnavailableError,
    StatusDomainRecordRefusedError,
    StatusDomainRootNotFoundError,
    StatusDomainStaleError,
} from '../status-domains.errors'
import {
    AcmeCertificateSolverPort,
    DomainResolverPort,
    type AcmeCertificateSolverResult,
    type DomainResolverLookup,
    type StatusDomainPageRecord,
    type StatusDomainPatch,
    type StatusDomainRecord,
    type StatusDomainRepositoryShape,
    type StatusDomainVerificationRecord,
    StatusDomainRepositoryPort,
} from '../status-domains.port'
import {
    boundStatusDomainError,
    challengeValueMatches,
    deriveStatusDomainTlsView,
    normalizeStatusDomainHostname,
    parseStatusDomainCertificatePem,
    statusDomainChallengeName,
    statusDomainChallengeToken,
    statusDomainNextRenewalAt,
    validateStatusDomainCertificateMetadata,
    type CertificateValidation,
    type StatusDomainCertificateMetadata,
} from '../status-domains.rules'

import {
    ACME_SOLVER_DEPENDENCY,
    ACME_SOLVER_MANUAL_PATH,
} from './status-domains.acme'

import type { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'

const MANUAL_CERTIFICATE_MANUAL_PATH =
    'Install a CA-issued public certificate chain in Status page → Custom domains. The PEM must contain at least one CERTIFICATE block, cover this hostname in a DNS subjectAltName, not be expired, and contain no private key.'

const STATUS_PAGE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export type StatusDomainActor = {
    readonly userId: string
    readonly label: string
}

export type StatusDomainsServiceOptions = {
    /** Tests pin the clock; production uses the wall clock. */
    readonly now?: () => Date
    /** Tests pin the challenge token source; production uses 16 random bytes. */
    readonly token?: () => string
}

type DomainContext = {
    readonly organizationId: string
    readonly domain: StatusDomainRecord
}

type DomainWriteContext = DomainContext & {
    readonly repository: StatusDomainRepositoryShape
}

type AuditEvent = {
    readonly action:
        | 'status-domain.add'
        | 'status-domain.verify'
        | 'status-domain.remove'
        | 'status-domain.certificate.request'
        | 'status-domain.certificate.install'
    readonly resourceId: string
    readonly hostname: string
    readonly summary: string
    readonly method: 'POST' | 'DELETE'
    readonly path: string
    readonly changedKeys: readonly string[]
    readonly status: number
}

const iso = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

const manualDnsPath = (domain: StatusDomainRecord): string =>
    domain.challengeType === 'cname'
        ? `Create a CNAME record named ${domain.challengeName} pointing to ${domain.challengeToken}, then verify again.`
        : `Create a TXT record named ${domain.challengeName} with value ${domain.challengeToken}, then verify again.`

const certificateOf = (
    record: StatusDomainRecord
): StatusDomain['certificate'] => {
    if (
        record.certificateSubject === null ||
        record.certificateIssuer === null ||
        record.certificateSerial === null ||
        record.certificateFingerprintSha256 === null ||
        record.certificateNotBefore === null ||
        record.certificateNotAfter === null
    ) {
        return null
    }
    return {
        subject: record.certificateSubject,
        issuer: record.certificateIssuer,
        serial: record.certificateSerial,
        fingerprintSha256: record.certificateFingerprintSha256,
        notBefore: record.certificateNotBefore.toISOString(),
        notAfter: record.certificateNotAfter.toISOString(),
        sans: [...record.certificateSans],
    }
}

export function toStatusDomainView(
    record: StatusDomainRecord,
    now: Date
): StatusDomain {
    const derived = deriveStatusDomainTlsView({
        storedStatus: record.tlsStatus,
        notAfter: record.certificateNotAfter,
        now,
    })
    return {
        id: record.id,
        hostname: record.hostname,
        challengeType: record.challengeType,
        challengeName: record.challengeName,
        challengeToken: record.challengeToken,
        verificationStatus: record.verificationStatus,
        lastVerifiedAt: iso(record.lastVerifiedAt),
        verificationError: record.verificationError,
        tlsStatus: derived.tlsStatus,
        certificate: certificateOf(record),
        renewalStatus: derived.renewalStatus,
        tlsLastError: record.tlsLastError,
        tlsRequestedAt: iso(record.tlsRequestedAt),
        tlsIssuedAt: iso(record.tlsIssuedAt),
        tlsNextRenewalAt: iso(record.tlsNextRenewalAt),
        isActive: record.isActive,
        rowVersion: record.rowVersion,
        createdBy: record.createdBy,
        updatedBy: record.updatedBy,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
    }
}

function toVerificationAttempt(
    record: StatusDomainVerificationRecord
): StatusDomainVerificationAttempt {
    return {
        id: record.id,
        domainId: record.domainId,
        checkedAt: record.checkedAt.toISOString(),
        outcome: record.outcome,
        dependency: record.dependency,
        error: record.error,
        detail: record.detail,
    }
}

function storedStatusPageSettings(
    tree: GroupTreeView,
    rootId: string
): { readonly slug: string | null; readonly title: string } {
    const own = new Map(
        tree.settings
            .filter(
                (setting) =>
                    setting.groupId === rootId && setting.envKind === null
            )
            .map((setting) => [setting.key, setting.value])
    )
    const rawSlug = own.get('statusPage.slug')
    const rawTitle = own.get('statusPage.title')
    const slug =
        typeof rawSlug === 'string' &&
        rawSlug.length <= 63 &&
        STATUS_PAGE_SLUG.test(rawSlug.trim())
            ? rawSlug.trim()
            : null
    const title =
        typeof rawTitle === 'string' && rawTitle.trim() !== ''
            ? rawTitle.trim().slice(0, 200)
            : 'Status'
    return { slug, title }
}

function certificatePatch(
    metadata: StatusDomainCertificateMetadata,
    now: Date
): StatusDomainPatch {
    return {
        tlsStatus: 'issued',
        certificateSubject: metadata.subject,
        certificateIssuer: metadata.issuer,
        certificateSerial: metadata.serial,
        certificateFingerprintSha256: metadata.fingerprintSha256,
        certificateNotBefore: metadata.notBefore,
        certificateNotAfter: metadata.notAfter,
        certificateSans: [...metadata.sans],
        tlsLastError: null,
        tlsIssuedAt: now,
        tlsNextRenewalAt: statusDomainNextRenewalAt(metadata.notAfter),
    }
}

export type StatusDomainsServiceShape = {
    readonly list: (
        rootId: string
    ) => Effect.Effect<
        StatusDomainList,
        unknown,
        ProjectReadsPort | StatusDomainRepositoryPort | DatabasePort
    >
    readonly get: (input: {
        readonly rootId: string
        readonly domainId: string
    }) => Effect.Effect<
        StatusDomain,
        unknown,
        ProjectReadsPort | StatusDomainRepositoryPort | DatabasePort
    >
    readonly status: (input: {
        readonly rootId: string
        readonly domainId: string
    }) => Effect.Effect<
        StatusDomain,
        unknown,
        ProjectReadsPort | StatusDomainRepositoryPort | DatabasePort
    >
    readonly history: (input: {
        readonly rootId: string
        readonly domainId: string
        readonly limit?: number
    }) => Effect.Effect<
        StatusDomainHistory,
        unknown,
        ProjectReadsPort | StatusDomainRepositoryPort | DatabasePort
    >
    readonly add: (
        input: StatusDomainAddInput,
        actor: StatusDomainActor
    ) => Effect.Effect<
        StatusDomain,
        unknown,
        | ProjectReadsPort
        | StatusDomainRepositoryPort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly remove: (
        input: { readonly rootId: string; readonly domainId: string },
        actor: StatusDomainActor
    ) => Effect.Effect<
        StatusDomainRemoveResult,
        unknown,
        | ProjectReadsPort
        | StatusDomainRepositoryPort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly verify: (
        input: { readonly rootId: string; readonly domainId: string },
        actor: StatusDomainActor
    ) => Effect.Effect<
        StatusDomainVerifyResult,
        unknown,
        | ProjectReadsPort
        | StatusDomainRepositoryPort
        | DomainResolverPort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly requestCertificate: (
        input: { readonly rootId: string; readonly domainId: string },
        actor: StatusDomainActor
    ) => Effect.Effect<
        StatusDomain,
        unknown,
        | ProjectReadsPort
        | StatusDomainRepositoryPort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly installCertificate: (
        input: {
            readonly rootId: string
            readonly domainId: string
            readonly certificatePem: string
        },
        actor: StatusDomainActor
    ) => Effect.Effect<
        StatusDomain,
        unknown,
        | ProjectReadsPort
        | StatusDomainRepositoryPort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
}

class StatusDomainsServiceImpl implements StatusDomainsServiceShape {
    constructor(private readonly options: StatusDomainsServiceOptions = {}) {}

    private now(): Date {
        return this.options.now?.() ?? new Date()
    }

    private token(): string {
        const raw = this.options.token?.() ?? randomBytes(16).toString('hex')
        return raw
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]/g, '')
            .slice(0, 64)
    }

    private recordAudit(
        actor: StatusDomainActor,
        event: AuditEvent
    ): Effect.Effect<
        void,
        never,
        PlatformAuditService | PlatformAuditRepository | DatabasePort
    > {
        return Effect.gen(function* () {
            const audit = yield* PlatformAuditService
            yield* audit.recordQuietly({
                actorUserId: actor.userId,
                actorLabel: actor.label,
                action: event.action,
                resourceType: 'status_page_domain',
                resourceId: event.resourceId,
                summary: boundStatusDomainError(event.summary, 1000),
                metadata: requestAuditMetadata(
                    event.method,
                    event.path,
                    event.status,
                    event.changedKeys
                ),
            })
        })
    }

    private requireRoot(rootId: string): Effect.Effect<
        {
            readonly tree: GroupTreeView
            readonly organizationId: string
        },
        unknown,
        ProjectReadsPort
    > {
        return Effect.gen(function* () {
            const projectReads = yield* ProjectReadsPort
            const tree = yield* projectReads.effect.group.tree({})
            const root = tree.groups.find(
                (group) => group.id === rootId && group.parentId === null
            )
            if (root === undefined) {
                return yield* new StatusDomainRootNotFoundError({ rootId })
            }
            return { tree, organizationId: currentOrganizationId() }
        })
    }

    private requirePageForRoot(
        rootId: string,
        tree: GroupTreeView,
        organizationId: string
    ): Effect.Effect<
        StatusDomainPageRecord,
        unknown,
        StatusDomainRepositoryPort | DatabasePort
    > {
        return Effect.gen(function* () {
            const repository = yield* StatusDomainRepositoryPort
            const existing = yield* repository.findStatusPageByRootGroupId(
                rootId,
                organizationId
            )
            if (existing !== null) return existing
            const stored = storedStatusPageSettings(tree, rootId)
            const title = stored.title
            const preferredSlug =
                stored.slug ?? `status-${rootId.replace(/-/g, '').slice(0, 12)}`
            let page = yield* repository.ensureStatusPageForRoot({
                organizationId,
                rootGroupId: rootId,
                slug: preferredSlug,
                title,
            })
            if (page === null) {
                const fallbackSlug = `status-${rootId.replace(/-/g, '').slice(0, 12)}`
                page = yield* repository.ensureStatusPageForRoot({
                    organizationId,
                    rootGroupId: rootId,
                    slug: fallbackSlug,
                    title,
                })
            }
            if (page === null) {
                return yield* new StatusDomainPageUnavailableError({ rootId })
            }
            return page
        })
    }

    private requireDomainForRoot(input: {
        readonly rootId: string
        readonly domainId: string
    }): Effect.Effect<
        DomainWriteContext,
        unknown,
        ProjectReadsPort | StatusDomainRepositoryPort | DatabasePort
    > {
        return Effect.gen({ self: this }, function* () {
            const { organizationId } = yield* this.requireRoot(input.rootId)
            const repository = yield* StatusDomainRepositoryPort
            const domain = yield* repository.findDomainForRoot({
                domainId: input.domainId,
                organizationId,
                rootGroupId: input.rootId,
            })
            if (domain === null) {
                return yield* new StatusDomainNotFoundError({
                    domainId: input.domainId,
                })
            }
            return { organizationId, domain, repository }
        })
    }

    list(rootId: string): ReturnType<StatusDomainsServiceShape['list']> {
        return Effect.gen({ self: this }, function* () {
            const { organizationId } = yield* this.requireRoot(rootId)
            const repository = yield* StatusDomainRepositoryPort
            const page = yield* repository.findStatusPageByRootGroupId(
                rootId,
                organizationId
            )
            const now = this.now()
            if (page === null) {
                return { items: [], generatedAt: now.toISOString() }
            }
            const rows = yield* repository.listDomains(page.id, organizationId)
            return {
                items: rows.map((row) => toStatusDomainView(row, now)),
                generatedAt: now.toISOString(),
            }
        })
    }

    get(input: {
        readonly rootId: string
        readonly domainId: string
    }): ReturnType<StatusDomainsServiceShape['get']> {
        return Effect.gen({ self: this }, function* () {
            const { domain } = yield* this.requireDomainForRoot(input)
            return toStatusDomainView(domain, this.now())
        })
    }

    status(input: {
        readonly rootId: string
        readonly domainId: string
    }): ReturnType<StatusDomainsServiceShape['status']> {
        return this.get(input)
    }

    history(input: {
        readonly rootId: string
        readonly domainId: string
        readonly limit?: number
    }): ReturnType<StatusDomainsServiceShape['history']> {
        return Effect.gen({ self: this }, function* () {
            const { domain, repository } =
                yield* this.requireDomainForRoot(input)
            const limit = Math.min(Math.max(input.limit ?? 50, 1), 200)
            const attempts = yield* repository.listVerifications({
                domainId: domain.id,
                limit,
            })
            return {
                items: attempts.map(toVerificationAttempt),
                limit,
                generatedAt: this.now().toISOString(),
            }
        })
    }

    add(
        input: StatusDomainAddInput,
        actor: StatusDomainActor
    ): ReturnType<StatusDomainsServiceShape['add']> {
        return Effect.gen({ self: this }, function* () {
            const normalized = normalizeStatusDomainHostname(input.hostname)
            if (!normalized.ok) {
                return yield* new StatusDomainHostnameInvalidError({
                    reason: normalized.reason,
                })
            }
            const hostname = normalized.hostname
            const challengeName = statusDomainChallengeName(hostname)
            if (challengeName.length > 253) {
                return yield* new StatusDomainHostnameInvalidError({
                    reason: 'Hostname is too long to form the ownership challenge name.',
                })
            }
            const { tree, organizationId } = yield* this.requireRoot(
                input.rootId
            )
            const page = yield* this.requirePageForRoot(
                input.rootId,
                tree,
                organizationId
            )
            const repository = yield* StatusDomainRepositoryPort
            const existing = yield* repository.findDomainByHostname(hostname)
            if (existing !== null) {
                return yield* new StatusDomainHostnameTakenError({ hostname })
            }
            const challengeToken = statusDomainChallengeToken(
                input.challengeType,
                this.token()
            )
            const record = yield* repository.insertDomain({
                organizationId,
                statusPageId: page.id,
                hostname,
                challengeType: input.challengeType,
                challengeName,
                challengeToken,
                createdBy: actor.userId,
            })
            if (record === null) {
                return yield* new StatusDomainHostnameTakenError({ hostname })
            }
            yield* this.recordAudit(actor, {
                action: 'status-domain.add',
                resourceId: record.id,
                hostname,
                summary: `Connected custom domain ${hostname}`,
                method: 'POST',
                path: '/status-domains/add',
                changedKeys: ['hostname', 'challengeType'],
                status: 200,
            })
            return toStatusDomainView(record, this.now())
        })
    }

    remove(
        input: { readonly rootId: string; readonly domainId: string },
        actor: StatusDomainActor
    ): ReturnType<StatusDomainsServiceShape['remove']> {
        return Effect.gen({ self: this }, function* () {
            const { domain, organizationId, repository } =
                yield* this.requireDomainForRoot(input)
            const deleted = yield* repository.deleteDomain({
                domainId: domain.id,
                organizationId,
                statusPageId: domain.statusPageId,
                expectedRowVersion: domain.rowVersion,
            })
            if (!deleted) {
                return yield* new StatusDomainStaleError({
                    domainId: domain.id,
                })
            }
            yield* this.recordAudit(actor, {
                action: 'status-domain.remove',
                resourceId: domain.id,
                hostname: domain.hostname,
                summary: `Disconnected custom domain ${domain.hostname}`,
                method: 'DELETE',
                path: `/status-domains/${domain.id}`,
                changedKeys: ['domainId'],
                status: 200,
            })
            return { removed: true as const, domainId: domain.id }
        })
    }

    verify(
        input: { readonly rootId: string; readonly domainId: string },
        actor: StatusDomainActor
    ): ReturnType<StatusDomainsServiceShape['verify']> {
        return Effect.gen({ self: this }, function* () {
            const { domain, organizationId, repository } =
                yield* this.requireDomainForRoot(input)
            const resolver = yield* DomainResolverPort
            const now = this.now()
            const lookup: DomainResolverLookup =
                domain.challengeType === 'cname'
                    ? yield* resolver.resolveCname(domain.challengeName)
                    : yield* resolver.resolveTxt(domain.challengeName)
            const manualPath = manualDnsPath(domain)

            let outcome:
                'verified' | 'mismatch' | 'record_missing' | 'dns_unavailable'
            let dependency: string | null
            let error: string | null
            let reason = ''
            if (!lookup.ok) {
                outcome = 'dns_unavailable'
                dependency = 'dns-resolver'
                reason = lookup.reason
                error = boundStatusDomainError(
                    `dns_unavailable: ${lookup.reason}`
                )
            } else if (lookup.values.length === 0) {
                outcome = 'record_missing'
                dependency = 'dns'
                reason = `no ${domain.challengeType === 'cname' ? 'CNAME' : 'TXT'} record found at ${domain.challengeName}`
                error = boundStatusDomainError(`record_missing: ${reason}`)
            } else if (
                !lookup.values.some((value) =>
                    challengeValueMatches(
                        domain.challengeType,
                        domain.challengeToken,
                        value
                    )
                )
            ) {
                outcome = 'mismatch'
                dependency = 'dns'
                reason = `${domain.challengeName} does not carry the expected challenge value`
                error = boundStatusDomainError(`record_mismatch: ${reason}`)
            } else {
                outcome = 'verified'
                dependency = null
                error = null
            }

            const patch: StatusDomainPatch =
                outcome === 'verified'
                    ? {
                          verificationStatus: 'verified',
                          lastVerifiedAt: now,
                          verificationError: null,
                          updatedBy: actor.userId,
                      }
                    : {
                          verificationStatus: 'failed',
                          verificationError: boundStatusDomainError(
                              error ?? 'verification failed'
                          ),
                          updatedBy: actor.userId,
                      }
            const recorded = yield* repository.recordVerification({
                domainId: domain.id,
                organizationId,
                statusPageId: domain.statusPageId,
                expectedRowVersion: domain.rowVersion,
                patch,
                attempt: {
                    domainId: domain.id,
                    checkedAt: now,
                    outcome,
                    dependency,
                    error,
                    detail: {
                        challengeType: domain.challengeType,
                        challengeName: domain.challengeName,
                        observedCount: lookup.ok ? lookup.values.length : 0,
                    },
                    checkedBy: actor.userId,
                },
            })
            if (recorded === null) {
                return yield* new StatusDomainStaleError({
                    domainId: domain.id,
                })
            }

            if (outcome === 'verified') {
                yield* this.recordAudit(actor, {
                    action: 'status-domain.verify',
                    resourceId: domain.id,
                    hostname: domain.hostname,
                    summary: `Verified DNS ownership for ${domain.hostname}`,
                    method: 'POST',
                    path: `/status-domains/${domain.id}/verify`,
                    changedKeys: ['verificationStatus', 'lastVerifiedAt'],
                    status: 200,
                })
                return {
                    domain: toStatusDomainView(recorded.domain, now),
                    attempt: toVerificationAttempt(recorded.attempt),
                }
            }

            yield* this.recordAudit(actor, {
                action: 'status-domain.verify',
                resourceId: domain.id,
                hostname: domain.hostname,
                summary: `DNS ownership verification failed for ${domain.hostname}: ${outcome}`,
                method: 'POST',
                path: `/status-domains/${domain.id}/verify`,
                changedKeys: ['verificationStatus'],
                status: 200,
            })

            if (outcome === 'dns_unavailable') {
                return yield* new StatusDomainDnsUnavailableError({
                    hostname: domain.hostname,
                    dependency: 'dns-resolver',
                    manualPath,
                    attemptId: recorded.attempt.id,
                    reason: boundStatusDomainError(reason, 500),
                })
            }
            return yield* new StatusDomainRecordRefusedError({
                code:
                    outcome === 'mismatch'
                        ? 'record_mismatch'
                        : 'record_missing',
                hostname: domain.hostname,
                dependency: 'dns',
                manualPath,
                attemptId: recorded.attempt.id,
                reason: boundStatusDomainError(reason, 500),
            })
        })
    }

    requestCertificate(
        input: { readonly rootId: string; readonly domainId: string },
        actor: StatusDomainActor
    ): ReturnType<StatusDomainsServiceShape['requestCertificate']> {
        return Effect.gen({ self: this }, function* () {
            const { domain, organizationId, repository } =
                yield* this.requireDomainForRoot(input)
            if (domain.verificationStatus !== 'verified') {
                return yield* new StatusDomainNotVerifiedError({
                    hostname: domain.hostname,
                    manualPath: `Verify DNS ownership for ${domain.hostname} first, then request a certificate.`,
                })
            }
            const now = this.now()
            const requested = yield* repository.updateDomain({
                domainId: domain.id,
                organizationId,
                statusPageId: domain.statusPageId,
                expectedRowVersion: domain.rowVersion,
                patch: {
                    tlsStatus: 'requested',
                    tlsRequestedAt: domain.tlsRequestedAt ?? now,
                    tlsLastError: null,
                    updatedBy: actor.userId,
                },
            })
            if (requested === null) {
                return yield* new StatusDomainStaleError({
                    domainId: domain.id,
                })
            }

            const solverOption = yield* Effect.serviceOption(
                AcmeCertificateSolverPort
            )
            let result: AcmeCertificateSolverResult
            if (Option.isNone(solverOption)) {
                result = {
                    status: 'unavailable',
                    dependency: ACME_SOLVER_DEPENDENCY,
                    manualPath: ACME_SOLVER_MANUAL_PATH,
                }
            } else {
                result = yield* solverOption.value
                    .requestCertificate({
                        domainId: domain.id,
                        hostname: domain.hostname,
                        challengeName: domain.challengeName,
                        challengeToken: domain.challengeToken,
                    })
                    .pipe(
                        Effect.catch((error) =>
                            Effect.succeed<AcmeCertificateSolverResult>({
                                status: 'failed',
                                detail: boundStatusDomainError(
                                    error instanceof Error
                                        ? error.message
                                        : 'ACME solver call failed',
                                    500
                                ),
                            })
                        )
                    )
            }

            const finishFailure = (patch: StatusDomainPatch) =>
                repository.updateDomain({
                    domainId: domain.id,
                    organizationId,
                    statusPageId: domain.statusPageId,
                    expectedRowVersion: requested.rowVersion,
                    patch: { ...patch, updatedBy: actor.userId },
                })

            if (result.status === 'unavailable') {
                const dependency = boundStatusDomainError(
                    result.dependency,
                    120
                )
                const manualPath = boundStatusDomainError(
                    result.manualPath,
                    500
                )
                const failed = yield* finishFailure({
                    tlsStatus: 'failed',
                    tlsLastError: boundStatusDomainError(
                        `acme_solver_unavailable: ${dependency}; manual path: ${manualPath}`
                    ),
                })
                if (failed === null) {
                    return yield* new StatusDomainStaleError({
                        domainId: domain.id,
                    })
                }
                yield* this.recordAudit(actor, {
                    action: 'status-domain.certificate.request',
                    resourceId: domain.id,
                    hostname: domain.hostname,
                    summary: `Certificate request refused for ${domain.hostname}: acme_solver_unavailable`,
                    method: 'POST',
                    path: `/status-domains/${domain.id}/certificate/request`,
                    changedKeys: ['tlsStatus'],
                    status: 424,
                })
                return yield* new StatusDomainAcmeSolverUnavailableError({
                    hostname: domain.hostname,
                    dependency,
                    manualPath,
                })
            }

            if (result.status === 'failed') {
                const reason = boundStatusDomainError(result.detail, 500)
                const failed = yield* finishFailure({
                    tlsStatus: 'failed',
                    tlsLastError: boundStatusDomainError(
                        `certificate_failed: ${reason}`
                    ),
                })
                if (failed === null) {
                    return yield* new StatusDomainStaleError({
                        domainId: domain.id,
                    })
                }
                yield* this.recordAudit(actor, {
                    action: 'status-domain.certificate.request',
                    resourceId: domain.id,
                    hostname: domain.hostname,
                    summary: `Certificate request failed for ${domain.hostname}: certificate_failed`,
                    method: 'POST',
                    path: `/status-domains/${domain.id}/certificate/request`,
                    changedKeys: ['tlsStatus'],
                    status: 502,
                })
                return yield* new StatusDomainCertificateFailedError({
                    hostname: domain.hostname,
                    dependency: ACME_SOLVER_DEPENDENCY,
                    manualPath: ACME_SOLVER_MANUAL_PATH,
                    reason,
                })
            }

            if (result.status === 'pending') {
                const detail =
                    result.detail === null
                        ? null
                        : boundStatusDomainError(result.detail, 1000)
                const pending = yield* finishFailure({
                    tlsStatus: 'pending',
                    tlsLastError: detail,
                })
                if (pending === null) {
                    return yield* new StatusDomainStaleError({
                        domainId: domain.id,
                    })
                }
                yield* this.recordAudit(actor, {
                    action: 'status-domain.certificate.request',
                    resourceId: domain.id,
                    hostname: domain.hostname,
                    summary: `Certificate request pending for ${domain.hostname}`,
                    method: 'POST',
                    path: `/status-domains/${domain.id}/certificate/request`,
                    changedKeys: ['tlsStatus'],
                    status: 200,
                })
                return toStatusDomainView(pending, now)
            }

            const validation: CertificateValidation =
                'certificatePem' in result
                    ? parseStatusDomainCertificatePem(
                          result.certificatePem,
                          domain.hostname,
                          now
                      )
                    : validateStatusDomainCertificateMetadata(
                          result.certificate,
                          domain.hostname,
                          now
                      )
            if (!validation.ok) {
                const failed = yield* finishFailure({
                    tlsStatus: 'failed',
                    tlsLastError: boundStatusDomainError(
                        `${validation.code}: ${validation.reason}`
                    ),
                })
                if (failed === null) {
                    return yield* new StatusDomainStaleError({
                        domainId: domain.id,
                    })
                }
                yield* this.recordAudit(actor, {
                    action: 'status-domain.certificate.request',
                    resourceId: domain.id,
                    hostname: domain.hostname,
                    summary: `Certificate request rejected for ${domain.hostname}: ${validation.code}`,
                    method: 'POST',
                    path: `/status-domains/${domain.id}/certificate/request`,
                    changedKeys: ['tlsStatus'],
                    status: 400,
                })
                return yield* new StatusDomainCertificateInvalidError({
                    hostname: domain.hostname,
                    code: validation.code,
                    reason: boundStatusDomainError(validation.reason, 500),
                    manualPath: ACME_SOLVER_MANUAL_PATH,
                })
            }
            const issued = yield* finishFailure({
                ...certificatePatch(validation.metadata, now),
                tlsRequestedAt: requested.tlsRequestedAt ?? now,
            })
            if (issued === null) {
                return yield* new StatusDomainStaleError({
                    domainId: domain.id,
                })
            }
            yield* this.recordAudit(actor, {
                action: 'status-domain.certificate.request',
                resourceId: domain.id,
                hostname: domain.hostname,
                summary: `Issued TLS certificate for ${domain.hostname}`,
                method: 'POST',
                path: `/status-domains/${domain.id}/certificate/request`,
                changedKeys: ['tlsStatus'],
                status: 200,
            })
            return toStatusDomainView(issued, now)
        })
    }

    installCertificate(
        input: {
            readonly rootId: string
            readonly domainId: string
            readonly certificatePem: string
        },
        actor: StatusDomainActor
    ): ReturnType<StatusDomainsServiceShape['installCertificate']> {
        return Effect.gen({ self: this }, function* () {
            const { domain, organizationId, repository } =
                yield* this.requireDomainForRoot(input)
            if (domain.verificationStatus !== 'verified') {
                return yield* new StatusDomainNotVerifiedError({
                    hostname: domain.hostname,
                    manualPath: `Verify DNS ownership for ${domain.hostname} first, then install a certificate.`,
                })
            }
            const now = this.now()
            const validation = parseStatusDomainCertificatePem(
                input.certificatePem,
                domain.hostname,
                now
            )
            if (!validation.ok) {
                const failed = yield* repository.updateDomain({
                    domainId: domain.id,
                    organizationId,
                    statusPageId: domain.statusPageId,
                    expectedRowVersion: domain.rowVersion,
                    patch: {
                        tlsStatus: 'failed',
                        tlsLastError: boundStatusDomainError(
                            `${validation.code}: ${validation.reason}`
                        ),
                        updatedBy: actor.userId,
                    },
                })
                if (failed === null) {
                    return yield* new StatusDomainStaleError({
                        domainId: domain.id,
                    })
                }
                yield* this.recordAudit(actor, {
                    action: 'status-domain.certificate.install',
                    resourceId: domain.id,
                    hostname: domain.hostname,
                    summary: `Manual certificate rejected for ${domain.hostname}: ${validation.code}`,
                    method: 'POST',
                    path: `/status-domains/${domain.id}/certificate/install`,
                    changedKeys: ['tlsStatus'],
                    status: 400,
                })
                return yield* new StatusDomainCertificateInvalidError({
                    hostname: domain.hostname,
                    code: validation.code,
                    reason: boundStatusDomainError(validation.reason, 500),
                    manualPath: MANUAL_CERTIFICATE_MANUAL_PATH,
                })
            }
            const updated = yield* repository.updateDomain({
                domainId: domain.id,
                organizationId,
                statusPageId: domain.statusPageId,
                expectedRowVersion: domain.rowVersion,
                patch: {
                    ...certificatePatch(validation.metadata, now),
                    tlsRequestedAt: domain.tlsRequestedAt ?? now,
                    updatedBy: actor.userId,
                },
            })
            if (updated === null) {
                return yield* new StatusDomainStaleError({
                    domainId: domain.id,
                })
            }
            yield* this.recordAudit(actor, {
                action: 'status-domain.certificate.install',
                resourceId: domain.id,
                hostname: domain.hostname,
                summary: `Installed manual TLS certificate for ${domain.hostname}`,
                method: 'POST',
                path: `/status-domains/${domain.id}/certificate/install`,
                changedKeys: ['tlsStatus', 'certificate'],
                status: 200,
            })
            return toStatusDomainView(updated, now)
        })
    }
}

export class StatusDomainsService extends Context.Service<
    StatusDomainsService,
    StatusDomainsServiceShape
>()('bff/StatusDomainsService') {
    static readonly live = StatusDomainsServiceImpl
}
