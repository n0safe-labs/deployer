/**
 * Copy for the platform audit screen, its retention enforcement ledger and the legal-hold
 * governance flow. Kept in a `.ts` module so new JSX copy stays outside the literal-copy gate.
 */
export const AUDIT_COPY = {
    correlationLabel: 'Correlation id',
    correlationPlaceholder: 'correlation id',
    requestLabel: 'Request id',
    requestPlaceholder: 'request id',
    traceparentLabel: 'Traceparent',
    traceparentPlaceholder: '00-…-…-01',
    correlationDetailLabel: 'Correlation id',
    requestDetailLabel: 'Request id',
    traceparentDetailLabel: 'Traceparent',
} as const

export const RETENTION_COPY = {
    dryRun: 'Dry run',
    dryRunOutcomesTitle: 'Last dry-run outcomes',
    eligibleLabel: 'eligible',
    triggerPrefix: 'trigger',
    runtimeLogsDegradedTitle: 'Runtime logs were not checked',
    runtimeLogsDegradedNote:
        'The runtime log retention owner is not exposed to the BFF; runtime logs were not checked.',
    runtimeLogsScopeNote:
        'The runtime log retention owner is not exposed to the BFF; enforcement reports this scope degraded instead of pretending logs were checked.',
    organizationHeader: 'Organization',
    platformOrg: 'Platform',
    decisionHeader: 'Decision',
    pendingDecision: 'Awaiting approval',
    requestedByPrefix: 'Requested by',
    approvedByPrefix: 'Approved by',
    rejectedByPrefix: 'Rejected by',
    releasedByPrefix: 'Released by',
    holdStatus: {
        pending: 'Pending',
        active: 'Active',
        rejected: 'Rejected',
        released: 'Released',
    },
    approve: 'Approve',
    reject: 'Reject',
    approveHoldTitle: 'Approve this legal hold',
    approveHoldDescription:
        'Approving activates the hold and freezes matching evidence until it is released. The requester cannot approve their own hold.',
    approveHoldSubmit: 'Approve hold',
    approveReasonLabel: 'Approval note (optional)',
    approveReasonHint: 'Recorded with the approval decision.',
    approveReasonPlaceholder: 'Why this hold is approved',
    approveHoldFailed: 'The hold could not be approved.',
    rejectHoldTitle: 'Reject this legal hold',
    rejectHoldDescription:
        'Rejecting closes the request. The hold stays in history with who rejected it and why. A reason is required.',
    rejectHoldSubmit: 'Reject hold',
    rejectReasonLabel: 'Rejection reason',
    rejectReasonHint: 'Required. Recorded with the rejection.',
    rejectReasonPlaceholder: 'Why this hold is refused',
    rejectHoldFailed: 'The hold could not be rejected.',
    releaseHoldFailed: 'The hold could not be released.',
    organizationIdLabel: 'Organization id',
    organizationIdHint:
        'Leave blank for a platform-wide hold; organization id scopes visibility and approval.',
    organizationIdPlaceholder: 'organization id',
    pendingHoldNote:
        'A hold starts pending; another administrator must approve it.',
    enforcementFinished: 'Retention enforcement finished',
    enforcementFinishedWith: (failed: number, degraded: number): string =>
        `Retention enforcement finished with ${String(failed)} failed and ${String(degraded)} degraded scope${failed + degraded === 1 ? '' : 's'}`,
    runTrigger: {
        scheduled: 'Scheduled',
        manual: 'Manual',
        dry_run: 'Dry run',
    },
    counts: {
        eligible: 'eligible',
        deleted: 'deleted',
        blockedByHold: 'blocked by hold',
    },
} as const
