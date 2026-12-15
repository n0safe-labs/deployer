/**
 * Automatic certificate renewal sweep: on a cadence, renew active ACME certificates that fall
 * inside the configured `renewBeforeDays` window. Attempts are real `CertificateIssuanceService`
 * runs (trigger `auto`), one host at a time so DNS and ACME rate limits are respected.
 */
import { Logger } from '@nestjs/common'
import { Effect, Schedule } from 'effect'

import type { EffectHostShape } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    CustomCertificateService,
    type TlsCertificateView,
} from '@deployer/shared/core/modules/domain/certificates/custom-certificate.service'
import { TlsSettingsService } from '@deployer/shared/core/modules/platform-ingress/services/tls-policy/tls-settings.service'

import { describeFailure, recover } from '@deployer/shared/core/utils/effects'

import {
    CertificateIssuanceService,
    type CertificateIssuancePorts,
} from './certificate-issuance.service'
import { CertificateRenewalAttemptRepository } from './certificate-renewal-attempt.repository'

export const CERTIFICATE_RENEWAL_SWEEP = Symbol(
    'fleet:certificate-renewal-sweep'
)

/** Six hours: Let's Encrypt renews around 30 days out, so host granularity is plenty. */
export const CERTIFICATE_RENEWAL_INTERVAL_MS = 6 * 60 * 60 * 1000

/** A running attempt older than this is treated as abandoned by a dead process. */
export const STALE_RENEWAL_ATTEMPT_MS = 15 * 60 * 1000

const STARTUP_DELAY_MS = 30_000

export type CertificateRenewalTarget = {
    readonly host: string
    readonly wildcard: boolean
}

export type CertificateRenewalSweepPorts =
    | TlsSettingsService
    | CustomCertificateService
    | CertificateRenewalAttemptRepository
    | CertificateIssuanceService
    | CertificateIssuancePorts
    | DatabasePort

/** One target per host; a wildcard certificate is renewed as a wildcard order. */
export function planRenewalTargets(
    candidates: readonly Pick<TlsCertificateView, 'host' | 'domains'>[]
): CertificateRenewalTarget[] {
    const byHost = new Map<string, CertificateRenewalTarget>()
    for (const candidate of candidates) {
        const host = candidate.host.trim().toLowerCase()
        if (host === '') continue
        const wildcard = candidate.domains.some((domain) =>
            domain.trim().toLowerCase().startsWith('*.')
        )
        const existing = byHost.get(host)
        if (existing === undefined) {
            byHost.set(host, { host, wildcard })
        } else if (wildcard && !existing.wildcard) {
            byHost.set(host, { host, wildcard: true })
        }
    }
    return [...byHost.values()]
}

/** One pass of the renewal sweep. Never fails: every refusal is logged and the next host runs. */
export function runRenewalSweep(
    now: () => Date = () => new Date()
): Effect.Effect<void, never, CertificateRenewalSweepPorts> {
    return Effect.gen(function* () {
        const settingsService = yield* TlsSettingsService
        const settings = yield* settingsService
            .read()
            .pipe(
                Effect.catch((error) =>
                    Effect.logWarning(
                        `Certificate renewal sweep could not read TLS settings: ${describeFailure(error)}`
                    ).pipe(Effect.as(null))
                )
            )
        if (settings === null || !settings.acme.autoRenewEnabled) return

        const current = now()
        const repository = yield* CertificateRenewalAttemptRepository
        yield* repository
            .failStale(current, STALE_RENEWAL_ATTEMPT_MS)
            .pipe(
                Effect.catch((error) =>
                    Effect.logWarning(
                        `Certificate renewal sweep could not mark stale attempts: ${describeFailure(error)}`
                    )
                )
            )

        const certificates = yield* CustomCertificateService
        const candidates = yield* certificates
            .listRenewalCandidates({
                withinDays: settings.acme.renewBeforeDays,
                now: current,
            })
            .pipe(
                Effect.catch((error) =>
                    Effect.logWarning(
                        `Certificate renewal sweep could not list renewal candidates: ${describeFailure(error)}`
                    ).pipe(Effect.as([] as TlsCertificateView[]))
                )
            )

        const issuance = yield* CertificateIssuanceService
        for (const target of planRenewalTargets(candidates)) {
            yield* issuance
                .issue(
                    { domain: target.host, wildcard: target.wildcard },
                    { trigger: 'auto', createdBy: null }
                )
                .pipe(
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `Certificate auto-renewal for ${target.host} refused: ${describeFailure(error)}`
                        )
                    )
                )
        }
    }).pipe(
        Effect.catch((error) =>
            Effect.logError(
                `Certificate renewal sweep failed: ${describeFailure(error)}`
            )
        )
    )
}

/**
 * One fiber on the app's `EffectHost`; stopping it interrupts the loop and awaits it. The startup
 * delay keeps the first sweep off the boot path, after the module's context is populated.
 */
export function startCertificateRenewalSweep(
    host: EffectHostShape,
    intervalMs: number = CERTIFICATE_RENEWAL_INTERVAL_MS,
    initialDelayMs: number = STARTUP_DELAY_MS
) {
    const logger = new Logger('CertificateRenewalSweep')
    const stop = host.fork(
        'fleet/certificate-renewal-sweep',
        Effect.sleep(initialDelayMs).pipe(
            Effect.andThen(
                Effect.repeat(
                    recover(runRenewalSweep(), (error) =>
                        Effect.sync(() => {
                            logger.warn(
                                `Certificate renewal sweep failed: ${describeFailure(error)}`
                            )
                        })
                    ),
                    Schedule.spaced(intervalMs)
                )
            )
        )
    )

    return {
        async onApplicationShutdown(): Promise<void> {
            await stop()
        },
    }
}
