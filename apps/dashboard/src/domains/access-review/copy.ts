/**
 * Copy for the H10 F2 access-review reminder + reviewer-access surfaces.
 * `.ts` module so JSX renders expressions only and the literal scan stays clean.
 */
export const ACCESS_REVIEW_EXTENSION_COPY = {
    reminderSettings: {
        title: 'Reminder delivery settings',
        description:
            'Schedule reminder emails to live capable reviewers of active reviews. Cadence and per-campaign caps are stored per organization; missing SMTP is recorded as a refused attempt, never as sent.',
        loading: 'Reading reminder settings…',
        readWhat: 'the reminder settings',
        readRefused: 'The reminder settings could not be read',
        writeRefused: 'Could not save reminder settings',
        enabledLabel: 'Send scheduled reminders',
        enabledHint:
            'Only active campaigns whose named reviewers are live organization owners or admins receive reminders.',
        cadenceLabel: 'Cadence (hours)',
        cadenceHint: 'Whole hours between 1 and 168 (7 days).',
        cadencePlaceholder: '24',
        maxLabel: 'Maximum reminders per campaign',
        maxHint: 'Whole number between 1 and 20.',
        maxPlaceholder: '5',
        save: 'Save reminder settings',
        reset: 'Reset',
        configured: 'Persisted for this organization',
        defaults: 'Using defaults (not enabled yet)',
        updated: (by: string, at: string) => `Last updated by ${by} at ${at}.`,
        neverUpdated: 'No persisted settings yet.',
        errors: {
            cadence: 'Enter whole hours between 1 and 168.',
            max: 'Enter a whole number between 1 and 20.',
        },
    },
    assignments: {
        title: 'Reviewer access links',
        description:
            'Create a scoped, expiring credential for a named reviewer. The token is shown once and only its hash is stored.',
        loading: 'Reading reviewer assignments…',
        readWhat: 'the reviewer assignments',
        readRefused: 'The reviewer assignments could not be read',
        createRefused: 'Could not create reviewer access',
        revokeRefused: 'Could not revoke reviewer access',
        reviewerLabel: 'Named reviewer',
        reviewerHint:
            'Only live organization owners/admins named on this campaign can receive a link.',
        reviewerPlaceholder: 'Choose a reviewer',
        noEligibleReviewers:
            'No named reviewer on this campaign is a live owner or admin.',
        expiresLabel: 'Expires in',
        expiresHint: 'Between 24 and 168 hours (7 days).',
        create: 'Create reviewer link',
        revoke: 'Revoke',
        empty: 'No reviewer access assignments yet.',
        tokenOnceTitle: 'Copy this reviewer link token now',
        tokenOnceDescription: (reviewer: string, expiresAt: string) =>
            `For ${reviewer}, expires ${expiresAt}. The token is not stored in plaintext and will not be listed again.`,
        tokenLabel: 'Reviewer token',
        copyToken: 'Copy token',
        copiedToken: 'Copied',
        createdBy: 'Created by',
        expires: 'Expires',
        status: 'Status',
        statusLabels: {
            active: 'Active',
            expired: 'Expired',
            revoked: 'Revoked',
        },
        expiry: {
            unknown: 'Unknown expiry',
            expired: 'Expired',
            hours: (hours: number) =>
                hours === 1
                    ? 'Expires in about 1 hour'
                    : `Expires in about ${String(hours)} hours`,
            days: (days: number) =>
                days === 1
                    ? 'Expires in about 1 day'
                    : `Expires in about ${String(days)} days`,
        },
        ttlLabels: {
            '24': '24 hours',
            '48': '48 hours',
            '72': '72 hours',
            '168': '7 days',
        },
        errors: {
            reviewer: 'Choose a named reviewer.',
            ttl: 'Choose an expiry between 24 and 168 hours.',
        },
    },
    reviewer: {
        title: 'Reviewer access',
        description:
            'Enter the scoped reviewer token you received. The server checks expiry, revocation, campaign binding and your live organization membership before returning items.',
        tokenLabel: 'Reviewer token',
        tokenHint: 'Paste the token exactly as shared by the administrator.',
        tokenPlaceholder: 'arv_…',
        load: 'Open review',
        logout: 'Use another token',
        loading: 'Loading assigned review…',
        readWhat: 'the assigned access review',
        lockedCampaignNotActive:
            'This review is not active; items are read-only.',
        lockedDuePassed:
            'This review passed its deadline; reviewer decisions are locked.',
        selfReviewBlocked:
            'You cannot decide your own access in a review. Ask another reviewer.',
        appliedBlocked: 'This grant was already revoked by the review.',
        revokeBlockedFallback: 'This grant cannot be revoked in a review.',
        decideRefused: 'The reviewer decision was refused',
        keep: 'Keep',
        revoke: 'Revoke',
        flag: 'Flag',
        noteLabel: 'Note',
        noteHint:
            'Reason required for a role revoke; recorded with the decision.',
        notePlaceholder: 'Optional note',
        progress: (total: number, decided: number, undecided: number) =>
            `${String(decided)} of ${String(total)} decided · ${String(undecided)} undecided`,
        due: 'Due',
        noDeadline: 'No deadline',
        role: 'Grant',
        decision: 'Decision',
        decisionLabels: {
            none: 'Undecided',
            keep: 'Keep',
            revoke: 'Revoke',
            flag: 'Flag',
        },
        selfLabel: 'Your own access',
        reasonLabel: 'Why this decision is blocked',
    },
} as const
