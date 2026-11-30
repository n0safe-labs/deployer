import { createStore, wait } from '@/mocks/store'
import { hash, hexId, rng } from '@/mocks/random'

import {
    DAY_MS,
    DEFAULT_RESOLVER,
    DEFAULT_TLS,
    ISSUER_LABEL,
    RENEW_STEPS,
    wrapPem,
    type CertChallenge,
    type CertificateRow,
    type DomainRef,
    type RenewStep,
    type ResolverSettings,
    type TlsSettings,
} from './model'

/**
 * Sample certificates for the domains the projects contract does return.
 *
 * The backend has certificates and reachability in svc-fleet (`/reachability/certificates`) but no
 * bff procedure yet, so the rows are invented, deterministically, per domain id: the same domain
 * always has the same certificate on every visit. What does not come from sample data: the list of
 * domains and whether each one is verified. A verified domain gets a certificate, a pending one
 * waits for validation, a failed one says why.
 */

// ─── Seeding ──────────────────────────────────────────────────────────────

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function fakeBody(seed: string, lines: number): string {
    const random = rng(seed)
    let body = ''
    for (let index = 0; index < lines * 64 - 2; index += 1) {
        body += BASE64[Math.floor(random() * 64)] ?? 'A'
    }
    return `${body}==`
}

const INTERMEDIATE: Record<CertificateRow['issuer'], { subject: string; issuer: string }> = {
    letsencrypt: { subject: 'C=US, O=Let’s Encrypt, CN=R11', issuer: 'C=US, O=Internet Security Research Group, CN=ISRG Root X1' },
    cloudflare: { subject: 'C=US, O=Google Trust Services, CN=WE1', issuer: 'C=US, O=Google Trust Services LLC, CN=GTS Root R4' },
    custom: { subject: 'CN=Your CA', issuer: 'CN=Your root CA' },
}

/** An openssl-style summary then the PEM blocks. The blocks are random text: this is sample data. */
export function sampleChain(domain: string, issuer: CertificateRow['issuer'], seed: string): string {
    const ca = INTERMEDIATE[issuer]
    return [
        'Certificate chain (sample data)',
        ` 0 s:CN=${domain}`,
        `   i:${ca.subject}`,
        ` 1 s:${ca.subject}`,
        `   i:${ca.issuer}`,
        '',
        wrapPem('CERTIFICATE', fakeBody(`${seed}:leaf`, 22)),
        wrapPem('CERTIFICATE', fakeBody(`${seed}:intermediate`, 18)),
    ].join('\n')
}

const iso = (now: number, days: number) => new Date(now + days * DAY_MS).toISOString()

function coversFor(domain: string, wildcard: boolean): string[] {
    return wildcard ? [domain, `*.${domain}`] : [domain]
}

export function seedCertificate(ref: DomainRef, now: number): CertificateRow {
    const random = rng(`certificate:${ref.id}`)
    const roll = random()
    const base = {
        id: ref.id,
        projectId: ref.projectId,
        projectName: ref.projectName,
        domain: ref.domain,
        ownership: ref.verification,
        renewal: null,
    }
    const challenge: CertChallenge = random() < 0.35 ? 'dns-01' : 'http-01'

    if (ref.verification === 'pending') {
        return {
            ...base,
            issuer: 'letsencrypt',
            status: 'pending',
            failureReason: null,
            covers: coversFor(ref.domain, challenge === 'dns-01'),
            validFrom: null,
            validUntil: null,
            autoRenew: true,
            challenge,
            lastRenewalAt: null,
            lastRenewalError: null,
            chain: '',
        }
    }

    if (ref.verification === 'failed') {
        return {
            ...base,
            issuer: 'letsencrypt',
            status: 'failed',
            failureReason: `Let’s Encrypt could not validate ${ref.domain}: ownership of the domain is not verified, so no challenge was started.`,
            covers: coversFor(ref.domain, false),
            validFrom: null,
            validUntil: null,
            autoRenew: true,
            challenge: 'http-01',
            lastRenewalAt: iso(now, -0.1),
            lastRenewalError: 'Ownership of the domain is not verified.',
            chain: '',
        }
    }

    const make = (
        issuer: CertificateRow['issuer'],
        left: number,
        lifetime: number,
        extra: Partial<CertificateRow> = {}
    ): CertificateRow => ({
        ...base,
        issuer,
        status: left < 0 ? 'expired' : 'issued',
        failureReason: null,
        covers: coversFor(ref.domain, issuer === 'cloudflare' || issuer === 'custom' || challenge === 'dns-01'),
        validFrom: iso(now, left - lifetime),
        validUntil: iso(now, left),
        autoRenew: issuer !== 'custom',
        challenge: issuer === 'custom' ? null : challenge,
        lastRenewalAt: issuer === 'custom' ? null : iso(now, left - lifetime + 60 + random() * 2),
        lastRenewalError: null,
        chain: sampleChain(ref.domain, issuer, ref.id),
        ...extra,
    })

    if (roll < 0.16) {
        // Renewal keeps failing: the certificate is still valid and close to the edge.
        return make('letsencrypt', 4 + Math.floor(random() * 8), 90, {
            lastRenewalAt: iso(now, -0.2),
            lastRenewalError:
                challenge === 'dns-01'
                    ? 'The _acme-challenge TXT record was not found. Check the DNS account token and try again.'
                    : `The CA could not reach http://${ref.domain}/.well-known/acme-challenge/ over port 80. Open port 80 or switch to DNS-01.`,
        })
    }
    if (roll < 0.28) return make('cloudflare', 30 + Math.floor(random() * 50), 90)
    if (roll < 0.36) return make('custom', 90 + Math.floor(random() * 200), 365)
    if (roll < 0.4) return make('custom', -(2 + Math.floor(random() * 18)), 365)
    return make('letsencrypt', 32 + Math.floor(random() * 52), 90)
}

// ─── Stores ───────────────────────────────────────────────────────────────

export const certificatesStore = createStore<CertificateRow[]>(() => [])

/**
 * Make sure every domain has a certificate. A domain whose ownership changed since (it was verified
 * for real in the Domains tab) has its certificate follow: a pending or failed one is now issued.
 */
export function ensureCertificates(refs: readonly DomainRef[]): void {
    const now = Date.now()
    certificatesStore.update((all) => {
        const next = [...all]
        for (const ref of refs) {
            const index = next.findIndex((row) => row.id === ref.id)
            const existing = next[index]
            if (existing === undefined) {
                next.push(seedCertificate(ref, now))
                continue
            }
            if (existing.ownership === ref.verification && existing.domain === ref.domain) continue
            const base = { ...existing, ownership: ref.verification, domain: ref.domain, projectName: ref.projectName }
            if (ref.verification === 'verified' && (existing.status === 'pending' || existing.status === 'failed')) {
                next[index] = {
                    ...base,
                    status: 'issued',
                    failureReason: null,
                    validFrom: iso(now, 0),
                    validUntil: iso(now, 90),
                    lastRenewalAt: iso(now, 0),
                    lastRenewalError: null,
                    chain: sampleChain(ref.domain, 'letsencrypt', ref.id),
                }
            } else {
                next[index] = base
            }
        }
        return next
    })
}

function patch(id: string, change: Partial<CertificateRow>): void {
    certificatesStore.update((all) => all.map((row) => (row.id === id ? { ...row, ...change } : row)))
}

function find(id: string): CertificateRow {
    const row = certificatesStore.get().find((entry) => entry.id === id)
    if (row === undefined) throw new Error('That certificate no longer exists. Reload the page.')
    return row
}

// ─── Actions ──────────────────────────────────────────────────────────────

const STEP_MS = 900

async function runRenewal(id: string): Promise<void> {
    const row = find(id)
    if (row.ownership !== 'verified') {
        const message = `${row.domain} is not verified yet, so the CA cannot validate it. Verify ownership in the project’s Domains tab, then renew.`
        patch(id, { lastRenewalAt: new Date().toISOString(), lastRenewalError: message })
        throw new Error(message)
    }
    if (row.issuer === 'custom') {
        throw new Error(`${row.domain} uses a custom certificate, which cannot renew itself. Upload a new one, or switch to automatic.`)
    }
    for (const step of RENEW_STEPS) {
        patch(id, { status: 'renewing', renewal: step.id })
        await wait(STEP_MS)
    }
    const now = Date.now()
    patch(id, {
        status: 'issued',
        renewal: null,
        failureReason: null,
        validFrom: iso(now, 0),
        validUntil: iso(now, 90),
        lastRenewalAt: iso(now, 0),
        lastRenewalError: null,
        chain: sampleChain(row.domain, row.issuer, `${row.id}:${String(now)}`),
    })
}

export interface RenewResult {
    ok: number
    failed: string[]
}

/** Renew certificates side by side. A failure is named; the others still go through. */
export async function renewCertificates(ids: readonly string[]): Promise<RenewResult> {
    const settled = await Promise.allSettled(ids.map((id) => runRenewal(id)))
    let ok = 0
    const failed: string[] = []
    settled.forEach((outcome, index) => {
        if (outcome.status === 'fulfilled') {
            ok += 1
            return
        }
        const reason: unknown = outcome.reason
        failed.push(reason instanceof Error ? reason.message : `Renewal of ${ids[index] ?? 'a certificate'} failed.`)
    })
    // The row left in `renewing` by a failure in the middle would stick: put it back.
    for (const id of ids) {
        const row = certificatesStore.get().find((entry) => entry.id === id)
        if (row?.status === 'renewing' && row.renewal === null) patch(id, { status: 'issued' })
    }
    return { ok, failed }
}

export interface UploadInput {
    certificatePem: string
    /** Read from the certificate when possible; null when it could not be. */
    validFrom: string | null
    validUntil: string | null
    privateKeyPem: string
    passphrase: string
}

export async function uploadCertificate(id: string, input: UploadInput): Promise<void> {
    await wait(300)
    const row = find(id)
    const now = Date.now()
    const validFrom = input.validFrom ?? iso(now, 0)
    const validUntil = input.validUntil ?? iso(now, 365)
    patch(id, {
        issuer: 'custom',
        status: Date.parse(validUntil) < now ? 'expired' : 'issued',
        failureReason: null,
        validFrom,
        validUntil,
        autoRenew: false,
        challenge: null,
        renewal: null,
        lastRenewalError: null,
        chain: input.certificatePem.trim(),
        covers: row.covers.length > 0 ? row.covers : [row.domain],
    })
}

export async function switchToAutomatic(id: string): Promise<void> {
    const row = find(id)
    patch(id, {
        issuer: 'letsencrypt',
        autoRenew: true,
        challenge: row.challenge ?? 'http-01',
        status: 'pending',
        lastRenewalError: null,
    })
    await runRenewal(id)
}

export function setAutoRenew(id: string, autoRenew: boolean): void {
    patch(id, { autoRenew })
}

export function issuerWord(row: Pick<CertificateRow, 'issuer'>): string {
    return ISSUER_LABEL[row.issuer]
}

export function stepOf(row: Pick<CertificateRow, 'renewal'>): RenewStep | null {
    return row.renewal
}

// ─── TLS settings and resolver ────────────────────────────────────────────

export const tlsStore = createStore<Record<string, TlsSettings>>(() => ({}))

export function readTls(projectId: string): TlsSettings {
    const stored = tlsStore.get()[projectId]
    if (stored !== undefined) return stored
    // A few projects start with HSTS on, so the panel is not always the default.
    const roll = hash(`tls:${projectId}`) % 4
    return roll === 0
        ? { ...DEFAULT_TLS, hsts: true, hstsMaxAge: 31_536_000, hstsIncludeSubdomains: true }
        : DEFAULT_TLS
}

export async function saveTls(projectId: string, settings: TlsSettings): Promise<TlsSettings> {
    await wait(350)
    tlsStore.update((all) => ({ ...all, [projectId]: settings }))
    return settings
}

export const resolverStore = createStore<ResolverSettings>(() => ({
    ...DEFAULT_RESOLVER,
    acmeEmail: 'ops@example.com',
}))

export async function saveResolver(settings: ResolverSettings): Promise<ResolverSettings> {
    await wait(350)
    const saved = { ...settings, acmeEmail: settings.acmeEmail.trim() }
    resolverStore.set(saved)
    return saved
}

/** Deterministic answers for the checks that have no API yet (port 443, the HTTP redirect). */
export function previewReachability(hostname: string): { port443: boolean; redirect: boolean } {
    const value = hash(`reachability:${hostname}`)
    return { port443: value % 7 !== 0, redirect: value % 5 !== 0 }
}

/** A fake ACME token for a DNS-01 record, stable per domain. */
export function sampleChallengeToken(domain: string): string {
    return hexId(`acme:${domain}`, 43)
}
