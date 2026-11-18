import type { StatusValue } from '@/components/dashboard/status/vocabulary'

/** The provider fields this route reads. A contract provider row is assignable. */
export interface ProviderSummary {
    id: string
    name: string
    providerType: string
    isActive: boolean
    state: {
        status: 'ok' | 'error' | 'unknown'
        checkedAt: string | null
        accountId: string | null
        tokenValid: boolean | null
        error: string | null
    } | null
}

/**
 * One derivation of a provider's user-facing state, shared by the account
 * roster and the provider cards.
 *
 * The contract reports `ok | error | unknown`; the console vocabulary speaks
 * `connected | degraded | error | inactive | unknown`. An account that answered
 * but whose token is rejected is `degraded` (the credential still exists), not
 * `error` — the difference is whether anything can still work.
 */
export function providerWord(
    provider: ProviderSummary
): StatusValue<'provider'> {
    if (!provider.isActive) return 'inactive'
    if (provider.state === null) return 'unknown'
    if (provider.state.status === 'error') return 'error'
    if (provider.state.status === 'unknown') return 'unknown'
    return provider.state.tokenValid === false ? 'degraded' : 'connected'
}

/** Cloudflare is the only provider variant with a zone/record browser on this API. */
export function isZoneBrowsable(provider: ProviderSummary): boolean {
    return provider.providerType === 'cloudflare'
}
