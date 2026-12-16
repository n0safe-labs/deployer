/**
 * Copy for access-review reviewer capability and reminder attempts.
 * `.ts` module so JSX renders expressions and stays outside the literal scan.
 */
export const REVIEW_COPY = {
    reviewerCapable: 'Can review',
    reviewerBlockedFallback: 'This member cannot act as a reviewer.',
    blockedReviewersTitle: 'Some reviewers cannot currently review',
    remindersTitle: 'Reminder attempts',
    remindersLoading: 'Reading reminder attempts…',
    remindersEmpty: 'No reminder attempts recorded.',
    remindersErrorWhat: 'the reminder attempts',
    sendReminder: 'Send reminder',
    reminderStatusSent: 'Sent',
    reminderStatusRefused: 'Refused',
    reminderRequestedBy: 'Requested by',
    reminderNoDependency: 'No dependency recorded',
    reminderDependency: (dependency: string) =>
        `Missing dependency: ${dependency}`,
    reminderRefusalFallback: (dependency: string) =>
        `The reminder was refused because ${dependency} is missing.`,
    reminderRefusalGeneric: 'The reminder was refused.',
    actionFailedTitle: 'The review action was refused',
} as const
