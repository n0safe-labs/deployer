import type {
    SsoReloadResultView,
    SsoRuntimeStatusView,
} from '@deployer/bff-contracts/modules/identity-sso'

export type SsoStatusTone = 'live' | 'motion' | 'fault' | 'idle'

export interface SsoStatusView {
    readonly tone: SsoStatusTone
    readonly label: string
    readonly restartRequired: boolean
    readonly pendingProviderIds: readonly string[]
    readonly lastError: string | null
    readonly detail: string
}

/** Pure view model for the runtime status banner/panel; never upgrades a pending state to success. */
export function describeSsoStatus(
    status: SsoRuntimeStatusView | null | undefined
): SsoStatusView | null {
    if (status === null || status === undefined) return null
    if (status.status === 'reload_failed') {
        return {
            tone: 'fault',
            label: 'Reload failed',
            restartRequired: true,
            pendingProviderIds: status.pendingProviderIds,
            lastError: status.lastError,
            detail:
                status.lastError ??
                'The auth runtime failed to load the provider catalogue; restart the API.',
        }
    }
    if (status.status === 'pending_restart' || status.restartRequired) {
        return {
            tone: 'motion',
            label: 'Restart required',
            restartRequired: true,
            pendingProviderIds: status.pendingProviderIds,
            lastError: status.lastError,
            detail:
                status.pendingProviderIds.length > 0
                    ? `Pending providers: ${status.pendingProviderIds.join(', ')}. Restart the API to apply.`
                    : 'The saved provider catalogue is newer than the running auth runtime. Restart the API to apply.',
        }
    }
    return {
        tone: 'live',
        label: 'Current',
        restartRequired: false,
        pendingProviderIds: [],
        lastError: null,
        detail: `Auth runtime loaded revision ${String(status.loadedRevision)} (catalogue revision ${String(status.revision)}).`,
    }
}

export interface SsoReloadOutcomeView {
    readonly tone: SsoStatusTone
    readonly title: string
    readonly body: string
    readonly applied: boolean
}

/** Pure presentation of the typed reload result: `pending_restart` is reported honestly, never as success. */
export function describeSsoReloadOutcome(
    result: SsoReloadResultView
): SsoReloadOutcomeView {
    if (!result.reloaded || result.status === 'pending_restart') {
        return {
            tone: 'motion',
            title: 'Restart required',
            body:
                result.lastError ??
                'The auth runtime cannot hot-swap its static provider handlers. Restart the API to apply the saved providers.',
            applied: false,
        }
    }
    return {
        tone: 'live',
        title: 'Providers reloaded',
        body: `Runtime loaded revision ${String(result.loadedRevision)}.`,
        applied: true,
    }
}

export type SsoFormKind = 'oidc' | 'oauth2' | 'saml'

export interface SsoFormModel {
    readonly providerId: string
    readonly name: string
    readonly kind: SsoFormKind
    readonly metadataUrl: string
    readonly idpEntityId: string
    readonly idpSsoUrl: string
    readonly idpSloUrl: string
    readonly idpCertificatePem: string
    readonly idpCertificates: readonly string[]
    readonly spEntityId: string
    readonly nameIdFormat: string
    readonly attributeMapping: string
    readonly signRequests: boolean
    readonly spPrivateKey: string
    readonly wantAssertionsSigned: boolean
    readonly wantResponseSigned: boolean
    readonly clientId: string
    readonly clientSecret: string
    readonly discoveryUrl: string
    readonly authorizationUrl: string
    readonly tokenUrl: string
    readonly userInfoUrl: string
    readonly emailDomains: string
    readonly groupClaim: string
    readonly roleMappings: string
    readonly defaultRole: string
    readonly jitProvisioning: boolean
    readonly enabled: boolean
}

/** Parse `key=value` lines for SAML attribute mappings (`email`, `name`, `groups`). */
export function attributeMappingOf(value: string): Record<string, string> {
    const result: Record<string, string> = {}
    for (const line of value.split(/\n/)) {
        const trimmed = line.trim()
        if (!trimmed.includes('=')) continue
        const [key, mapped] = trimmed.split('=', 2)
        if (
            key !== undefined &&
            mapped !== undefined &&
            key.trim() !== '' &&
            mapped.trim() !== ''
        ) {
            result[key.trim()] = mapped.trim()
        }
    }
    return result
}

export function attributeMappingToText(
    mapping: Readonly<Record<string, string>>
): string {
    return Object.entries(mapping)
        .map(([key, value]) => `${key}=${value}`)
        .join('\n')
}

/** Split comma/newline separated domains without silently dropping malformed entries from validation. */
export function domainsOf(value: string): string[] {
    return value
        .split(/[\s,]+/)
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '')
}

const DOMAIN_RE =
    /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

export function isValidEmailDomain(value: string): boolean {
    return DOMAIN_RE.test(value)
}

/** Client-side mirror of the server's domain validation for immediate feedback. */
export function emailDomainsError(value: string): string | null {
    const domains = domainsOf(value)
    if (domains.length === 0) return null
    const seen = new Set<string>()
    for (const domain of domains) {
        if (domain !== domain.toLowerCase()) {
            return `Email domain "${domain}" must use lowercase labels.`
        }
        if (!isValidEmailDomain(domain)) {
            return `"${domain}" is not a valid domain (use a bare hostname such as acme.com).`
        }
        if (seen.has(domain)) return `Email domain "${domain}" is duplicated.`
        seen.add(domain)
    }
    return null
}

export function canSubmitSsoForm(
    form: SsoFormModel,
    editing: boolean,
    hasStoredSecret: boolean
): boolean {
    if (form.providerId.trim() === '' || form.name.trim() === '') return false
    if (emailDomainsError(form.emailDomains) !== null) return false
    if (form.kind === 'saml') {
        const hasExplicit =
            form.idpEntityId.trim() !== '' &&
            form.idpSsoUrl.trim() !== '' &&
            (form.idpCertificatePem.trim() !== '' ||
                form.idpCertificates.length > 0)
        return form.metadataUrl.trim() !== '' || hasExplicit
    }
    if (form.clientId.trim() === '') return false
    if (!editing && form.clientSecret.trim() === '') return false
    if (editing && !hasStoredSecret && form.clientSecret.trim() === '') {
        return false
    }
    return true
}
