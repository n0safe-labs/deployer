import type {
    CdnCacheRule,
    CdnConfiguration,
    CdnProvider,
    CdnPurge,
    CdnPurgeBody,
    CdnPurgeKind,
    CdnPurgeReasonCode,
    CdnStatus,
} from '@deployer/bff-contracts/modules/cdn'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * Pure words for the CDN section.
 *
 * The state is the honest part: a configuration with `provider: 'none'` is
 * DECLARATIVE, never "active", and a refusal says "not sent". The list, the
 * sheet and the purge dialog all read these helpers.
 */

export const CDN_PROVIDERS: readonly {
    value: CdnProvider
    label: string
    hint: string
}[] = [
    {
        value: 'none',
        label: 'Declarative only',
        hint: 'Save and review the policy. No purge is sent; the screen says so.',
    },
    {
        value: 'http',
        label: 'HTTP purge provider',
        hint: 'POST purges to the configured endpoint. Requires CDN_PURGE_ENDPOINT and CDN_PURGE_TOKEN.',
    },
]

export function providerLabel(provider: CdnProvider): string {
    return (
        CDN_PROVIDERS.find((entry) => entry.value === provider)?.label ??
        provider
    )
}

export const CDN_REASON_LABELS: Record<CdnPurgeReasonCode, string> = {
    not_configured: 'No purge provider configured',
    provider_unreachable: 'Provider unreachable',
    provider_rejected: 'Provider rejected the purge',
    invalid_response: 'Provider answered without success',
    invalid_target: 'Target refused before sending',
}

export function purgeReasonLabel(code: CdnPurgeReasonCode): string {
    return CDN_REASON_LABELS[code]
}

/**
 * `providerConfigured` is the runtime's read of BOTH credentials. A `none`
 * provider is declarative regardless; an `http` provider without credentials
 * still cannot claim success.
 */
export function cdnConfigurationState(
    config: Pick<CdnConfiguration, 'provider' | 'enabled' | 'hostPublished'>,
    providerConfigured: boolean
): { tone: Tone; word: string; detail: string } {
    if (!config.enabled) {
        return {
            tone: 'idle',
            word: 'Disabled',
            detail: 'The policy is stored but marked disabled.',
        }
    }
    if (config.provider === 'none') {
        return {
            tone: 'idle',
            word: 'Declarative',
            detail: 'No purge provider: the policy is stored and nothing is applied.',
        }
    }
    if (!providerConfigured) {
        return {
            tone: 'idle',
            word: 'No credentials',
            detail: 'The HTTP provider is selected but its credentials are absent; purges are refused.',
        }
    }
    if (!config.hostPublished) {
        return {
            tone: 'motion',
            word: 'Host not published',
            detail: 'The policy is stored, but no active ingress publication serves this host.',
        }
    }
    return {
        tone: 'live',
        word: 'Configured',
        detail: 'The host is published and a purge provider is available.',
    }
}

export function ttlLabel(seconds: number): string {
    if (seconds === 0) return 'Not cached'
    if (seconds % 86_400 === 0) {
        return `${String(seconds / 86_400)}d`
    }
    if (seconds % 3_600 === 0) {
        return `${String(seconds / 3_600)}h`
    }
    if (seconds % 60 === 0) return `${String(seconds / 60)}m`
    return `${String(seconds)}s`
}

export function cacheRuleSummary(config: {
    defaultTtlSeconds: number
    cacheRules: readonly CdnCacheRule[]
}): string {
    const count = config.cacheRules.length
    return `${String(count)} ${count === 1 ? 'rule' : 'rules'} · default ${ttlLabel(config.defaultTtlSeconds)}`
}

/** The path list is display-only; the purge sends exactly what the dialog shows. */
export function purgeTargetsLabel(
    kind: CdnPurgeKind,
    targets: readonly string[]
): string {
    if (kind === 'all') return 'Everything on the host'
    return targets.join(', ')
}

function detailReason(detail: Record<string, unknown>): string | null {
    return typeof detail.reason === 'string' ? detail.reason : null
}

function statusCodeOf(detail: Record<string, unknown>): string | null {
    return typeof detail.statusCode === 'number'
        ? `HTTP ${String(detail.statusCode)}`
        : null
}

/** `refused` must read as "not sent", never as a green success. */
export function purgeOutcomeText(result: {
    outcome: 'purged' | 'refused' | 'failed'
    reasonCode: CdnPurgeReasonCode | null
    detail: Record<string, unknown>
}): string {
    if (result.outcome === 'purged') {
        return 'Purge accepted by the provider.'
    }
    const reason = detailReason(result.detail)
    if (result.outcome === 'refused') {
        if (result.reasonCode === 'not_configured') {
            return 'Not sent: no purge provider is configured. The configuration is declarative and the cache is unchanged.'
        }
        return `Not sent: ${reason ?? purgeReasonLabel(result.reasonCode ?? 'invalid_target')}`
    }
    const status = statusCodeOf(result.detail)
    if (result.reasonCode === 'provider_rejected') {
        return `The provider rejected the purge${status === null ? '' : ` (${status})`}. Nothing is claimed purged.`
    }
    if (result.reasonCode === 'provider_unreachable') {
        return `The provider could not be reached${reason === null ? '' : ` (${reason})`}. Nothing is claimed purged.`
    }
    return `The provider answered without a success marker. Nothing is claimed purged.`
}

export function purgeOutcomeTone(result: {
    outcome: 'purged' | 'refused' | 'failed'
}): Tone {
    if (result.outcome === 'purged') return 'live'
    if (result.outcome === 'refused') return 'idle'
    return 'fault'
}

export function purgeLedgerText(row: CdnPurge): string {
    if (row.outcome === 'purged') {
        return `${purgeTargetsLabel(row.kind, row.targets)} purged`
    }
    if (row.outcome === 'refused') {
        return `Not sent: ${detailReason(row.detail) ?? purgeReasonLabel(row.reasonCode ?? 'invalid_target')}`
    }
    return `Failed: ${row.reasonCode === null ? 'provider error' : purgeReasonLabel(row.reasonCode)}`
}

/**
 * Targets typed one per line (or comma-separated). Duplicates are kept so the
 * runtime's typed refusal is what the person sees, not a silent edit.
 */
export function parsePurgeTargets(text: string): string[] {
    return text
        .split(/[\n,]/)
        .map((target) => target.trim())
        .filter((target) => target !== '')
}

export function purgeBodyFromDraft(
    kind: CdnPurgeKind,
    targetsText: string
): CdnPurgeBody {
    return {
        kind,
        targets: kind === 'all' ? [] : parsePurgeTargets(targetsText),
    }
}

/** A client-side guard; the runtime remains the authority. */
export function purgeDraftIssue(
    kind: CdnPurgeKind,
    targetsText: string
): string | null {
    const targets = kind === 'all' ? [] : parsePurgeTargets(targetsText)
    if (kind !== 'all' && targets.length === 0) {
        return `Enter at least one ${kind}.`
    }
    if (kind === 'path' && !targets.every((target) => target.startsWith('/'))) {
        return 'Every path target must start with /.'
    }
    if (new Set(targets).size !== targets.length) {
        return 'A target may appear only once.'
    }
    return null
}

/** Comma-separated vary headers in the editor; names only. */
export function parseVaryHeaders(text: string): string[] {
    return text
        .split(',')
        .map((header) => header.trim())
        .filter((header) => header !== '')
}

export function varyHeadersText(
    headers: readonly string[] | undefined
): string {
    return headers === undefined ? '' : headers.join(', ')
}

/** The host list the status read returns, with the honest count. */
export function publishedHostSummary(status: CdnStatus): string {
    if (!status.publishedHostsKnown) {
        return 'Published ingress hosts could not be read.'
    }
    const published = status.hosts.filter((host) => host.published).length
    return `${String(published)} published ${published === 1 ? 'host' : 'hosts'}`
}
