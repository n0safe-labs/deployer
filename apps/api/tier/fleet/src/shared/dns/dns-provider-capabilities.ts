/**
 * DNS provider credential capabilities — the one table that says what each registered provider
 * type can author and how its credentials are verified.
 *
 * The service refuses any provider type absent here (or whose `supported` is false) before a
 * credential is touched. This is intentionally narrower than "whatever the DB row says": legacy
 * rows of an unsupported provider must never be used to smuggle another provider's credential.
 */
export type DnsProviderValidationKind =
    'live-token' | 'live-hosted-zones' | 'unsupported'

export type DnsProviderCapability = {
    readonly providerType: string
    readonly supported: boolean
    readonly credentialFields: readonly string[]
    readonly requiredCredentialFields: readonly string[]
    readonly supportsTunnelManagement: boolean
    readonly validation: DnsProviderValidationKind
}

export const DNS_PROVIDER_CAPABILITIES: Readonly<
    Record<string, DnsProviderCapability>
> = {
    cloudflare: {
        providerType: 'cloudflare',
        supported: true,
        credentialFields: ['apiToken', 'accountEmail'],
        requiredCredentialFields: ['apiToken'],
        supportsTunnelManagement: true,
        validation: 'live-token',
    },
    route53: {
        providerType: 'route53',
        supported: true,
        credentialFields: [
            'accessKeyId',
            'secretAccessKey',
            'sessionToken',
            'region',
            'endpoint',
            'hostedZoneId',
        ],
        requiredCredentialFields: ['accessKeyId', 'secretAccessKey'],
        supportsTunnelManagement: false,
        validation: 'live-hosted-zones',
    },
}

export function dnsProviderCapability(
    providerType: string
): DnsProviderCapability | null {
    const capability =
        DNS_PROVIDER_CAPABILITIES[providerType.trim().toLowerCase()]
    return capability?.supported === true ? capability : null
}

export function supportedDnsProviderTypes(): string[] {
    return Object.values(DNS_PROVIDER_CAPABILITIES)
        .filter((entry) => entry.supported)
        .map((entry) => entry.providerType)
}

export type DnsProviderCredentialFields = {
    readonly apiToken?: string | undefined
    readonly accountEmail?: string | undefined
    readonly accessKeyId?: string | undefined
    readonly secretAccessKey?: string | undefined
    readonly sessionToken?: string | undefined
    readonly region?: string | undefined
    readonly endpoint?: string | undefined
    readonly hostedZoneId?: string | undefined
}

/** Which required credential fields of a capability are missing from the supplied input. */
export function missingCredentialFields(
    capability: DnsProviderCapability,
    input: DnsProviderCredentialFields
): string[] {
    const record = input as Record<string, string | undefined>
    return capability.requiredCredentialFields.filter((field) => {
        const value = record[field]
        return value === undefined || value.trim() === ''
    })
}

/** `****abcd`: enough to tell two tokens apart, useless as a secret. */
export function maskSecret(value: string | undefined | null): string {
    const trimmed = value?.trim() ?? ''
    return trimmed === '' ? '****' : `****${trimmed.slice(-4)}`
}

/** Replace any secret value that might appear in an upstream message before it reaches a client. */
export function redactSecrets(
    message: string,
    secrets: readonly (string | undefined | null)[]
): string {
    let redacted = message
    for (const secret of secrets) {
        const value = secret?.trim() ?? ''
        if (value.length === 0) continue
        redacted = redacted.split(value).join(maskSecret(value))
    }
    return redacted
}
