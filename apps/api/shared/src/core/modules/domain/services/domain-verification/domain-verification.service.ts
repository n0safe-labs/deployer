import { randomBytes } from 'crypto'
import * as dns from 'dns/promises'

import { Context, Effect } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { DatabasePort, type StorageFailure } from '../../../database/storage'
import {
    ProjectDomainNotFoundError,
    VerificationAttemptError,
} from '../../errors'

import type {
    VerificationInstructions,
    VerifyDomainResult,
} from '../../interfaces'
import type { ProjectDomainRepositoryShape } from '../../repositories/project-domain.repository'

/** Sweep often enough that a propagated record verifies within ~2 minutes. Per-row backoff is applied in the sweep. */
const AUTO_VERIFICATION_INTERVAL = '1 minute'
/** A missing record may appear at any moment (propagation): retry every sweep. */
const PENDING_RETRY_MS = 30_000
/** A negative is retried too (rate-limited, not exponential), until the attempt cap, so a late fix needs no click. */
const FAILED_RETRY_MS = 60_000
/**
 * A definitive miss is retried, but not forever: after this many the sweep stops asking DNS and the
 * row stays `failed` (the status that means "needs attention") until an operator fixes the record
 * and retries by hand.
 */
const MAX_VERIFICATION_ATTEMPTS = 20

export type DomainVerificationServiceShape = ServiceLifecycleShape & {
    /** `deployer-verify-{random}-{domain}`: the domain is in the token so a token cannot be reused for another one. Pure. */
    readonly generateVerificationToken: (registeredDomain: string) => string
    /** The ONE canonical DNS record the owner must add. Pure. */
    readonly getVerificationInstructions: (
        domain: string,
        token: string
    ) => VerificationInstructions
    /** Check the domain's DNS record and record the outcome. A missing or wrong record is `success: false`, not a failure. */
    readonly verifyProjectDomain: (
        projectId: string,
        domainId: string
    ) => Effect.Effect<
        VerifyDomainResult,
        ProjectDomainNotFoundError | VerificationAttemptError | StorageFailure,
        DatabasePort
    >
    readonly getPendingDomainsCount: (
        projectId: string
    ) => Effect.Effect<number, StorageFailure, DatabasePort>
    /** Reset to pending, then verify again. */
    readonly retryVerification: (
        projectId: string,
        domainId: string
    ) => Effect.Effect<
        VerifyDomainResult,
        ProjectDomainNotFoundError | VerificationAttemptError | StorageFailure,
        DatabasePort
    >
    /** One sweep over every pending domain. Never fails: a domain that errors is logged and skipped. */
    readonly autoVerifyPendingDomains: () => Effect.Effect<
        void,
        never,
        DatabasePort
    >
    /** The periodic sweep. Never completes; `serviceLifecycle` forks it and interrupts it on stop. */
    /**
     * The periodic sweep. `ServiceLifecycleShape` gives a lifecycle member an empty requirement channel, so
     * the port its repository needs is settled once where the loop is built (see the returned `run`).
     */
    readonly run: () => Effect.Effect<void>
}

const generateVerificationToken = (registeredDomain: string): string =>
    `deployer-verify-${randomBytes(16).toString('hex')}-${registeredDomain}`

/**
 * The single canonical verification record: `_deployer-verify.<domain>` TXT = token.
 *
 * CNAME verification was removed: its target named a domain the platform does not
 * own, so it could never be checked. One record, one verifier, one dialog.
 */
function getVerificationInstructions(
    domain: string,
    token: string
): VerificationInstructions {
    const recordName = `_deployer-verify.${domain}`
    return {
        method: 'txt_record',
        recordName,
        recordValue: token,
        instructions: `
Add the following TXT record to your DNS configuration:

Record Type: TXT
Name: ${recordName}
Value: ${token}
TTL: 3600 (or minimum allowed)

The record is checked automatically; you can also trigger verification manually.
      `.trim(),
    }
}

/**
 * How many definitive misses this domain has recorded.
 *
 * The count lives in `metadata.verification` — the record the sweep already writes — so it needs no
 * column, no migration and no contract field. An old row without one reads as zero.
 */
const verificationAttempts = (metadata: unknown): number => {
    const verification = (
        metadata as { verification?: { attempts?: unknown } } | null
    )?.verification
    const attempts = verification?.attempts
    return typeof attempts === 'number' && attempts > 0 ? attempts : 0
}

/** Rewrite the counter in place, keeping what the last probe saw. */
const withVerificationAttempts = (
    metadata: unknown,
    attempts: number
): Record<string, unknown> => {
    const current = (metadata ?? {}) as Record<string, unknown>
    const verification = current.verification
    return {
        ...current,
        verification: {
            ...(typeof verification === 'object' && verification !== null
                ? verification
                : {}),
            attempts,
        },
    }
}

type TxtLookup =
    | { status: 'found'; observed: string[] }
    | { status: 'missing'; observed: string[] }
    | { status: 'unknown'; observed: string[]; error: string }

/** Resolve a TXT name; injectable so a test can point a real resolver at a scripted DNS server. */
export type TxtResolver = (name: string) => Promise<string[][]>

/** A DNS lookup distinguishes "the record is absent" (definitive) from "DNS did not answer" (retry). */
const lookupTxt = (
    recordName: string,
    resolveTxt: TxtResolver
): Effect.Effect<TxtLookup> =>
    Effect.tryPromise(async () => {
        const records = await resolveTxt(recordName)
        return records.map((record) => record.join(''))
    }).pipe(
        Effect.map((observed): TxtLookup => ({ status: 'found', observed })),
        Effect.catch((failure): Effect.Effect<TxtLookup> => {
            const cause: unknown = failure.cause
            const code =
                typeof cause === 'object' && cause !== null
                    ? (cause as { code?: unknown }).code
                    : undefined
            const observed: string[] = []
            // ENOTFOUND/ENODATA mean "no such record"; timeouts and SERVFAIL mean "ask again later".
            return Effect.succeed(
                code === 'ENOTFOUND' || code === 'ENODATA'
                    ? { status: 'missing', observed }
                    : {
                          status: 'unknown',
                          observed,
                          error: String(failure.cause),
                      }
            )
        })
    )

export class DomainVerificationService extends Context.Service<
    DomainVerificationService,
    DomainVerificationServiceShape
>()('shared/DomainVerificationService') {
    /**
     * Both collaborators are constructor arguments: `run` is a lifecycle member, whose channel cannot
     * name the repository nor the `DatabasePort` its queries need.
     */
    static readonly live = class DomainVerificationServiceImpl implements DomainVerificationServiceShape {
        constructor(
            private readonly projectDomains: ProjectDomainRepositoryShape,
            private readonly database: Context.Service.Shape<
                typeof DatabasePort
            >,
            private readonly resolveTxt: TxtResolver = (name) =>
                dns.resolveTxt(name)
        ) {}

        generateVerificationToken(registeredDomain: string): string {
            return generateVerificationToken(registeredDomain)
        }

        getVerificationInstructions(
            domain: string,
            token: string
        ): VerificationInstructions {
            return getVerificationInstructions(domain, token)
        }

        verifyProjectDomain(
            projectId: string,
            domainId: string
        ): ReturnType<DomainVerificationServiceShape['verifyProjectDomain']> {
            return Effect.gen({ self: this }, function* () {
                const projectDomains = this.projectDomains
                const projectDomain = yield* projectDomains.findById(domainId)
                if (projectDomain?.projectId !== projectId) {
                    return yield* new ProjectDomainNotFoundError({
                        identifier: domainId,
                    })
                }
                if (
                    projectDomain.verificationStatus === 'verified' &&
                    projectDomain.verifiedAt
                ) {
                    return {
                        success: true,
                        status: 'verified',
                        message: 'Domain is already verified',
                        verifiedAt: projectDomain.verifiedAt,
                    } satisfies VerifyDomainResult
                }

                const recordName = `_deployer-verify.${projectDomain.domain}`
                const lookup = yield* lookupTxt(recordName, this.resolveTxt)
                const verified =
                    lookup.status === 'found' &&
                    lookup.observed.includes(projectDomain.verificationToken)

                const now = new Date()
                // Only a definitive answer counts: an unanswered lookup proves nothing, and a
                // success is not a miss.
                const priorAttempts = verificationAttempts(
                    projectDomain.metadata
                )
                const attempts =
                    !verified && lookup.status !== 'unknown'
                        ? priorAttempts + 1
                        : priorAttempts
                const capped = attempts >= MAX_VERIFICATION_ATTEMPTS
                // "What we saw" is kept on the row so the UI can explain a miss without another DNS call.
                const metadata = {
                    ...(projectDomain.metadata ?? {}),
                    verification: {
                        checkedAt: now.toISOString(),
                        status: lookup.status,
                        observed: lookup.observed,
                        attempts,
                        ...(lookup.status === 'unknown'
                            ? { error: lookup.error }
                            : {}),
                    },
                }
                // Recording the outcome is the only step that can fail here: it is the attempt that failed.
                const record = (
                    patch: Parameters<typeof projectDomains.update>[1]
                ) =>
                    projectDomains
                        .update(domainId, {
                            ...patch,
                            metadata,
                            dnsRecordChecked: true,
                            lastVerificationAttempt: now,
                            updatedAt: now,
                        })
                        .pipe(
                            Effect.mapError(
                                (error) =>
                                    new VerificationAttemptError({
                                        domainId,
                                        reason: error.message,
                                        cause: error,
                                    })
                            )
                        )

                if (verified) {
                    yield* record({
                        verificationStatus: 'verified',
                        verifiedAt: now,
                    })
                    yield* Effect.logInfo(
                        `Domain verified successfully: ${projectDomain.domain}`
                    )
                    return {
                        success: true,
                        status: 'verified',
                        message: 'Domain verified successfully',
                        verifiedAt: now,
                    } satisfies VerifyDomainResult
                }

                const seen =
                    lookup.observed.length > 0
                        ? lookup.observed.join(', ')
                        : 'no TXT record'

                // A lookup that did not answer proves nothing: keep the domain pending and retry.
                if (lookup.status === 'unknown') {
                    yield* record({ verificationStatus: 'pending' })
                    return {
                        success: false,
                        status: 'pending',
                        message:
                            'DNS lookup failed; verification will be retried',
                        error: {
                            code: 'DNS_LOOKUP_FAILED',
                            details: `Could not read ${recordName}: ${lookup.error}. We will retry automatically.`,
                        },
                    } satisfies VerifyDomainResult
                }

                yield* record({ verificationStatus: 'failed' })
                return {
                    success: false,
                    status: 'failed',
                    message: capped
                        ? `Automatic verification paused after ${String(attempts)} attempts`
                        : 'DNS record not found or token mismatch',
                    error: {
                        code: 'DNS_VERIFICATION_FAILED',
                        details: capped
                            ? `Expected TXT ${recordName} to contain "${projectDomain.verificationToken}". We saw: ${seen}. Automatic verification is paused after ${String(attempts)} attempts: fix the DNS record, then verify again.`
                            : `Expected TXT ${recordName} to contain "${projectDomain.verificationToken}". We saw: ${seen}. DNS changes can take up to 48 hours to propagate; verification is retried automatically.`,
                    },
                } satisfies VerifyDomainResult
            })
        }

        getPendingDomainsCount(
            projectId: string
        ): ReturnType<
            DomainVerificationServiceShape['getPendingDomainsCount']
        > {
            return this.projectDomains
                .findByProjectId(projectId)
                .pipe(
                    Effect.map(
                        (domains) =>
                            domains.filter(
                                (d) => d.verificationStatus === 'pending'
                            ).length
                    )
                )
        }

        retryVerification(
            projectId: string,
            domainId: string
        ): ReturnType<DomainVerificationServiceShape['retryVerification']> {
            return Effect.gen({ self: this }, function* () {
                const existing = yield* this.projectDomains.findById(domainId)
                yield* this.projectDomains.update(domainId, {
                    verificationStatus: 'pending',
                    // A manual retry re-arms the sweep: the cap bounds one unattended streak.
                    ...(existing
                        ? {
                              metadata: withVerificationAttempts(
                                  existing.metadata,
                                  0
                              ),
                          }
                        : {}),
                    updatedAt: new Date(),
                })
                return yield* this.verifyProjectDomain(projectId, domainId)
            })
        }

        autoVerifyPendingDomains(): ReturnType<
            DomainVerificationServiceShape['autoVerifyPendingDomains']
        > {
            return Effect.gen({ self: this }, function* () {
                const candidates = yield* this.projectDomains.findPending()
                const now = Date.now()
                // `findPending` returns pending AND failed rows; back off per row instead of skipping failed forever.
                const pending = candidates.filter((domain) => {
                    // The cap is what stops the sweep: a capped row is a `failed` row an operator
                    // must fix (or retry by hand), not a domain we keep asking DNS about forever.
                    if (
                        verificationAttempts(domain.metadata) >=
                        MAX_VERIFICATION_ATTEMPTS
                    )
                        return false
                    const last = domain.lastVerificationAttempt?.getTime()
                    if (last === undefined) return true
                    const interval =
                        domain.verificationStatus === 'failed'
                            ? FAILED_RETRY_MS
                            : PENDING_RETRY_MS
                    return now - last >= interval
                })
                if (pending.length === 0) {
                    yield* Effect.logDebug(
                        `Auto-verification idle: 0 due domains (of ${String(candidates.length)} pending)`
                    )
                    return
                }
                yield* Effect.logInfo(
                    `Auto-verification: ${String(pending.length)} due domains to verify (of ${String(candidates.length)} pending)`
                )
                let verified = 0
                let failed = 0
                let errors = 0
                yield* Effect.forEach(pending, (domain) =>
                    this.verifyProjectDomain(domain.projectId, domain.id).pipe(
                        Effect.tap((result) => {
                            if (result.success) {
                                verified += 1
                                return Effect.logInfo(
                                    `Auto-verified domain: ${domain.domain}`
                                )
                            }
                            failed += 1
                            return Effect.logDebug(
                                `Auto-verification failed for ${domain.domain}: ${result.message}`
                            )
                        }),
                        Effect.catch((error) => {
                            errors += 1
                            return Effect.logError(
                                `Auto-verification error for domain ${domain.domain}: ${error.message}`
                            )
                        })
                    )
                )
                yield* Effect.logDebug(
                    `Auto-verification completed: ${String(verified)} verified, ${String(failed)} failed, ${String(errors)} errors`
                )
            }).pipe(
                Effect.catch((error) =>
                    Effect.logError(
                        `Auto-verification job failed: ${error.message}`
                    )
                )
            )
        }

        // First sweep after one interval, like the timer this replaces, so a boot does not hit DNS for every pending domain.
        // The lifecycle member cannot carry a requirement, so the sweep's port is settled here, once.
        run(): Effect.Effect<void> {
            return Effect.provideService(
                Effect.forever(
                    Effect.andThen(
                        Effect.sleep(AUTO_VERIFICATION_INTERVAL),
                        this.autoVerifyPendingDomains()
                    )
                ),
                DatabasePort,
                this.database
            )
        }
    }
}
