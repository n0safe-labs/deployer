/**
 * Copy for the offline action outbox. Kept out of JSX so the literal-copy gate
 * has nothing to list and every visible string is a variable expression.
 */

import {
    OUTBOX_MAX_ATTEMPTS,
    type QueueableOutboxKind,
} from '@/lib/offline/outbox'

export const OUTBOX_ACTION_LABELS: Record<QueueableOutboxKind, string> = {
    'comment.create': 'Post comment',
    'approval.decide': 'Decide approval',
    'incident.ack': 'Acknowledge incident',
}

export function outboxActionLabel(kind: QueueableOutboxKind): string {
    return OUTBOX_ACTION_LABELS[kind]
}

export const OFFLINE_OUTBOX_COPY = {
    actionLabels: OUTBOX_ACTION_LABELS,
    panelTitle: 'Offline actions',
    panelDescription:
        'Safe actions taken while offline. Each is revalidated against fresh server state before it is sent, and none is reported as applied until the server confirms it.',
    onlineOnlyNotice:
        'Deploy, rollback and delete stay online-only. They are never queued; reconnect, then run the action.',
    onlineOnlyTitle: 'Online-only actions are not listed here',
    storageTitle: 'Queue is not saved across reloads',
    storageNotice:
        'Browser storage refused the write (quota full or blocked). Queued actions stay in memory for this tab only and are lost on reload.',
    recoveredTitle: 'Some saved queue entries were unreadable',
    recoveredNotice:
        'Malformed or unrecognised saved entries were dropped instead of being guessed at.',
    emptyTitle: 'No offline actions are waiting',
    emptyHint:
        'Acknowledgements, comment posts and approval decisions made while offline appear here until they are sent, removed or expire.',
    clearSucceeded: 'Clear sent',
    retry: 'Retry',
    remove: 'Remove',
    retryAria: (action: string): string => `Retry ${action}`,
    removeAria: (action: string): string => `Remove ${action}`,
    attempts: (attempts: number): string =>
        `${String(attempts)} of ${String(OUTBOX_MAX_ATTEMPTS)} attempts`,
    idempotencyLabel: (key: string): string => `Idempotency key ${key}`,
    notAppliedNotice:
        'Queued only — not applied until the server mutation succeeds.',
    queuedNotApplied: (
        kind: QueueableOutboxKind,
        duplicate: boolean
    ): string =>
        duplicate
            ? `Offline — “${outboxActionLabel(kind)}” is already queued and not applied yet. It will be revalidated and sent when you reconnect.`
            : `Offline — “${outboxActionLabel(kind)}” was queued, not applied. It will be revalidated against fresh server state and sent when you reconnect.`,
    pendingStatusWord: 'Queued',
    sendingStatusWord: 'Sending',
    retryingStatusWord: 'Retrying',
    failedStatusWord: 'Failed',
    expiredStatusWord: 'Expired',
    conflictStatusWord: 'Conflict',
    succeededStatusWord: 'Sent',
    expiredDetail:
        'Expired before it could be sent. The target may have changed; nothing was sent.',
    conflictFallback:
        'The target changed while this action was queued; it was not sent.',
} as const
