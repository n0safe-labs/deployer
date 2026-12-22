/**
 * Copy for the node hardware/telemetry panel (H09 feature 2).
 *
 * Kept in a `.ts` module so the TSX contains no user-visible literals.
 */
export const nodeTelemetryCopy = {
    title: 'Hardware telemetry',
    description:
        'Hardware and OS facts reported by the node agent. Missing, stale or expired telemetry is marked as such and never shown as healthy.',
    refresh: 'Refresh',
    readWhat: 'this node’s hardware telemetry',
    notFoundWhat: 'hardware telemetry for this node',
    notFoundHint:
        'The node may have been removed, or the node agent has not reported a snapshot yet.',
    backToFleet: 'Back to the fleet',
    forbiddenTitle: 'Not permitted',
    forbiddenHint: 'Your role cannot read this node’s hardware telemetry.',
    staleReadTitle: 'This view may be out of date',
    staleReadMessage:
        'The last refresh failed, so you are seeing what was read before.',
    sourceLabel: 'Source agent',
    sourceValue: (identity: string, version: string): string =>
        `${identity} · ${version}`,
    noSource: 'Not reported',
    observedLabel: 'Observed',
    receivedLabel: 'Received',
    staleAge: (age: string): string => `Observed ${age} ago`,
    factsHeading: 'Reported facts',
    factUnknown: 'Unknown',
    missingHeading: 'Not reported',
    missingLine: (label: string, reason: string): string =>
        `${label}: ${reason}`,
    unknownReason: 'no reason was reported',
    emptyTitle: 'No hardware telemetry yet',
    emptyHint:
        'The node agent has not reported a valid hardware snapshot for this node.',
    redactedTitle: 'Redacted fields',
    redactedHint:
        'These fields were stripped by the node agent before the snapshot was uploaded.',
    redactedNone: 'The node agent did not report any redacted fields.',
    recentTitle: 'Recent snapshots',
    recentEmpty: 'No snapshot history has been recorded for this node.',
    freshness: {
        fresh: 'Fresh',
        stale: 'Stale',
        unknown: 'Unknown',
    },
} as const
