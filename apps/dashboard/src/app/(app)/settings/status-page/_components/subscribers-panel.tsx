'use client'

import { InlineAlert, Panel } from '@deployer/ui/dashboard'

/**
 * Settings → Status page → Subscribers.
 *
 * There is no administrator subscribers-list procedure yet: the contract
 * carries the public `subscribe` / `confirmSubscription` / `unsubscribe`
 * writes only, deliberately token-free in every answer. Until a list lands,
 * this panel says so instead of rendering an invented empty table. When the
 * procedure exists, wire it in `domains/status-page/hooks.ts` and render the
 * rows here (channel, address, status, subscribed/confirmed times — never a
 * token; `StatusPageSubscriber` in the domain model is that row shape).
 */
export function SubscribersPanel() {
    return (
        <Panel
            title="Subscribers"
            description="People and endpoints following this page, once they confirm from the link they were sent."
        >
            <div className="px-4 py-6">
                <InlineAlert
                    tone="warn"
                    title="Subscribers cannot be listed yet"
                >
                    The API accepts subscriptions, confirmations and
                    unsubscribes, but has no administrator list procedure, so
                    this screen cannot show who subscribed. Nothing is hidden: a
                    visitor subscribes from the public page, and the panel will
                    list them as soon as the read exists.
                </InlineAlert>
            </div>
        </Panel>
    )
}
