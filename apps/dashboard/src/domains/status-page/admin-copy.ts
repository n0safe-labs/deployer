/**
 * Copy for the status-page subscriber administration panel (H10 F3).
 *
 * Kept in a `.ts` module so the TSX panel contains no unlisted JSX literals
 * (the literal-copy scan only covers JSX positions).
 */
export const STATUS_PAGE_ADMIN_COPY = {
    panelTitle: 'Subscribers',
    panelDescription:
        'People and endpoints following this page. Addresses are masked, token hashes are never returned, and resend only rotates a confirmation link after a real delivery succeeds.',
    panelMeta: (count: number): string =>
        `${String(count)} ${count === 1 ? 'subscriber' : 'subscribers'}`,
    rootLoading: 'Loading the services tree…',
    treeErrorWhat: 'the services tree',
    loading: 'Loading subscribers…',
    readErrorWhat: 'the status page subscribers',
    emptyTitle: 'No subscribers yet',
    emptyHint:
        'A visitor subscribes from the public page. Pending rows appear here until confirmed, unsubscribed or suppressed.',
    errorTitle: 'Subscriber action refused',
    filters: {
        queryLabel: 'Search subscribers',
        queryPlaceholder: 'Email or webhook address',
        statusLabel: 'Status',
        channelLabel: 'Channel',
        allStatuses: 'All statuses',
        allChannels: 'All channels',
    },
    channel: {
        email: 'Email',
        webhook: 'Webhook',
    },
    status: {
        pending: 'Pending confirmation',
        confirmed: 'Confirmed',
        unsubscribed: 'Unsubscribed',
    },
    suppression: {
        active: 'Suppressed',
        inactive: 'Not suppressed',
        reason: (reason: string): string => `Reason: ${reason}`,
        by: (label: string | null): string =>
            label === null
                ? 'Suppressed by operator'
                : `Suppressed by ${label}`,
    },
    createdAtLabel: 'Subscribed',
    confirmedAtLabel: 'Confirmed',
    unsubscribedAtLabel: 'Unsubscribed',
    expiresAtLabel: 'Confirmation expires',
    hashLabel: 'Address hash',
    rowNote:
        'The raw address and token hashes stay on the server; only the masked form and hash are shown.',
    actions: {
        verify: 'Verify',
        remove: 'Remove',
        resend: 'Resend confirmation',
        suppress: 'Suppress',
        unsuppress: 'Unsuppress',
    },
} as const
