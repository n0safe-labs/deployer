'use client'

import {
    Button,
    EmptyState,
    InlineAlert,
    Panel,
    StatusMark,
} from '@deployer/ui/dashboard'

import { OFFLINE_OUTBOX_COPY } from '../copy'
import { useOutbox } from '../hooks'
import { outboxItemsView, outboxSummary } from '../model'

/**
 * The visible ledger of offline actions: status word plus glyph for every
 * queued, in-flight, retried, failed, conflicted, expired or sent item, with
 * retry/remove actions, expiry, the honest not-applied-until-confirmed note
 * and the online-only rule for deploy/rollback/delete.
 *
 * Mount it once where the operator can see it (e.g. next to the inbox/approval
 * surface or globally in the app shell). All visible copy comes from
 * `../copy` as expressions so no raw JSX literals reach the copy scan.
 */
export function OutboxStatusPanel({
    className,
    hideWhenEmpty = false,
}: {
    readonly className?: string
    /** Keep the global mount quiet until there is a queued action or storage issue. */
    readonly hideWhenEmpty?: boolean
}) {
    const outbox = useOutbox()
    const now = Date.now()
    const views = outboxItemsView(outbox.items, now)
    const summary = outboxSummary(outbox.items)
    const copy = OFFLINE_OUTBOX_COPY

    if (
        hideWhenEmpty &&
        views.length === 0 &&
        outbox.persisted &&
        !outbox.droppedOnLoad
    ) {
        return null
    }

    return (
        <Panel
            title={copy.panelTitle}
            description={copy.panelDescription}
            className={className}
            actions={
                summary.succeeded > 0 ? (
                    <Button
                        size="sm"
                        variant="secondary"
                        onClick={outbox.clearSucceeded}
                    >
                        {copy.clearSucceeded}
                    </Button>
                ) : undefined
            }
        >
            <div className="space-y-4 p-4">
                <InlineAlert tone="info" title={copy.onlineOnlyTitle}>
                    {copy.onlineOnlyNotice}
                </InlineAlert>
                {outbox.persisted ? null : (
                    <InlineAlert tone="warn" title={copy.storageTitle}>
                        {copy.storageNotice}
                    </InlineAlert>
                )}
                {outbox.droppedOnLoad ? (
                    <InlineAlert tone="warn" title={copy.recoveredTitle}>
                        {copy.recoveredNotice}
                    </InlineAlert>
                ) : null}
                {views.length === 0 ? (
                    <EmptyState title={copy.emptyTitle} hint={copy.emptyHint} />
                ) : (
                    <ul className="divide-border divide-y">
                        {views.map((view) => (
                            <li
                                key={view.id}
                                className="space-y-2 py-3 first:pt-0 last:pb-0"
                            >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <StatusMark
                                            tone={view.statusTone}
                                            word={view.statusWord}
                                        />
                                        <span className="font-medium">
                                            {view.actionLabel}
                                        </span>
                                    </div>
                                    <span className="text-muted-foreground text-sm">
                                        {view.expiryLabel}
                                    </span>
                                </div>
                                <p className="text-sm">{view.summary}</p>
                                {view.notApplied ? (
                                    <p className="text-muted-foreground text-sm">
                                        {copy.notAppliedNotice}
                                    </p>
                                ) : null}
                                {view.attemptsLabel === null ? null : (
                                    <p className="text-muted-foreground text-xs">
                                        {view.attemptsLabel}
                                    </p>
                                )}
                                {view.lastError === null ? null : (
                                    <p className="text-sm">{view.lastError}</p>
                                )}
                                <p className="text-muted-foreground font-mono text-xs break-all">
                                    {view.idempotencyLabel}
                                </p>
                                <div className="flex flex-wrap gap-2">
                                    {view.canRetry ? (
                                        <Button
                                            size="sm"
                                            variant="secondary"
                                            aria-label={copy.retryAria(
                                                view.actionLabel
                                            )}
                                            onClick={() => {
                                                outbox.retry(view.id)
                                            }}
                                        >
                                            {copy.retry}
                                        </Button>
                                    ) : null}
                                    {view.canRemove ? (
                                        <Button
                                            size="sm"
                                            variant="quiet"
                                            aria-label={copy.removeAria(
                                                view.actionLabel
                                            )}
                                            onClick={() => {
                                                outbox.remove(view.id)
                                            }}
                                        >
                                            {copy.remove}
                                        </Button>
                                    ) : null}
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </Panel>
    )
}
