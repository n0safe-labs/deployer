import type { NetworkDnsProvider } from '@deployer/bff-contracts'

import {
    NetworkProviders,
    NetworkProvidersProviderId,
    NetworkProvidersProviderIdDomains,
    NetworkProvidersProviderIdTunnels,
    NetworkProvidersProviderIdZones,
    NetworkProvidersProviderIdZonesZoneId,
} from '@/routes'

/**
 * The Network section is organised around PROVIDERS, not around features. A provider is an account
 * the platform holds a token for (today Cloudflare is the only kind with a browser); what it can do
 * decides which pages it gets. A second provider (Route 53, Gandi, a tunnel-only edge) is a new
 * entry in `PROVIDER_KINDS` and gets the right tabs without a new page.
 *
 * Pure: no React, no network. The pages read capabilities from here and never test a provider
 * type by name.
 */

export type ProviderCapability = 'zones' | 'domains' | 'tunnels'

export interface ProviderKindInfo {
    /** The `providerType` the API reports, lowercase. */
    type: string
    label: string
    /** One plain sentence about what this kind of account gives the platform. */
    blurb: string
    /** What an account of this kind can do once connected, in the words the add flow shows. */
    gives: readonly string[]
    /** What the API token must be allowed to do, so the add flow can say it before asking for the token. */
    tokenNeeds: readonly string[]
    /** What the token must be allowed to do for each capability, so a capability that cannot read can name the missing permission. */
    tokenNeedsBy: Readonly<
        Partial<Record<'zones' | 'tunnels', readonly string[]>>
    >
    /** The kind can be added from this app today. */
    available: boolean
}

export const PROVIDER_KINDS: readonly ProviderKindInfo[] = [
    {
        type: 'cloudflare',
        label: 'Cloudflare',
        blurb: 'DNS zones and records, and Cloudflare Tunnels that carry traffic to the platform without opening a port.',
        gives: [
            'Browse and edit DNS zones and records',
            'Run tunnels so the platform is reachable without opening a port',
            'See which domains your groups use and whether this account answers for them',
        ],
        tokenNeeds: [
            'Zone: read',
            'DNS: edit',
            'Account: Cloudflare Tunnel edit (only to run tunnels)',
        ],
        tokenNeedsBy: {
            zones: ['Zone: read', 'DNS: edit'],
            tunnels: ['Account: Cloudflare Tunnel edit'],
        },
        available: true,
    },
    // Listed so the add flow can say what is coming; none of them can be connected yet.
    {
        type: 'route53',
        label: 'Route 53',
        blurb: 'DNS zones and records in Amazon Route 53.',
        gives: [
            'Browse and edit DNS zones and records',
            'Verify the AWS credentials before they are stored',
        ],
        tokenNeeds: [
            'Route 53: ListHostedZones',
            'Route 53: ChangeResourceRecordSets',
        ],
        tokenNeedsBy: {
            zones: [
                'Route 53: ListHostedZones',
                'Route 53: ChangeResourceRecordSets',
            ],
        },
        available: true,
    },
    {
        type: 'gandi',
        label: 'Gandi',
        blurb: 'DNS zones and records at Gandi.',
        gives: [],
        tokenNeeds: [],
        tokenNeedsBy: {},
        available: false,
    },
    {
        type: 'google-cloud-dns',
        label: 'Google Cloud DNS',
        blurb: 'DNS zones and records in Google Cloud DNS.',
        gives: [],
        tokenNeeds: [],
        tokenNeedsBy: {},
        available: false,
    },
]

const FALLBACK: ProviderKindInfo = {
    type: 'unknown',
    label: 'DNS account',
    blurb: 'An account the platform uses to write DNS records.',
    gives: [],
    tokenNeeds: [],
    tokenNeedsBy: {},
    available: false,
}

/** The kinds an account can be added for today. */
export function addableKinds(): ProviderKindInfo[] {
    return PROVIDER_KINDS.filter((entry) => entry.available)
}

export const ACCOUNT_NAME_MAX = 64

/** Why an account name cannot be used, or null. Names are compared ignoring case and surrounding spaces. */
export function accountNameProblem(
    name: string,
    existing: readonly string[]
): string | null {
    const trimmed = name.trim()
    if (trimmed === '') return 'Enter a name for the account'
    if (trimmed.length > ACCOUNT_NAME_MAX)
        return `Use ${String(ACCOUNT_NAME_MAX)} characters or fewer`
    const wanted = trimmed.toLowerCase()
    if (existing.some((entry) => entry.trim().toLowerCase() === wanted)) {
        return `An account named “${trimmed}” already exists. Choose another name`
    }
    return null
}

export function kindOf(
    provider: Pick<NetworkDnsProvider, 'providerType'>
): ProviderKindInfo {
    const wanted = provider.providerType.toLowerCase()
    return (
        PROVIDER_KINDS.find((entry) => entry.type === wanted) ?? {
            ...FALLBACK,
            type: wanted,
            label: provider.providerType,
        }
    )
}

/** What an account can do, as the API reports it: zones when it can be browsed, tunnels when it can run them. */
export function capabilitiesOf(
    provider: Pick<
        NetworkDnsProvider,
        'zoneBrowsable' | 'tunnelManagement' | 'dnsManagement'
    >
): ProviderCapability[] {
    const out: ProviderCapability[] = []
    if (provider.zoneBrowsable || provider.dnsManagement)
        out.push('zones', 'domains')
    if (provider.tunnelManagement) out.push('tunnels')
    return out
}

export const CAPABILITY_LABEL: Record<ProviderCapability, string> = {
    zones: 'Zones and records',
    domains: 'Domains',
    tunnels: 'Tunnels',
}

/** Whether the account can be used right now: a token the provider accepts and an active account. */
export function usable(
    provider: Pick<NetworkDnsProvider, 'isActive' | 'status' | 'tokenState'>
): boolean {
    return (
        provider.isActive &&
        provider.tokenState !== 'rejected' &&
        (provider.status === 'connected' || provider.status === 'degraded')
    )
}

/** The URL of a provider's pages. Every Network provider link is built here. */
export function providerHref(
    providerId: string,
    page?: 'zones' | 'domains' | 'tunnels',
    rest?: string
): string {
    if (page === undefined) return NetworkProvidersProviderId({ providerId })
    if (page === 'zones')
        return rest === undefined
            ? NetworkProvidersProviderIdZones({ providerId })
            : NetworkProvidersProviderIdZonesZoneId({
                  providerId,
                  zoneId: rest,
              })
    if (page === 'domains') {
        const base = NetworkProvidersProviderIdDomains({ providerId })
        return rest === undefined ? base : `${base}/${encodeURIComponent(rest)}`
    }
    const base = NetworkProvidersProviderIdTunnels({ providerId })
    return rest === undefined ? base : `${base}/${encodeURIComponent(rest)}`
}

export type DnsCredentialField =
    | 'apiToken'
    | 'accessKeyId'
    | 'secretAccessKey'
    | 'sessionToken'
    | 'region'
    | 'endpoint'
    | 'hostedZoneId'

/** Write-only credential fields a provider kind accepts (shown in the add/replace forms). */
export function credentialFieldsOf(providerType: string): DnsCredentialField[] {
    return providerType.trim().toLowerCase() === 'route53'
        ? [
              'accessKeyId',
              'secretAccessKey',
              'sessionToken',
              'region',
              'endpoint',
              'hostedZoneId',
          ]
        : ['apiToken']
}

/**
 * Why the credentials typed for a provider kind are incomplete, or null. Mirrors the fleet's
 * capability requirements so the form refuses missing fields before a request; the fleet still
 * verifies them live and remains the enforcement point.
 */
export function credentialInputProblem(
    providerType: string,
    values: Partial<Record<DnsCredentialField, string | undefined>>
): string | null {
    const kind = providerType.trim().toLowerCase()
    if (kind === 'unsupported' || kind === '') {
        return 'Choose a supported provider'
    }
    if (kind === 'route53') {
        if ((values.accessKeyId ?? '').trim() === '') {
            return 'Enter the access key id'
        }
        if ((values.secretAccessKey ?? '').trim() === '') {
            return 'Enter the secret access key'
        }
        const endpoint = (values.endpoint ?? '').trim()
        if (endpoint !== '') {
            try {
                new URL(endpoint)
            } catch {
                return 'Enter the endpoint as a full URL'
            }
        }
        return null
    }
    if (kind === 'cloudflare') {
        return (values.apiToken ?? '').trim() === ''
            ? 'Enter the API token'
            : null
    }
    return `DNS provider '${providerType}' has no credential capability`
}

export const PROVIDERS_HREF = NetworkProviders()
