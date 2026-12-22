/**
 * Copy for the compact `/oncall` mobile screen.
 *
 * All user-visible text lives here so the route TSX contains no JSX literals.
 */
export const compactCopy = {
    page: {
        title: 'On-call',
        description:
            'Who is on call now, current overrides, the next handoff and the latest escalation attempts.',
        loadingLabel: 'Loading on-call',
        errorArea: 'on-call',
        refresh: 'Refresh',
        fullSettings: 'Full settings',
    },
    reads: {
        what: 'the on-call schedule',
        notFoundWhat: 'on-call settings record',
        notFoundHint:
            'The API answered that this platform has no on-call settings to read.',
        backToSettings: 'Back to settings',
        forbiddenTitle: 'Not permitted',
        forbiddenHint:
            'Your role cannot read the on-call schedule and escalation history.',
        staleTitle: 'This view may be out of date',
        staleMessage:
            'The last refresh failed, so you are seeing what was read before.',
    },
    common: {
        generated: 'Updated',
    },
    now: {
        title: 'On call now',
        description:
            'The rotation answer the pager uses right now. Overrides win while active.',
        emptyTitle: 'No schedules',
        emptyHint:
            'Add a schedule and at least one member in On-call settings so the escalation worker has somebody to page.',
        emptyAction: 'Open on-call settings',
        state: {
            covered: 'On call',
            nobody: 'Nobody',
            unknown: 'Unknown',
        },
        source: {
            override: 'Override',
            rotation: 'Rotation',
            none: 'No coverage',
        },
        disabled: 'Disabled',
        since: 'Since',
        until: 'Coverage',
        noUntil: 'No handoff scheduled',
        overrideReason: (reason: string): string =>
            `Override reason: ${reason}`,
    },
    overrides: {
        title: 'Current overrides',
        description: 'Bounded swaps active right now.',
        emptyTitle: 'No active overrides',
        emptyHint:
            'An override covers a schedule for its interval without changing the rotation.',
        schedule: 'Schedule',
        covering: 'Covering',
        starts: 'Starts',
        ends: 'Ends',
        reason: 'Reason',
    },
    handoff: {
        title: 'Upcoming handoff',
        description: 'When the current rotation coverage ends.',
        none: 'No handoff is scheduled for the current coverage.',
        schedule: 'Schedule',
        timezone: 'Timezone',
        person: 'Current person',
        until: 'Hands off',
    },
    attempts: {
        title: 'Latest escalation attempts',
        description: 'What the worker tried, newest first.',
        emptyTitle: 'No attempts yet',
        emptyHint: 'The worker records a row only when a step becomes due.',
        step: (stepPosition: number, cycle: number): string =>
            `Step ${String(stepPosition + 1)} · cycle ${String(cycle + 1)}`,
        policy: 'Policy',
    },
} as const
