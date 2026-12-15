import type {
    NetworkAcmeSettings,
    NetworkCertificateReachabilityCheck,
    NetworkCertificateRenewalAttempt,
    NetworkDnsProvider,
    NetworkIssueCertificateOutput,
    NetworkTlsCertificate,
    NetworkTlsCertificateAssignment,
    NetworkTlsPolicy,
    NetworkTlsSettings,
} from '@deployer/bff-contracts'
import type { Tone } from '@deployer/ui/dashboard'

import { copy } from '../copy'
import { daysLeft } from '../model'

export const NO_DNS_PROVIDER = '__none__'

// ─── Status words and tones ───────────────────────────────────────────────

export const MANAGED_STATUS: Record<
    NetworkTlsCertificate['status'],
    { tone: Tone; word: string }
> = {
    active: { tone: 'live', word: copy.managed.status.active },
    superseded: { tone: 'idle', word: copy.managed.status.superseded },
    revoked: { tone: 'fault', word: copy.managed.status.revoked },
}

export const CERT_SOURCE: Record<NetworkTlsCertificate['source'], string> = {
    uploaded: copy.managed.source.uploaded,
    acme: copy.managed.source.acme,
}

export const ATTEMPT_STATUS: Record<
    NetworkCertificateRenewalAttempt['status'],
    { tone: Tone; word: string }
> = {
    running: { tone: 'motion', word: copy.attempts.status.running },
    succeeded: { tone: 'live', word: copy.attempts.status.succeeded },
    failed: { tone: 'fault', word: copy.attempts.status.failed },
    refused: { tone: 'fault', word: copy.attempts.status.refused },
}

export const ATTEMPT_TRIGGER: Record<
    NetworkCertificateRenewalAttempt['trigger'],
    string
> = {
    manual: copy.attempts.trigger.manual,
    auto: copy.attempts.trigger.auto,
}

export const ATTEMPT_CHALLENGE: Record<
    NetworkCertificateRenewalAttempt['challenge'],
    string
> = {
    'http-01': copy.attempts.challenge['http-01'],
    'dns-01': copy.attempts.challenge['dns-01'],
}

export const CHECK_STATUS: Record<
    NetworkCertificateReachabilityCheck['checks'][number]['status'],
    { tone: Tone; word: string }
> = {
    ok: { tone: 'live', word: copy.checklist.status.ok },
    failed: { tone: 'fault', word: copy.checklist.status.failed },
    notChecked: { tone: 'idle', word: copy.checklist.status.notChecked },
}

export const CHECK_KEY_LABEL: Record<
    NetworkCertificateReachabilityCheck['checks'][number]['key'],
    string
> = {
    accountEmail: copy.checklist.keys.accountEmail,
    ca: copy.checklist.keys.ca,
    dnsProvider: copy.checklist.keys.dnsProvider,
    challenge: copy.checklist.keys.challenge,
    traefik: copy.checklist.keys.traefik,
}

export const ACME_CA_OPTIONS: readonly {
    value: NetworkAcmeSettings['ca']
    label: string
}[] = [
    { value: 'letsencrypt', label: copy.settings.caLabels.letsencrypt },
    { value: 'zerossl', label: copy.settings.caLabels.zerossl },
    { value: 'custom', label: copy.settings.caLabels.custom },
]

export const ACME_CHALLENGE_OPTIONS: readonly {
    value: NetworkAcmeSettings['challenge']
    label: string
}[] = [
    { value: 'http-01', label: copy.settings.challengeLabels['http-01'] },
    { value: 'dns-01', label: copy.settings.challengeLabels['dns-01'] },
]

export const TLS_VERSION_OPTIONS: readonly {
    value: NetworkTlsPolicy['minVersion']
    label: string
}[] = [
    { value: '1.2', label: copy.settings.versionLabels['1.2'] },
    { value: '1.3', label: copy.settings.versionLabels['1.3'] },
]

// ─── Managed certificate display helpers ──────────────────────────────────

export function certificateExpiryModel(
    notAfter: string | null,
    now: number
): { days: number | null; tone: Tone; word: string } {
    const days = daysLeft(notAfter, now)
    if (days === null) {
        return { days: null, tone: 'idle', word: copy.managed.expiry.unknown }
    }
    if (days < 0) {
        return { days, tone: 'fault', word: copy.managed.expiry.expired }
    }
    if (days === 0) {
        return {
            days,
            tone: 'motion',
            word: copy.managed.expiry.lessThanDay,
        }
    }
    return {
        days,
        tone: days <= 14 ? 'motion' : 'live',
        word: copy.managed.expiry.daysLeft(days),
    }
}

export function shortFingerprint(value: string): string {
    const hex = value.replace(/[^a-fA-F0-9]/g, '').toLowerCase()
    return hex === '' ? copy.common.placeholder : hex.slice(0, 12)
}

export function domainsSummary(domains: readonly string[]): string {
    return domains.length === 0 ? copy.common.placeholder : domains.join(', ')
}

export function normalizeHostInput(value: string): string {
    return value.trim().toLowerCase().replace(/\.$/, '')
}

const HOSTNAME =
    /^(?:\*\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i

export function isCertificateHostname(value: string): boolean {
    const normalized = normalizeHostInput(value)
    if (
        normalized === '' ||
        normalized.length > 253 ||
        /\s/.test(normalized) ||
        normalized.includes('/') ||
        normalized.includes(':') ||
        normalized.includes('@')
    ) {
        return false
    }
    return HOSTNAME.test(normalized)
}

function hostnameProblem(
    value: string,
    messages: { required: string; invalid: string }
): string | undefined {
    if (value.trim() === '') return messages.required
    return isCertificateHostname(value) ? undefined : messages.invalid
}

export function rotationInfo(
    host: string,
    certificates: readonly NetworkTlsCertificate[]
): { rotating: boolean; nextVersion: number; existingCount: number } {
    const normalized = normalizeHostInput(host)
    const existing =
        normalized === ''
            ? []
            : certificates.filter(
                  (certificate) =>
                      normalizeHostInput(certificate.host) === normalized
              )
    const maxVersion = existing.reduce(
        (max, certificate) => Math.max(max, certificate.version),
        0
    )
    return {
        rotating: existing.length > 0,
        nextVersion: maxVersion + 1,
        existingCount: existing.length,
    }
}

export function assignableCertificates(
    certificates: readonly NetworkTlsCertificate[]
): NetworkTlsCertificate[] {
    return certificates.filter((certificate) => certificate.status === 'active')
}

export type AssignmentRow = NetworkTlsCertificateAssignment & {
    certificateHost: string | null
    certificateStatus: NetworkTlsCertificate['status'] | null
}

export function assignmentRows(
    assignments: readonly NetworkTlsCertificateAssignment[],
    certificates: readonly NetworkTlsCertificate[]
): AssignmentRow[] {
    const byId = new Map(
        certificates.map((certificate) => [certificate.id, certificate])
    )
    return assignments.map((assignment) => {
        const certificate = byId.get(assignment.certificateId)
        return {
            ...assignment,
            certificateHost: certificate?.host ?? null,
            certificateStatus: certificate?.status ?? null,
        }
    })
}

// ─── Checklist and issuance helpers ───────────────────────────────────────

export function checklistSummary(
    checklist: NetworkCertificateReachabilityCheck | null
): { tone: Tone; word: string; detail: string } | null {
    if (checklist === null) return null
    const total = checklist.checks.length
    const ok = checklist.checks.filter((check) => check.status === 'ok').length
    return {
        tone: checklist.ready ? 'live' : 'fault',
        word: checklist.ready ? copy.checklist.ready : copy.checklist.notReady,
        detail: copy.checklist.summary(checklist.ready, ok, total),
    }
}

export function issueResultModel(output: NetworkIssueCertificateOutput): {
    issued: boolean
    tone: Tone
    word: string
    detail: string
} {
    const certificate = output.certificate
    if (certificate !== null && output.attempt.status === 'succeeded') {
        return {
            issued: true,
            tone: 'live',
            word: copy.issuance.issuedWord,
            detail: copy.issuance.issuedDetail(
                output.attempt.host,
                certificate.version
            ),
        }
    }
    return {
        issued: false,
        tone: output.attempt.status === 'running' ? 'motion' : 'fault',
        word: copy.issuance.notIssuedWord,
        detail:
            output.attempt.detail ??
            output.attempt.failureCode ??
            copy.issuance.notIssuedDetail,
    }
}

export function isConflictError(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as {
        code?: unknown
        status?: unknown
        data?: { status?: unknown; code?: unknown } | null
    }
    return (
        candidate.code === 'CONFLICT' ||
        candidate.status === 409 ||
        candidate.data?.status === 409 ||
        candidate.data?.code === 'CONFLICT'
    )
}

// ─── Upload / assign / revoke forms ───────────────────────────────────────

export type UploadFormValues = {
    host: string
    certificateChainPem: string
    privateKeyPem: string
    assignHostname: string
}

export function emptyUploadForm(host = ''): UploadFormValues {
    return {
        host,
        certificateChainPem: '',
        privateKeyPem: '',
        assignHostname: '',
    }
}

export function uploadFormErrors(
    values: UploadFormValues
): Partial<Record<keyof UploadFormValues, string>> {
    const errors: Partial<Record<keyof UploadFormValues, string>> = {}
    const host = hostnameProblem(values.host, {
        required: copy.validation.hostRequired,
        invalid: copy.validation.hostInvalid,
    })
    if (host !== undefined) errors.host = host
    if (values.certificateChainPem.trim() === '') {
        errors.certificateChainPem = copy.validation.chainRequired
    } else if (
        !values.certificateChainPem.includes('-----BEGIN CERTIFICATE-----')
    ) {
        errors.certificateChainPem = copy.validation.chainInvalid
    }
    if (values.privateKeyPem.trim() === '') {
        errors.privateKeyPem = copy.validation.keyRequired
    } else if (!values.privateKeyPem.includes('-----BEGIN')) {
        errors.privateKeyPem = copy.validation.keyInvalid
    }
    if (
        values.assignHostname.trim() !== '' &&
        !isCertificateHostname(values.assignHostname)
    ) {
        errors.assignHostname = copy.validation.assignHostnameInvalid
    }
    return errors
}

export type UploadPayload = {
    host: string
    certificateChainPem: string
    privateKeyPem: string
    assignHostname?: string
}

export function uploadPayload(values: UploadFormValues): UploadPayload {
    const assign = values.assignHostname.trim()
    return {
        host: normalizeHostInput(values.host),
        certificateChainPem: values.certificateChainPem.trim(),
        privateKeyPem: values.privateKeyPem.trim(),
        ...(assign === ''
            ? {}
            : { assignHostname: normalizeHostInput(assign) }),
    }
}

export type AssignFormValues = {
    certificateId: string
    hostname: string
}

export function emptyAssignForm(certificateId = ''): AssignFormValues {
    return { certificateId, hostname: '' }
}

export function assignFormErrors(
    values: AssignFormValues
): Partial<Record<keyof AssignFormValues, string>> {
    const errors: Partial<Record<keyof AssignFormValues, string>> = {}
    if (values.certificateId.trim() === '') {
        errors.certificateId = copy.validation.certificateRequired
    }
    const hostname = hostnameProblem(values.hostname, {
        required: copy.validation.hostRequired,
        invalid: copy.validation.hostInvalid,
    })
    if (hostname !== undefined) errors.hostname = hostname
    return errors
}

export function assignPayload(values: AssignFormValues): {
    certificateId: string
    hostname: string
} {
    return {
        certificateId: values.certificateId.trim(),
        hostname: normalizeHostInput(values.hostname),
    }
}

export type RevokeFormValues = {
    reason: string
}

export function emptyRevokeForm(): RevokeFormValues {
    return { reason: '' }
}

export function revokeFormErrors(
    values: RevokeFormValues
): Partial<Record<keyof RevokeFormValues, string>> {
    const reason = values.reason.trim()
    if (reason === '') return { reason: copy.validation.reasonRequired }
    if (reason.length > 500) return { reason: copy.validation.reasonTooLong }
    return {}
}

export function revokePayload(
    certificateId: string,
    values: RevokeFormValues
): { certificateId: string; reason: string } {
    return { certificateId, reason: values.reason.trim() }
}

// ─── TLS settings form ────────────────────────────────────────────────────

export type TlsSettingsFormValues = {
    acmeEmail: string
    acmeCa: NetworkAcmeSettings['ca']
    acmeCaDirectoryUrl: string
    acmeChallenge: NetworkAcmeSettings['challenge']
    acmeDnsProviderId: string
    acmeAutoRenewEnabled: boolean
    acmeRenewBeforeDays: string
    tlsMinVersion: NetworkTlsPolicy['minVersion']
    tlsCipherSuites: string
    hstsEnabled: boolean
    hstsMaxAgeSeconds: string
    hstsIncludeSubdomains: boolean
    hstsPreload: boolean
    httpsRedirectEnabled: boolean
}

export function parseCipherSuites(text: string): string[] {
    const out: string[] = []
    for (const part of text.split(/[\n,]+/)) {
        const value = part.trim()
        if (value !== '' && !out.includes(value)) out.push(value)
    }
    return out
}

export function formatCipherSuites(suites: readonly string[]): string {
    return suites.join('\n')
}

export function defaultDirectoryForCa(ca: NetworkAcmeSettings['ca']): string {
    return copy.settings.directories[ca]
}

export function settingsToForm(
    settings: NetworkTlsSettings
): TlsSettingsFormValues {
    return {
        acmeEmail: settings.acme.email,
        acmeCa: settings.acme.ca,
        acmeCaDirectoryUrl: settings.acme.caDirectoryUrl,
        acmeChallenge: settings.acme.challenge,
        acmeDnsProviderId: settings.acme.dnsProviderId ?? NO_DNS_PROVIDER,
        acmeAutoRenewEnabled: settings.acme.autoRenewEnabled,
        acmeRenewBeforeDays: String(settings.acme.renewBeforeDays),
        tlsMinVersion: settings.policy.minVersion,
        tlsCipherSuites: formatCipherSuites(settings.policy.cipherSuites),
        hstsEnabled: settings.policy.hsts.enabled,
        hstsMaxAgeSeconds: String(settings.policy.hsts.maxAgeSeconds),
        hstsIncludeSubdomains: settings.policy.hsts.includeSubdomains,
        hstsPreload: settings.policy.hsts.preload,
        httpsRedirectEnabled: settings.policy.httpsRedirect,
    }
}

function isHttpsUrl(value: string): boolean {
    try {
        const url = new URL(value)
        return url.protocol === 'https:'
    } catch {
        return false
    }
}

export function tlsSettingsFormErrors(
    values: TlsSettingsFormValues
): Partial<Record<keyof TlsSettingsFormValues, string>> {
    const errors: Partial<Record<keyof TlsSettingsFormValues, string>> = {}
    const email = values.acmeEmail.trim()
    if (email === '') {
        errors.acmeEmail = copy.validation.emailRequired
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        errors.acmeEmail = copy.validation.emailInvalid
    }
    const directory = values.acmeCaDirectoryUrl.trim()
    if (directory === '') {
        errors.acmeCaDirectoryUrl = copy.validation.caDirectoryUrlRequired
    } else if (!isHttpsUrl(directory)) {
        errors.acmeCaDirectoryUrl = copy.validation.caDirectoryUrlInvalid
    }
    if (
        values.acmeChallenge === 'dns-01' &&
        (values.acmeDnsProviderId === NO_DNS_PROVIDER ||
            values.acmeDnsProviderId.trim() === '')
    ) {
        errors.acmeDnsProviderId = copy.validation.dnsProviderRequired
    }
    const renewBefore = Number(values.acmeRenewBeforeDays)
    if (!Number.isInteger(renewBefore) || renewBefore < 1 || renewBefore > 90) {
        errors.acmeRenewBeforeDays = copy.validation.renewBeforeDaysInvalid
    }
    const maxAge = Number(values.hstsMaxAgeSeconds)
    if (!Number.isInteger(maxAge) || maxAge < 0 || maxAge > 63_072_000) {
        errors.hstsMaxAgeSeconds = copy.validation.hstsMaxAgeInvalid
    }
    return errors
}

export function tlsSettingsPayload(
    values: TlsSettingsFormValues,
    rowVersion: number
): {
    policy: NetworkTlsPolicy
    acme: NetworkAcmeSettings
    rowVersion: number
} {
    const dnsProviderId =
        values.acmeDnsProviderId === NO_DNS_PROVIDER ||
        values.acmeDnsProviderId.trim() === ''
            ? null
            : values.acmeDnsProviderId.trim()
    return {
        policy: {
            minVersion: values.tlsMinVersion,
            cipherSuites: parseCipherSuites(values.tlsCipherSuites),
            hsts: {
                enabled: values.hstsEnabled,
                maxAgeSeconds: Number(values.hstsMaxAgeSeconds),
                includeSubdomains: values.hstsIncludeSubdomains,
                preload: values.hstsPreload,
            },
            httpsRedirect: values.httpsRedirectEnabled,
        },
        acme: {
            email: values.acmeEmail.trim(),
            ca: values.acmeCa,
            caDirectoryUrl: values.acmeCaDirectoryUrl.trim(),
            challenge: values.acmeChallenge,
            dnsProviderId,
            autoRenewEnabled: values.acmeAutoRenewEnabled,
            renewBeforeDays: Number(values.acmeRenewBeforeDays),
        },
        rowVersion,
    }
}

export function activeDnsProviders(
    providers: readonly NetworkDnsProvider[]
): NetworkDnsProvider[] {
    return providers.filter((provider) => provider.isActive)
}

// ─── Reachability and issuance forms ──────────────────────────────────────

export type ReachabilityFormValues = {
    domain: string
    dnsProviderId: string
}

export function emptyReachabilityForm(): ReachabilityFormValues {
    return { domain: '', dnsProviderId: NO_DNS_PROVIDER }
}

export function hostnameError(value: string): string | undefined {
    return hostnameProblem(value, {
        required: copy.validation.domainRequired,
        invalid: copy.validation.domainInvalid,
    })
}

export function reachabilityFormErrors(
    values: ReachabilityFormValues
): Partial<Record<keyof ReachabilityFormValues, string>> {
    const domain = hostnameError(values.domain)
    return domain === undefined ? {} : { domain }
}

export function reachabilityPayload(values: ReachabilityFormValues): {
    domain: string
    dnsProviderId?: string
} {
    return {
        domain: normalizeHostInput(values.domain),
        ...(values.dnsProviderId === NO_DNS_PROVIDER ||
        values.dnsProviderId.trim() === ''
            ? {}
            : { dnsProviderId: values.dnsProviderId.trim() }),
    }
}

export type IssueFormValues = ReachabilityFormValues & {
    wildcard: boolean
}

export function emptyIssueForm(): IssueFormValues {
    return { domain: '', wildcard: true, dnsProviderId: NO_DNS_PROVIDER }
}

export function issueFormErrors(
    values: IssueFormValues
): Partial<Record<keyof IssueFormValues, string>> {
    const domain = hostnameError(values.domain)
    return domain === undefined ? {} : { domain }
}

export function issuePayload(values: IssueFormValues): {
    domain: string
    wildcard: boolean
    dnsProviderId?: string
} {
    return {
        domain: normalizeHostInput(values.domain),
        wildcard: values.wildcard,
        ...(values.dnsProviderId === NO_DNS_PROVIDER ||
        values.dnsProviderId.trim() === ''
            ? {}
            : { dnsProviderId: values.dnsProviderId.trim() }),
    }
}
