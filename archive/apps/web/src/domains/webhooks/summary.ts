import type { DeploymentRule } from '@deployer/contracts-entities'

export interface TriggerStatus {
    /** Active rules that react to this event, by what they do. */
    readonly deploy: number
    readonly preview: number
    readonly skip: number
    /** Rules that match the event but are switched off. */
    readonly inactive: number
}

/**
 * What each provider event does today, from the rules the API returned (WEB-085).
 *
 * A "connected" badge would be a lie if every rule for that event is inactive,
 * so the status is per event and counts only active rules.
 */
export function triggerStatus(
    rules: readonly DeploymentRule[]
): Record<DeploymentRule['event'], TriggerStatus> {
    const base = (): TriggerStatus => ({
        deploy: 0,
        preview: 0,
        skip: 0,
        inactive: 0,
    })
    const status = {
        push: base(),
        pull_request: base(),
        tag: base(),
    }
    for (const rule of rules) {
        const entry = status[rule.event]
        if (!rule.isActive) {
            status[rule.event] = { ...entry, inactive: entry.inactive + 1 }
            continue
        }
        const key =
            rule.action === 'deploy'
                ? 'deploy'
                : rule.action === 'preview'
                  ? 'preview'
                  : 'skip'
        status[rule.event] = { ...entry, [key]: entry[key] + 1 }
    }
    return status
}

/** A sentence an operator can act on: does a push deploy, and how many rules say so. */
export function describeTrigger(status: TriggerStatus): string {
    if (status.deploy + status.preview + status.skip === 0) {
        return status.inactive === 0
            ? 'no rule matches this event'
            : `${String(status.inactive)} rule(s) switched off`
    }
    const parts = [
        status.deploy > 0 ? `${String(status.deploy)} deploy` : '',
        status.preview > 0 ? `${String(status.preview)} preview` : '',
        status.skip > 0 ? `${String(status.skip)} skip` : '',
    ].filter((part) => part.length > 0)
    return `${parts.join(' · ')}${status.inactive > 0 ? ` · ${String(status.inactive)} off` : ''}`
}

/**
 * The inbound provider webhook URL, from the API's own reachability probe.
 *
 * There is no per-service deploy hook contract (WEB-085), so this is the only
 * webhook endpoint the platform actually serves.
 */
export function providerWebhookUrl(publicUrl: string | null): string | null {
    if (publicUrl === null || publicUrl.trim() === '') return null
    return `${publicUrl.replace(/\/+$/, '')}/webhooks/github`
}
