import {
    STATUS_DOMAIN_CERTIFICATE_PEM_MAX,
    STATUS_DOMAIN_TLS_RENEWAL_WINDOW_DAYS,
    type StatusDomain,
    type StatusDomainRenewalStatus,
    type StatusDomainTlsStatus,
    type StatusDomainVerificationOutcome,
    type StatusDomainVerificationStatus,
} from '@deployer/bff-contracts/modules/status-domains/status-domains'
import type { Tone } from '@deployer/ui/dashboard'

import { statusDomainsCopy } from './copy'

export interface StateMark {
    readonly tone: Tone
    readonly word: string
}

const PRIVATE_KEY_MARKER = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i

export function verificationMark(
    status: StatusDomainVerificationStatus
): StateMark {
    switch (status) {
        case 'pending':
            return {
                tone: 'motion',
                word: statusDomainsCopy.verificationStatus.pending,
            }
        case 'verified':
            return {
                tone: 'live',
                word: statusDomainsCopy.verificationStatus.verified,
            }
        case 'failed':
            return {
                tone: 'fault',
                word: statusDomainsCopy.verificationStatus.failed,
            }
    }
}

export function tlsMark(status: StatusDomainTlsStatus): StateMark {
    switch (status) {
        case 'not_requested':
            return {
                tone: 'idle',
                word: statusDomainsCopy.tlsStatus.not_requested,
            }
        case 'requested':
        case 'pending':
            return {
                tone: 'motion',
                word: statusDomainsCopy.tlsStatus[status],
            }
        case 'issued':
            return {
                tone: 'live',
                word: statusDomainsCopy.tlsStatus.issued,
            }
        case 'expiring':
            return {
                tone: 'motion',
                word: statusDomainsCopy.tlsStatus.expiring,
            }
        case 'expired':
        case 'failed':
            return {
                tone: 'fault',
                word: statusDomainsCopy.tlsStatus[status],
            }
    }
}

export function renewalLabel(status: StatusDomainRenewalStatus): string {
    return statusDomainsCopy.renewalStatus[status]
}

export function attemptOutcomeMark(
    outcome: StatusDomainVerificationOutcome
): StateMark {
    if (outcome === 'verified') {
        return {
            tone: 'live',
            word: statusDomainsCopy.attemptOutcome.verified,
        }
    }
    if (outcome === 'dns_unavailable' || outcome === 'record_missing') {
        return {
            tone: 'motion',
            word: statusDomainsCopy.attemptOutcome[outcome],
        }
    }
    return {
        tone: 'fault',
        word: statusDomainsCopy.attemptOutcome.mismatch,
    }
}

export interface ChallengeSummary {
    readonly typeLabel: string
    readonly name: string
    readonly value: string
    readonly instruction: string
}

export function challengeSummary(domain: StatusDomain): ChallengeSummary {
    const typeLabel = statusDomainsCopy.challengeTypes[domain.challengeType]
    const instruction =
        domain.challengeType === 'cname'
            ? statusDomainsCopy.challengeInstructions.cname(
                  domain.challengeName,
                  domain.challengeToken
              )
            : statusDomainsCopy.challengeInstructions.txt(
                  domain.challengeName,
                  domain.challengeToken
              )
    return {
        typeLabel,
        name: domain.challengeName,
        value: domain.challengeToken,
        instruction,
    }
}

export interface TlsSummary {
    readonly mark: StateMark
    readonly renewalText: string
    readonly expiryText: string
    readonly notAfter: string | null
    readonly error: string | null
}

export function tlsSummary(domain: StatusDomain, now: Date): TlsSummary {
    const mark = tlsMark(domain.tlsStatus)
    const notAfter = domain.certificate?.notAfter ?? null
    let expiryText: string
    if (notAfter === null) {
        expiryText =
            domain.tlsStatus === 'expired'
                ? statusDomainsCopy.expiryExpired
                : statusDomainsCopy.expiryNever
    } else {
        const remaining = Date.parse(notAfter) - now.getTime()
        if (remaining <= 0) expiryText = statusDomainsCopy.expiryExpired
        else if (
            remaining <=
            STATUS_DOMAIN_TLS_RENEWAL_WINDOW_DAYS * 86_400_000
        )
            expiryText = statusDomainsCopy.expiryExpiring
        else expiryText = statusDomainsCopy.expiryValid
    }
    return {
        mark,
        renewalText: renewalLabel(domain.renewalStatus),
        expiryText,
        notAfter,
        error: domain.tlsLastError,
    }
}

export function certificatePemGuard(
    input: string
):
    | { readonly ok: true; readonly value: string }
    | { readonly ok: false; readonly reason: string } {
    const value = input.trim()
    if (value === '') {
        return { ok: false, reason: statusDomainsCopy.pemRequired }
    }
    if (PRIVATE_KEY_MARKER.test(value)) {
        return { ok: false, reason: statusDomainsCopy.privateKeyRejected }
    }
    if (value.length > STATUS_DOMAIN_CERTIFICATE_PEM_MAX) {
        return {
            ok: false,
            reason: statusDomainsCopy.pemTooLarge(
                STATUS_DOMAIN_CERTIFICATE_PEM_MAX
            ),
        }
    }
    return { ok: true, value }
}

/**
 * Extract a bounded, safe refusal sentence for the panel. Never returns a
 * private key/PEM block even if a transport error echoed one back.
 */
export function statusDomainErrorText(error: unknown): string {
    try {
        let text = ''
        if (typeof error === 'string') {
            text = error
        } else if (error instanceof Error) {
            text = error.message
        } else if (error !== null && typeof error === 'object') {
            const record = error as Record<string, unknown>
            const data = record['data']
            if (data !== null && typeof data === 'object') {
                const code = (data as Record<string, unknown>)['code']
                const reason = (data as Record<string, unknown>)['reason']
                const manualPath = (data as Record<string, unknown>)[
                    'manualPath'
                ]
                text = [code, reason, manualPath]
                    .filter(
                        (part): part is string =>
                            typeof part === 'string' && part.trim() !== ''
                    )
                    .join(': ')
            }
            if (text === '') {
                const message = record['message']
                if (typeof message === 'string') text = message
            }
        }
        const clean = text.replace(PRIVATE_KEY_MARKER, '[private key redacted]')
        return clean.trim().slice(0, 600) === ''
            ? statusDomainsCopy.unknownError
            : clean.trim().slice(0, 600)
    } catch {
        return statusDomainsCopy.unknownError
    }
}
