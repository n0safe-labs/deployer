/**
 * Copy for the runbooks screens.
 *
 * Kept in a `.ts` module so every user-facing string can be migrated to the
 * message catalogs without touching the `.tsx` screens.
 */
export const copy = {
    routes: {
        loadingCatalogue: 'Loading runbooks',
        loadingDetail: 'Loading runbook',
        loadingRunDetail: 'Loading runbook run',
        errorArea: 'runbooks',
    },
    common: {
        placeholder: '—',
        refresh: 'Refresh',
        create: 'Create runbook',
        edit: 'Edit runbook',
        save: 'Save runbook',
        createSubmit: 'Create runbook',
        cancel: 'Cancel',
        backToRunbooks: 'Back to runbooks',
        backToRunbook: 'Back to runbook',
        loading: 'Loading…',
        none: 'Not set',
        unknown: 'Unknown',
        open: 'Open',
        colon: ': ',
        separator: ' · ',
    },
    model: {
        redacted: '[redacted]',
        timedOut: 'Timed out',
        actorUnknown: 'Unknown actor',
        attempts: (count: number): string =>
            `${String(count)} ${count === 1 ? 'attempt' : 'attempts'}`,
        duration: (milliseconds: number): string =>
            milliseconds >= 1000
                ? `${String(Math.round(milliseconds / 100) / 10)}s`
                : `${String(Math.round(milliseconds))}ms`,
    },
    status: {
        run: {
            pending_approval: 'Pending approval',
            queued: 'Queued',
            running: 'Running',
            succeeded: 'Succeeded',
            partial: 'Partial failure',
            failed: 'Failed',
            cancelled: 'Cancelled',
            dry_run: 'Dry run',
        },
        action: {
            pending: 'Pending',
            running: 'Running',
            succeeded: 'Succeeded',
            failed: 'Failed',
            skipped: 'Skipped',
            dry_run: 'Dry run',
            unsupported: 'Unsupported (no effect)',
        },
        approval: {
            pending: 'Pending',
            approved: 'Approved',
            rejected: 'Rejected',
            expired: 'Expired',
        },
        runbook: {
            enabled: 'Enabled',
            disabled: 'Disabled',
            warning: 'Configuration warning',
        },
    },
    trigger: {
        manual: 'Manual',
        alert: 'Alert',
        incident: 'Incident',
        schedule: 'Schedule',
        webhook: 'Webhook',
    },
    actionKind: {
        restart: 'Restart',
        redeploy: 'Redeploy',
        scale: 'Scale',
        rollback: 'Rollback',
        run_command: 'Run command',
        webhook: 'Webhook',
        approval: 'Approval gate',
        wait: 'Wait',
    },
    approval: {
        expiresIn: (value: string): string => `Expires in ${value}`,
        expiredAgo: (value: string): string => `Expired ${value} ago`,
        noExpiry: 'No expiry',
        expiryUnknown: 'Expiry unreadable',
        statusWord: (word: string): string => word,
        awaitingDecision: 'Waiting for an approver on the runbook’s list.',
        commentLabel: 'Decision comment',
        commentHint: 'Optional; recorded with the approval decision.',
        commentPlaceholder: 'Why you approved or rejected this run',
        approve: 'Approve run',
        reject: 'Reject run',
        approving: 'Approving…',
        rejecting: 'Rejecting…',
        decidedBy: (who: string): string => `Decided by ${who}`,
        requestedBy: (who: string): string => `Requested by ${who}`,
        approvers: (names: readonly string[]): string =>
            `Listed approvers: ${names.length === 0 ? 'none' : names.join(', ')}`,
        noApproval: 'This run did not require approval.',
        forbidden:
            'The server refused this decision for your account. Only a listed approver with platform operator access may decide.',
        expiredHint:
            'The approval window has passed; the runtime refuses decisions on an expired approval.',
        decisionSaved: 'Approval decision recorded.',
    },
    catalogue: {
        title: 'Runbooks',
        description:
            'Executable remediation with an ordered action list, approvals, dry runs and an honest run ledger. The runtime enforces access, approvals, retries and dry-run semantics.',
        caption: 'Runbooks',
        createHint:
            'A runbook is curated configuration; runs record what actually happened.',
        filterTrigger: 'Trigger',
        filterTriggerAll: 'All triggers',
        filterLimit: 'Rows',
        limitOption: (count: number): string => String(count),
        emptyTitle: 'No runbooks yet',
        emptyHint:
            'Create a runbook to define a trigger and an ordered list of actions.',
        what: 'runbooks',
        deniedTitle: 'Not available to your role',
        deniedMessage:
            'Your role cannot read runbooks. Ask someone who administers the platform if you need it.',
        columns: {
            name: 'Runbook',
            state: 'State',
            trigger: 'Trigger',
            warning: 'Warning',
            nextRun: 'Next run',
            updated: 'Updated',
        },
        warning: 'Not runnable as configured',
        noWarning: '—',
        disabledNote: 'Disabled',
        openLabel: (name: string): string => `Open ${name}`,
        actions: 'Edit',
        view: 'Open runbook',
        count: (count: number): string =>
            `${String(count)} ${count === 1 ? 'runbook' : 'runbooks'}`,
    },
    detail: {
        titleFallback: 'Runbook',
        missingWhat: 'this runbook',
        deniedTitle: 'Not available to your role',
        deniedMessage:
            'Your role cannot read this runbook. Ask someone who administers the platform if you need it.',
        warningTitle: 'Configuration warning',
        warningHint:
            'The runtime reports this runbook is not runnable as configured. Fix the configuration before relying on its trigger.',
        factsTitle: 'Runbook',
        fields: {
            name: 'Name',
            description: 'Description',
            state: 'State',
            trigger: 'Trigger',
            triggerConfig: 'Trigger configuration',
            project: 'Project',
            service: 'Service',
            approval: 'Approval required',
            approvers: 'Approvers',
            approversNone: 'None',
            dryRunDefault: 'Dry run by default',
            retries: 'Retry limit',
            timeout: 'Timeout',
            nextRun: 'Next run',
            rowVersion: 'Version',
            updated: 'Updated',
            createdBy: 'Created by',
        },
        yes: 'Yes',
        no: 'No',
        triggerValue: (trigger: string): string => `${trigger} trigger`,
        count: (count: number): string =>
            `${String(count)} ${count === 1 ? 'run' : 'runs'}`,
        timeoutValue: (seconds: number): string => `${String(seconds)}s`,
        retriesValue: (count: number): string =>
            `${String(count)} ${count === 1 ? 'retry' : 'retries'}`,
        actionsTitle: 'Actions',
        actionsDescription:
            'Ordered actions in execution order. Secrets are redacted by the runtime on reads.',
        actionsCaption: 'Runbook actions',
        actionColumns: {
            position: 'Order',
            kind: 'Kind',
            config: 'Configuration (redacted)',
            continue: 'Continue on failure',
            retries: 'Retries',
            timeout: 'Timeout',
        },
        noActions: 'No actions configured.',
        configEmpty: 'No configuration',
        redactionNote:
            'Redacted values never leave the runtime raw; secrets must be re-entered in the editor if changed.',
        runsTitle: 'Runs',
        runsDescription:
            'Every execution, newest first. Manual refresh is bounded; no polling loop runs here.',
        runsCaption: 'Runbook runs',
        noRuns: 'No runs yet.',
        runColumns: {
            status: 'Status',
            trigger: 'Trigger',
            dryRun: 'Dry run',
            actor: 'Actor',
            started: 'Started',
            created: 'Created',
            error: 'Error',
            actions: 'Actions',
        },
        pendingTitle: 'Pending approvals',
        pendingHint:
            'The runtime refuses a decision from anyone not on the listed approvers; a refusal is shown here.',
        what: 'this runbook',
        runLink: 'Open run',
        runLinkLabel: (id: string): string => `Open run ${id}`,
        triggerTitle: 'Run now',
        triggerDescription:
            'Trigger a manual run. Dry run plans each action without writing side effects.',
        dryRunToggle: 'Dry run (plan only)',
        triggerButton: 'Run runbook',
        triggering: 'Starting run…',
        triggerSuccess: (dryRun: boolean): string =>
            dryRun ? 'Dry run queued' : 'Run queued',
        pendingApprovalNotice:
            'The runtime created a run pending approval. It will not execute until an approver on the list decides.',
        runStartedLink: 'Open run',
        editButton: 'Edit runbook',
        deleteButton: 'Delete runbook',
        deleteConfirmTitle: (name: string): string =>
            `Delete runbook “${name}”?`,
        deleteConfirmDescription:
            'The runbook and its configuration are removed. This cannot be undone.',
        deleteSuccess: 'Runbook deleted',
    },
    editor: {
        createTitle: 'Create runbook',
        createHint:
            'Define the trigger, approvals and ordered actions; the runtime keeps the rules.',
        editTitle: 'Edit runbook',
        description:
            'The runtime owns validation, approval gating, retries, dry runs and redaction. Saving sends the configuration and the expected row version.',
        sections: {
            basics: 'Basics',
            trigger: 'Trigger',
            approval: 'Approval and safety',
            actions: 'Actions',
        },
        fields: {
            name: 'Name',
            nameHint:
                'Letters, digits, spaces, _, . and -, starting with a letter or digit.',
            description: 'Description',
            descriptionHint: 'Optional; what this runbook is for.',
            projectId: 'Project id',
            projectIdHint: 'Optional project scope (fixed after creation).',
            serviceId: 'Service id',
            serviceIdHint: 'Optional service scope (fixed after creation).',
            enabled: 'Enabled',
            triggerKind: 'Trigger kind',
            scheduleExpression: 'Cron expression',
            scheduleExpressionHint:
                'Five-field cron; validated by the runtime.',
            scheduleTimezone: 'Timezone',
            scheduleTimezoneHint:
                'IANA timezone, for example UTC or Europe/Berlin.',
            dedupeKey: 'Dedupe key',
            dedupeKeyHint:
                'Optional alert, incident or inbound webhook dedupe key or pattern.',
            approvalTtlSeconds: 'Approval TTL (seconds)',
            approvalTtlSecondsHint:
                'Optional; defaults to the runtime’s one hour.',
            approvalRequired: 'Approval required',
            approverUserIds: 'Approver user ids',
            approverUserIdsHint:
                'Comma-separated account ids allowed to approve runs.',
            dryRunDefault: 'Dry run by default',
            retryLimit: 'Retry limit',
            timeoutSeconds: 'Timeout (seconds)',
            actionKind: 'Action kind',
            actionConfig: 'Config JSON',
            actionConfigHint:
                'A JSON object for this action kind. Approval needs approverUserIds (non-empty) and optional ttlSeconds; wait needs seconds (1–3600).',
            continueOnFailure: 'Continue on failure',
            retries: 'Retries',
            actionTimeoutSeconds:
                'Timeout (seconds, blank uses runbook timeout)',
        },
        placeholders: {
            name: 'Recover API',
            description: 'What this runbook does',
            projectId: 'project-id',
            serviceId: '00000000-0000-0000-0000-000000000000',
            scheduleExpression: '0 3 * * *',
            scheduleTimezone: 'UTC',
            dedupeKey: 'api-recovery',
            approvalTtlSeconds: '3600',
            approverUserIds: 'user-id-1, user-id-2',
            retryLimit: '0',
            timeoutSeconds: '300',
            actionConfig: '{}',
            actionRetries: '0',
        },
        actions: {
            title: 'Ordered actions',
            description:
                'Actions run in this order. Reordering is one atomic replacement; redacted configuration must be re-entered if changed.',
            add: 'Add action',
            remove: 'Remove',
            removeLabel: (index: number): string =>
                `Remove action ${String(index + 1)}`,
            moveUp: 'Move up',
            moveDown: 'Move down',
            moveUpLabel: (index: number): string =>
                `Move action ${String(index + 1)} up`,
            moveDownLabel: (index: number): string =>
                `Move action ${String(index + 1)} down`,
            empty: 'No actions yet. Add one below.',
            itemTitle: (index: number, kind: string): string =>
                `Action ${String(index + 1)} · ${kind}`,
        },
        errors: {
            title: 'The form has errors',
            name: 'Name must be 1–120 characters: letters, digits, spaces, _, . and -, starting with a letter or digit.',
            description: 'Description must be at most 4000 characters.',
            projectId: 'Project id must be at most 64 characters.',
            serviceId: 'Service id must be a UUID.',
            scheduleExpression: 'A schedule trigger needs a cron expression.',
            scheduleTimezone: 'A schedule trigger needs a timezone.',
            dedupeKey: 'Dedupe key must be at most 200 characters.',
            approvalTtlSeconds:
                'Approval TTL must be a positive integer number of seconds.',
            approverUserIds:
                'Approver ids must be comma-separated values of at most 128 characters, at most 50 entries.',
            retryLimit: 'Retry limit must be an integer between 0 and 20.',
            timeoutSeconds:
                'Timeout must be an integer between 1 and 86400 seconds.',
            actionLimit: 'At most 50 actions.',
            actionConfig: (index: number): string =>
                `Action ${String(index + 1)}: config must be a JSON object.`,
            actionRetries: (index: number): string =>
                `Action ${String(index + 1)}: retries must be an integer between 0 and 20.`,
            actionTimeout: (index: number): string =>
                `Action ${String(index + 1)}: timeout must be blank or an integer between 1 and 86400.`,
            rowVersion: 'The row version must be a positive integer.',
            staleConflict:
                'The runbook changed since you opened it. Reload the latest version before saving.',
        },
        triggerSummary: {
            manual: 'Manual triggers need no extra configuration.',
            alert: 'Alert trigger: optional dedupe key and approval TTL.',
            incident: 'Incident trigger: optional dedupe key and approval TTL.',
            schedule: 'Schedule trigger: cron expression and timezone.',
            webhook:
                'Webhook trigger: inbound webhook endpoints dispatch here; optional dedupe key or pattern and approval TTL.',
        },
        createSuccess: 'Runbook created',
        updateSuccess: 'Runbook saved',
        fixedScopeNote: 'Project and service scope are fixed after creation.',
    },
    run: {
        title: 'Run detail',
        what: 'this run',
        missingWhat: 'this run',
        countLabels: {
            total: 'Total actions',
            succeeded: 'Succeeded',
            failed: 'Failed',
            skipped: 'Skipped',
            unsupported: 'Unsupported',
            dryRun: 'Dry runs',
        },
        deniedTitle: 'Not available to your role',
        deniedMessage:
            'Your role cannot read this run. Ask someone who administers the platform if you need it.',
        summaryTitle: 'Run summary',
        fields: {
            status: 'Status',
            trigger: 'Trigger',
            dryRun: 'Dry run',
            actor: 'Actor',
            started: 'Started',
            finished: 'Finished',
            created: 'Created',
            error: 'Error',
            runbook: 'Runbook',
            approval: 'Approval',
        },
        yes: 'Yes',
        no: 'No',
        summaryCountsTitle: 'Outcome counts',
        noSummaryCounts: 'No outcome counts recorded.',
        actionsTitle: 'Action runs',
        actionsDescription:
            'Each action’s recorded status, attempts, error and redacted outcome. Unsupported actions never render as success.',
        actionsCaption: 'Action runs',
        actionColumns: {
            position: 'Order',
            kind: 'Kind',
            status: 'Status',
            attempts: 'Attempts',
            error: 'Error',
            outcome: 'Outcome',
        },
        outcome: {
            summary: 'Summary',
            error: 'Error',
            timedOut: 'Timed out',
            attempts: 'Attempts',
            duration: 'Duration',
            details: 'Details',
            none: 'No outcome recorded yet.',
        },
        eventsTitle: 'Events',
        eventsDescription: 'Append-only timeline for this run.',
        eventsCaption: 'Run events',
        eventColumns: {
            kind: 'Event',
            actor: 'Actor',
            detail: 'Detail',
            created: 'When',
        },
        noEvents: 'No events recorded.',
        approvalTitle: 'Approval',
        approvalDescription:
            'Approval is decided on the server by a listed approver before an expired or unapproved run can execute.',
        cancelButton: 'Cancel run',
        cancelling: 'Cancelling…',
        cancelSuccess: 'Run cancelled',
        cancelOnlyActive:
            'Only a pending, queued or running run can be cancelled.',
        approveSuccess: 'Run approved',
        rejectSuccess: 'Run rejected',
        backLink: 'Back to runbook',
        refreshLabel: 'Refresh run',
    },
    error: {
        readDeniedTitle: 'Not available to your role',
        readDeniedMessage: (what: string): string =>
            `Your role cannot read ${what}. Ask someone who administers the platform if you need it.`,
        staleTitle: 'This view may be out of date',
        staleMessage:
            'The last refresh failed, so you are seeing what was read before.',
    },
    toasts: {
        triggerLabel: 'Run runbook',
        triggerSuccess: 'Run triggered',
        approveLabel: 'Approve run',
        rejectLabel: 'Reject run',
        cancelLabel: 'Cancel run',
        createLabel: 'Create runbook',
        updateLabel: 'Save runbook',
        deleteLabel: 'Delete runbook',
        replaceActionsLabel: 'Replace actions',
    },
} as const
