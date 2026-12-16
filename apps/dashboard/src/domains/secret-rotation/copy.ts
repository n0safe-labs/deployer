/**
 * Copy for the secret rotation screen.
 *
 * Kept in a `.ts` module so the `.tsx` screens contain no literal user-facing
 * copy and every string can move to the message catalogs later without
 * touching component structure.
 */
export const copy = {
    common: {
        placeholder: '—',
        tryAgain: 'Try again',
        refresh: 'Refresh',
        cancel: 'Cancel',
        close: 'Close',
        none: 'None',
        yes: 'Yes',
        no: 'No',
    },
    reads: {
        deniedTitle: 'Not available to your role',
        deniedMessage: (what: string): string =>
            `Your role cannot read ${what}. Ask someone who administers the platform if you need it.`,
        healthWhat: 'scheduler health',
        policiesWhat: 'rotation policies',
        policyWhat: 'this rotation policy',
        leasesWhat: 'rotation leases',
        runsWhat: 'rotation runs',
        staleTitle: 'This view may be out of date',
        staleMessage:
            'The last refresh failed, so you are seeing what was read before.',
        unreadTitle: 'Could not be read',
    },
    page: {
        title: 'Secret rotation',
        description:
            'Scheduled rotation policies, the leases they issue and their run ledger. Rotated credentials are revealed once and never shown again.',
        loadingLabel: 'Loading secret rotation',
        errorArea: 'secret rotation',
        refreshHealth: 'Refresh health',
        refreshPolicies: 'Refresh policies',
        readOnlyTitle: 'Read-only view',
        readOnlyHint:
            'Your role can view this screen but not change policies. The server still refuses any write your role does not hold.',
        healthSection: 'Scheduler health',
        policiesSection: 'Rotation policies',
    },
    status: {
        policy: {
            active: 'Active',
            paused: 'Paused',
            unsupported: 'Unsupported',
        },
        lease: {
            active: 'Active',
            expired: 'Expired',
            revoked: 'Revoked',
            rotation_failed: 'Rotation failed',
        },
        run: {
            running: 'Running',
            succeeded: 'Succeeded',
            failed: 'Failed',
            unsupported: 'Unsupported',
            skipped: 'Skipped',
        },
        health: {
            healthy: 'Healthy',
            stale: 'Stale',
            never_ran: 'Never ran',
        },
    },
    targetKinds: {
        environment_variable: 'Environment variable',
        api_key: 'API key',
        managed_database_user: 'Managed database user',
        provider_credential: 'Provider credential',
    },
    targetRef: {
        projectId: {
            label: 'Project id',
            placeholder: 'Project UUID',
        },
        environmentId: {
            label: 'Environment id',
            placeholder: 'Environment UUID',
        },
        variableId: {
            label: 'Variable id',
            placeholder: 'Variable UUID',
        },
        apiKeyId: {
            label: 'API key id',
            placeholder: 'API key UUID',
        },
        databaseId: {
            label: 'Database id',
            placeholder: 'Database UUID',
        },
        provider: {
            label: 'Provider',
            placeholder: 'Provider name',
        },
        credentialRef: {
            label: 'Credential reference',
            placeholder: 'Opaque credential reference',
        },
    },
    health: {
        title: 'Scheduler health',
        description:
            'Whether the rotation scheduler holds its lease and has produced a successful tick inside the grace window.',
        statusLabel: 'Status',
        reasonLabel: 'Reason',
        overdueLabel: 'Overdue policies',
        staleLabel: 'Stale policies',
        lastSuccessLabel: 'Last success',
        leaseOwnerLabel: 'Lease owner',
        leaseExpiresLabel: 'Lease expires',
        lastErrorLabel: 'Last error',
        graceLabel: 'Stale grace (seconds)',
        never: 'Never',
        none: 'None',
        reasonFallback: {
            healthy: 'A successful tick was recorded inside the grace window.',
            stale: 'The scheduler has not recorded a successful tick inside the grace window.',
            never_ran: 'No scheduler tick has been recorded yet.',
        },
        unreadTitle: 'Scheduler health not read',
        unreadMessage:
            'The scheduler health could not be read. This is not the same as healthy.',
        note: 'The server’s status is shown as reported. A tick that only acquired the lease never counts as a success.',
    },
    policies: {
        title: 'Rotation policies',
        caption: 'Rotation policies',
        description:
            'Each policy schedules one credential rotation and records its last outcome and next due time.',
        createButton: 'Create policy',
        count: (total: number): string =>
            `${String(total)} ${total === 1 ? 'policy' : 'policies'}`,
        filters: {
            targetKindLabel: 'Target kind filter',
            statusLabel: 'Status filter',
            allTargetKinds: 'All target kinds',
            allStatuses: 'All statuses',
        },
        columns: {
            name: 'Policy',
            kind: 'Target kind',
            target: 'Target reference',
            interval: 'Interval (s)',
            leaseTtl: 'Lease TTL (s)',
            status: 'Status',
            enabled: 'Enabled',
            lastRotated: 'Last rotated',
            nextRotation: 'Next rotation',
            lastOutcome: 'Last outcome',
        },
        emptyTitle: 'No rotation policies',
        emptyHint:
            'Create a policy to schedule credential rotation. Filters may also be hiding existing policies.',
        rowActionsLabel: (name: string): string => `Actions for ${name}`,
        actions: {
            view: 'View detail',
            edit: 'Edit policy',
            pause: 'Pause policy',
            resume: 'Resume policy',
            rotateNow: 'Rotate now',
            delete: 'Delete policy',
        },
        enabledOn: 'Enabled',
        enabledOff: 'Paused',
        never: 'Never',
        noOutcome: 'No run yet',
    },
    form: {
        createTitle: 'Create rotation policy',
        editTitle: 'Edit rotation policy',
        createDescription:
            'A policy tells the scheduler which credential to rotate and how often.',
        editDescription:
            'Saving uses the loaded row version. If another change landed first, the server refuses and the policy reloads.',
        submitCreate: 'Create policy',
        submitEdit: 'Save policy',
        fields: {
            name: {
                label: 'Name',
                hint: 'How this policy is listed in the console.',
            },
            targetKind: {
                label: 'Target kind',
                hint: 'What kind of credential this policy rotates.',
            },
            targetRef: {
                label: 'Target reference',
                hint: 'The ids the rotation adapter resolves. Enter ids only, never a credential value.',
            },
            intervalSeconds: {
                label: 'Interval (seconds)',
                hint: 'How often a successful rotation re-arms the policy. Minimum 60 seconds.',
            },
            leaseTtlSeconds: {
                label: 'Lease TTL (seconds)',
                hint: 'How long an issued lease is valid. 0 uses the interval.',
            },
            enabled: {
                label: 'Enabled',
                description:
                    'A disabled policy stays stored but is not due until enabled again.',
            },
            rowVersion: {
                label: 'Row version',
                hint: 'Sent with the save so a stale edit is refused.',
            },
        },
        rowVersionNote: (version: number): string =>
            `Saving with row version ${String(version)}.`,
        unsupportedKindTitle: 'Provider write dependency',
        unsupportedKindNote:
            'Provider credentials rotate through the saved Vault or Infisical provider. If that provider is missing, disabled or cannot write the reference, the run is recorded as failed or unsupported with the provider and manual rotation path named; it never claims rotation succeeded.',
        targetRefReadonly:
            'Target kind and reference cannot be changed after creation. Create a new policy for a different target.',
        validation: {
            nameRequired: 'Enter a policy name.',
            nameTooLong: 'Use 80 characters or fewer.',
            targetRefRequired: (label: string): string =>
                `Enter ${label.toLowerCase()}.`,
            targetRefTooLong: (label: string): string =>
                `${label} must be 256 characters or fewer.`,
            intervalInvalid: 'Use a whole number from 60 to 31536000 seconds.',
            leaseTtlInvalid: 'Use a whole number from 0 to 31536000 seconds.',
        },
        staleConflictTitle: 'Policy changed meanwhile',
        staleConflictMessage:
            'Another change updated this policy before your save. Close this form and reopen the policy to load the latest version, then save again.',
    },
    detail: {
        title: 'Policy detail',
        description:
            'The leases issued for this policy and the ledger of every scheduled or manual run.',
        back: 'Back to policies',
        loading: 'Loading policy…',
        missingWhat: 'this rotation policy',
        missingHint:
            'It may have been deleted, or the link may be from before it existed.',
        backToPolicies: 'Back to policies',
        fields: {
            id: 'Policy id',
            targetKind: 'Target kind',
            targetRef: 'Target reference',
            intervalSeconds: 'Interval (seconds)',
            leaseTtlSeconds: 'Lease TTL (seconds)',
            status: 'Status',
            enabled: 'Enabled',
            lastRotatedAt: 'Last rotated',
            nextRotationAt: 'Next rotation',
            lastOutcome: 'Last outcome',
            unsupportedReason: 'Unsupported reason',
            rowVersion: 'Row version',
            createdBy: 'Created by',
            createdAt: 'Created',
            updatedAt: 'Updated',
        },
        editButton: 'Edit policy',
        deleteButton: 'Delete policy',
        pauseButton: 'Pause policy',
        resumeButton: 'Resume policy',
        rotateNowLabel: 'Rotate now',
        rotateNowRunning: 'Rotating…',
        rotateNowTitle: 'Latest manual run',
        rotateNowOutcome: (status: string, error: string | null): string =>
            error === null || error === ''
                ? `The latest manual run ended with status ${status}.`
                : `The latest manual run ended with status ${status}: ${error}`,
        rotateNowSucceeded:
            'The rotation run succeeded and issued its outcome.',
        rotateNowNotSucceeded:
            'This run did not succeed. The status above is the server’s answer; it is not shown as healthy.',
        refreshDetail: 'Refresh detail',
        actionFailedTitle: 'Action did not complete',
        unsupportedTitle: 'Unsupported target',
        unsupportedMessage:
            'This policy is recorded as unsupported and does not retry on its own. Rotate the credential manually and recreate the policy when the target is ready.',
        leasesTitle: 'Leases',
        leasesCaption: 'Rotation leases for this policy',
        leasesDescription:
            'Each lease records the credential issued by a rotation, its lifetime and whether its one-time reveal was used.',
        leasesCount: (count: number): string =>
            `${String(count)} ${count === 1 ? 'lease' : 'leases'}`,
        leasesEmptyTitle: 'No leases yet',
        leasesEmptyHint:
            'A successful rotation issues a lease here. A failed rotation records the error on the run instead.',
        leaseColumns: {
            status: 'Status',
            issuedAt: 'Issued',
            expiresAt: 'Expires',
            hasCredential: 'One-time credential',
            revealedAt: 'Revealed',
            lastError: 'Last error',
            actions: 'Actions',
        },
        credentialAvailable: 'Available',
        credentialNone: 'None',
        notRevealed: 'Not revealed',
        revealed: 'Revealed',
        runsTitle: 'Run ledger',
        runsCaption: 'Rotation runs for this policy',
        runsDescription:
            'What happened on each scheduled or manual rotation attempt, including unsupported and failed outcomes.',
        runsCount: (count: number): string =>
            `${String(count)} ${count === 1 ? 'run' : 'runs'}`,
        runsEmptyTitle: 'No runs yet',
        runsEmptyHint:
            'Runs appear here after the scheduler ticks or a manual rotate-now action.',
        runColumns: {
            status: 'Status',
            attempt: 'Attempt',
            startedAt: 'Started',
            finishedAt: 'Finished',
            error: 'Error',
            lease: 'Lease',
            detail: 'Detail',
        },
    },
    delete: {
        title: (name: string): string => `Delete rotation policy ${name}?`,
        consequence:
            'Deleting the policy revokes its live lease and removes its stored history. This cannot be undone.',
        confirmLabel: 'Delete policy',
    },
    reveal: {
        title: 'Reveal one-time credential',
        description:
            'The runtime holds this lease credential sealed. Revealing it is recorded and a second reveal is refused.',
        action: 'Reveal credential',
        dialogTitle: 'One-time lease credential',
        dialogDescription:
            'The credential crossed the boundary once. It is not stored or cached by this screen.',
        warningTitle: 'This credential is shown once',
        warningMessage:
            'Copy it into the system that needs it now, then close this dialog. Closing clears it from this screen; the platform cannot show it again.',
        leaseLabel: 'Lease',
        revealedAtLabel: 'Revealed',
        credentialLabel: 'Revealed lease credential',
        stepUpAction: 'revealing a rotated credential',
        triggerButton: 'Reveal credential',
        doneButton: 'Done',
        errorTitles: {
            step_up_required: 'Passkey step-up required',
            step_up_unavailable: 'Identity step-up unavailable',
            forbidden: 'Reveal not allowed',
            conflict: 'Credential already revealed',
            other: 'Credential was not revealed',
        },
        errorHints: {
            step_up_required:
                'Verify with a passkey, then try the reveal again.',
            step_up_unavailable:
                'The identity service could not answer the step-up check. The credential stays sealed; try again when identity is available.',
            forbidden: 'This account may not reveal rotated credentials.',
            conflict: 'A lease credential can only be revealed once.',
            other: 'The server refused the reveal. The credential was not shown.',
        },
        notAvailableNoCredential:
            'This lease carries no one-time credential; its owner stores the value.',
        alreadyRevealed:
            'This lease credential was already revealed and cannot be shown again.',
    },
    toasts: {
        createLabel: 'Create rotation policy',
        createSuccess: 'Rotation policy created',
        updateLabel: 'Save rotation policy',
        updateSuccess: 'Rotation policy saved',
        deleteLabel: 'Delete rotation policy',
        deleteSuccess: 'Rotation policy deleted',
        rotateNowLabel: 'Rotate now',
        rotateNowSuccess: 'Rotation run succeeded',
        rotateNowFailure: (status: string, error: string | null): string =>
            error === null || error === ''
                ? `Rotation run ended with status ${status}`
                : `Rotation run ended with status ${status}: ${error}`,
    },
} as const
