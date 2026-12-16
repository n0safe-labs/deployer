import type { Tone } from '@deployer/ui/dashboard'

import type {
    GitConnectionAuthKind,
    GitConnectionStatus,
    GitProvider,
    GitProviderCapabilities,
    GitProviderConnection,
} from '@deployer/bff-contracts/modules/previews'

/**
 * The git-connections screen's vocabulary.
 *
 * The stored facts are fleet's: a provider, a credential kind, a base URL, the
 * account the last probe answered for and what the probe proved. This module
 * only names them for the screen; nothing here invents a stored value.
 */

export const GIT_PROVIDERS: readonly {
    value: GitProvider
    label: string
    /** The public API base URL; `''` means the field is required. */
    defaultBaseUrl: string
    placeholder: string
}[] = [
    {
        value: 'github',
        label: 'GitHub',
        defaultBaseUrl: 'https://api.github.com',
        placeholder: 'https://api.github.com',
    },
    {
        value: 'gitlab',
        label: 'GitLab',
        defaultBaseUrl: 'https://gitlab.com',
        placeholder: 'https://gitlab.com',
    },
    {
        value: 'bitbucket',
        label: 'Bitbucket',
        // The API root, not the web host: `/user` and the repository endpoints
        // are served under `api.bitbucket.org/2.0`.
        defaultBaseUrl: 'https://api.bitbucket.org/2.0',
        placeholder: 'https://api.bitbucket.org/2.0',
    },
    {
        value: 'gitea',
        label: 'Gitea',
        defaultBaseUrl: '',
        placeholder: 'https://gitea.example.com',
    },
]

export function providerLabel(provider: GitProvider): string {
    return (
        GIT_PROVIDERS.find((entry) => entry.value === provider)?.label ??
        'Git provider'
    )
}

/** The public default the server applies when the form leaves the URL empty. */
export function defaultBaseUrl(provider: GitProvider): string {
    return (
        GIT_PROVIDERS.find((entry) => entry.value === provider)
            ?.defaultBaseUrl ?? ''
    )
}

export function baseUrlPlaceholder(provider: GitProvider): string {
    return (
        GIT_PROVIDERS.find((entry) => entry.value === provider)?.placeholder ??
        'https://…'
    )
}

/** Gitea has no public SaaS host: a Gitea connection without an address is unusable. */
export function requiresBaseUrl(provider: GitProvider): boolean {
    return provider === 'gitea'
}

export const AUTH_KINDS: readonly {
    value: GitConnectionAuthKind
    label: string
}[] = [
    { value: 'app', label: 'GitHub App' },
    { value: 'token', label: 'Access token' },
    { value: 'app_password', label: 'Username and app password' },
]

export function authKindLabel(kind: GitConnectionAuthKind): string {
    return (
        AUTH_KINDS.find((entry) => entry.value === kind)?.label ?? 'Credential'
    )
}

/** Which credential kinds each provider actually supports. */
export function authKindsFor(
    provider: GitProvider
): readonly { value: GitConnectionAuthKind; label: string }[] {
    switch (provider) {
        case 'github':
            return [
                { value: 'app', label: 'GitHub App' },
                { value: 'token', label: 'Personal access token' },
            ]
        case 'gitlab':
            return [
                {
                    value: 'token',
                    label: 'Project or personal access token',
                },
            ]
        case 'bitbucket':
            return [
                { value: 'app_password', label: 'App password' },
                { value: 'token', label: 'Access token' },
            ]
        case 'gitea':
            return [{ value: 'token', label: 'Access token' }]
    }
}

export type CredentialField =
    | 'appId'
    | 'clientId'
    | 'clientSecret'
    | 'privateKey'
    | 'accessToken'
    | 'username'

export type AuthRequirements = Record<CredentialField, boolean>

/**
 * What a create form must collect for a provider/auth pair.
 *
 * The server is the validator (it answers one sentence when a field is
 * missing); this only keeps the form from offering a credential the provider
 * cannot use.
 */
export function authRequirements(
    provider: GitProvider,
    authKind: GitConnectionAuthKind
): AuthRequirements {
    const none: AuthRequirements = {
        appId: false,
        clientId: false,
        clientSecret: false,
        privateKey: false,
        accessToken: false,
        username: false,
    }
    if (provider === 'github' && authKind === 'app') {
        return {
            ...none,
            appId: true,
            clientId: true,
            clientSecret: true,
            privateKey: true,
        }
    }
    if (authKind === 'app_password') {
        return { ...none, username: true, accessToken: true }
    }
    return { ...none, accessToken: true }
}

export function connectionStatusTone(status: GitConnectionStatus): Tone {
    switch (status) {
        case 'connected':
            return 'live'
        case 'not_configured':
            return 'idle'
        case 'unauthorized':
        case 'error':
            return 'fault'
    }
}

export function connectionStatusLabel(status: GitConnectionStatus): string {
    switch (status) {
        case 'connected':
            return 'Connected'
        case 'not_configured':
            return 'Not configured'
        case 'unauthorized':
            return 'Unauthorized'
        case 'error':
            return 'Error'
    }
}

/**
 * Why a provider read cannot run through this connection, in the refusal
 * vocabulary of the status-check screen: `provider_not_connected` reads
 * "Provider not connected" and `provider_unauthorized` reads "Provider refused
 * the credential". `null` means the last probe proved the credential, so a
 * read may run. Screens must show this instead of firing the read and letting
 * a generic failure stand in for the typed state.
 */
export function connectionUnavailableLabel(
    status: GitConnectionStatus,
    provider?: GitProvider
): string | null {
    const who = provider === undefined ? 'Provider' : providerLabel(provider)
    switch (status) {
        case 'connected':
            return null
        case 'not_configured':
            return `${who} not connected`
        case 'unauthorized':
            return `${who} refused the credential`
        case 'error':
            return `${who} did not answer as configured`
    }
}

export const CAPABILITY_LABELS: Readonly<
    Record<keyof GitProviderCapabilities, string>
> = {
    repositoryRead: 'Repositories',
    branchRead: 'Branches',
    webhookRegistration: 'Webhooks',
    statusWrite: 'Commit statuses',
    checkRuns: 'Check runs',
}

export interface CapabilityLabel {
    key: keyof GitProviderCapabilities
    label: string
    /** What the last probe proved, never an assumption from the provider kind. */
    granted: boolean
}

export function capabilityLabels(
    capabilities: GitProviderCapabilities
): CapabilityLabel[] {
    return (
        Object.keys(CAPABILITY_LABELS) as (keyof GitProviderCapabilities)[]
    ).map((key) => ({
        key,
        label: CAPABILITY_LABELS[key],
        granted: capabilities[key],
    }))
}

export interface WebhookState {
    tone: Tone
    word: string
    detail: string
}

/** Whether a delivery can be verified at all, and where the provider was told to send it. */
export function webhookState(
    connection: Pick<GitProviderConnection, 'webhookConfigured' | 'webhookUrl'>
): WebhookState {
    if (!connection.webhookConfigured) {
        return {
            tone: 'idle',
            word: 'Not configured',
            detail: 'Register one for pull-request previews; without a secret a delivery cannot be verified.',
        }
    }
    if (connection.webhookUrl === null) {
        return {
            tone: 'idle',
            word: 'Secret stored',
            detail: 'A webhook secret is stored, but no provider-side webhook was recorded.',
        }
    }
    return { tone: 'live', word: 'Registered', detail: connection.webhookUrl }
}
