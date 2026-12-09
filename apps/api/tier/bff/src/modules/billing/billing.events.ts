/**
 * The result of applying one provider event.
 *
 * `ignored` is not an error: a provider sends event types this surface does not
 * act on (a customer update, an invoice draft). The webhook ledger records the
 * row as `ignored` and the delivery is acknowledged, so Stripe stops retrying a
 * decision that will not change.
 */
export type BillingProviderEventResult = {
    readonly outcome: 'processed' | 'ignored'
    readonly detail: string
}

export function processed(detail: string): BillingProviderEventResult {
    return { outcome: 'processed', detail }
}

export function ignored(detail: string): BillingProviderEventResult {
    return { outcome: 'ignored', detail }
}
