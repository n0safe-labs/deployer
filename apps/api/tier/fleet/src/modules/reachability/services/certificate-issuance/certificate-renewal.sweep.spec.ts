import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { EffectHostShape } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    CustomCertificateService,
    type TlsCertificateView,
} from '@deployer/shared/core/modules/domain/certificates/custom-certificate.service'
import { TlsSettingsService } from '@deployer/shared/core/modules/platform-ingress/services/tls-policy/tls-settings.service'

import { CertificateIssuanceRefused } from '../../reachability.errors'

import { CertificateIssuanceService } from './certificate-issuance.service'
import { CertificateRenewalAttemptRepository } from './certificate-renewal-attempt.repository'
import {
    STALE_RENEWAL_ATTEMPT_MS,
    planRenewalTargets,
    runRenewalSweep,
    startCertificateRenewalSweep,
} from './certificate-renewal.sweep'

const NOW = new Date('2026-12-15T10:00:00.000Z')

function candidate(
    host: string,
    domains: string[]
): Pick<TlsCertificateView, 'host' | 'domains'> {
    return { host, domains }
}

function settingsView(autoRenewEnabled: boolean, renewBeforeDays = 30) {
    return {
        policy: {
            minVersion: '1.2',
            cipherSuites: [],
            hsts: {
                enabled: true,
                maxAgeSeconds: 31536000,
                includeSubdomains: true,
                preload: false,
            },
            httpsRedirect: true,
        },
        acme: {
            email: 'ops@sebille.net',
            ca: 'letsencrypt',
            caDirectoryUrl: 'https://ca.test/directory',
            challenge: 'dns-01',
            dnsProviderId: 'cf1',
            autoRenewEnabled,
            renewBeforeDays,
        },
        rowVersion: 1,
        updatedAt: NOW.toISOString(),
        updatedBy: null,
        acmeAccountUrl: null,
    }
}

async function runSweep(options: {
    readonly autoRenewEnabled?: boolean
    readonly candidates?: readonly Pick<
        TlsCertificateView,
        'host' | 'domains'
    >[]
    readonly settingsError?: boolean
    readonly issue?: (
        input: { domain: string; wildcard?: boolean },
        options?: { trigger?: 'manual' | 'auto'; createdBy?: string | null }
    ) => Effect.Effect<unknown, unknown>
}) {
    const failStale = vi.fn(() => Effect.void)
    const listRenewalCandidates = vi.fn(() =>
        Effect.succeed([...(options.candidates ?? [])] as never)
    )
    const issue = vi.fn(
        options.issue ??
            (() => Effect.succeed({ attempt: {}, certificate: null } as never))
    )
    const settings = {
        read: options.settingsError
            ? vi.fn(() => Effect.fail(new Error('db down')))
            : vi.fn(() =>
                  Effect.succeed(
                      settingsView(options.autoRenewEnabled ?? true) as never
                  )
              ),
    }
    const repository = { failStale }
    const custom = { listRenewalCandidates }
    const issuance = { issue }
    const effect = runRenewalSweep(() => NOW).pipe(
        Effect.provideService(TlsSettingsService, settings as never),
        Effect.provideService(
            CertificateRenewalAttemptRepository,
            repository as never
        ),
        Effect.provideService(CustomCertificateService, custom as never),
        Effect.provideService(CertificateIssuanceService, issuance as never),
        Effect.provideService(DatabasePort, {} as never)
    ) as unknown as Effect.Effect<void>
    await Effect.runPromise(effect)
    return { failStale, listRenewalCandidates, issue, settings }
}

describe('certificate renewal sweep', () => {
    it('dedupes candidates by host and flags wildcard certificates', () => {
        expect(
            planRenewalTargets([
                candidate('Example.COM', ['example.com', '*.example.com']),
                candidate('example.com', ['example.com']),
                candidate('foo.com', ['foo.com']),
                candidate('bar.com', ['bar.com']),
                candidate('bar.com', ['bar.com', '*.bar.com']),
            ])
        ).toEqual([
            { host: 'example.com', wildcard: true },
            { host: 'foo.com', wildcard: false },
            { host: 'bar.com', wildcard: true },
        ])
    })

    it('does nothing when auto-renewal is disabled', async () => {
        const h = await runSweep({
            autoRenewEnabled: false,
            candidates: [candidate('example.com', ['example.com'])],
        })
        expect(h.listRenewalCandidates).not.toHaveBeenCalled()
        expect(h.issue).not.toHaveBeenCalled()
        expect(h.failStale).not.toHaveBeenCalled()
    })

    it('marks stale attempts, lists due certificates and issues one auto attempt per host', async () => {
        const refused = new CertificateIssuanceRefused({
            code: 'traefik_unavailable',
            dependency: 'Traefik',
            detail: 'volume missing',
            attemptId: 'attempt-1',
        })
        const h = await runSweep({
            candidates: [
                candidate('Example.COM', ['example.com', '*.example.com']),
                candidate('example.com', ['example.com']),
                candidate('foo.com', ['foo.com']),
            ],
            issue: (input) =>
                input.domain === 'example.com'
                    ? Effect.fail(refused)
                    : Effect.succeed({ attempt: {}, certificate: null }),
        })
        expect(h.failStale).toHaveBeenCalledWith(NOW, STALE_RENEWAL_ATTEMPT_MS)
        expect(h.listRenewalCandidates).toHaveBeenCalledWith({
            withinDays: 30,
            now: NOW,
        })
        expect(h.issue).toHaveBeenCalledTimes(2)
        expect(h.issue).toHaveBeenNthCalledWith(
            1,
            { domain: 'example.com', wildcard: true },
            { trigger: 'auto', createdBy: null }
        )
        expect(h.issue).toHaveBeenNthCalledWith(
            2,
            { domain: 'foo.com', wildcard: false },
            { trigger: 'auto', createdBy: null }
        )
    })

    it('survives a TLS settings read failure without throwing', async () => {
        const h = await runSweep({ settingsError: true })
        expect(h.settings.read).toHaveBeenCalledTimes(1)
        expect(h.listRenewalCandidates).not.toHaveBeenCalled()
        expect(h.issue).not.toHaveBeenCalled()
    })

    it('forks a labelled loop on the host and stops it on shutdown', async () => {
        const forks: { label: string; effect: unknown }[] = []
        const stop = vi.fn(() => Promise.resolve())
        const host = {
            fork: vi.fn((label: string, effect: unknown) => {
                forks.push({ label, effect })
                return stop
            }),
        } as unknown as EffectHostShape
        const handle = startCertificateRenewalSweep(host, 1_000)
        expect(forks.map((fork) => fork.label)).toEqual([
            'fleet/certificate-renewal-sweep',
        ])
        await handle.onApplicationShutdown()
        expect(stop).toHaveBeenCalledTimes(1)
    })
})
