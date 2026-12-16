/**
 * Copy for the previews operator surfaces (queue, access, bindings, manual
 * trigger, connection details and policy warnings).
 *
 * Kept in a `.ts` module so `.tsx` screens render these strings as values and
 * do not add new unlisted JSX copy.
 */
export const previewCopy = {
    common: {
        yes: 'Yes',
        no: 'No',
        none: 'None',
        close: 'Close',
        cancel: 'Cancel',
        loading: 'Reading…',
        notShown: 'Not reported',
    },
    filters: {
        service: 'Filter by service',
        connection: 'Filter by connection',
        everyService: 'Every service',
        everyConnection: 'Every connection',
        connectionDetails: 'Connection details',
    },
    page: {
        trigger: 'Trigger preview',
        triggerTitle: 'Trigger a preview',
        triggerDescription:
            'Start a preview by hand for a service and git-provider connection. The policy and protection checks still apply.',
        triggerSubmit: 'Trigger preview',
        triggerNoConnectionTitle: 'Git provider connection needed',
        triggerNoConnection:
            'Add a git provider connection in Settings → Integrations → Git before triggering a preview manually.',
        triggerFields: {
            service: { label: 'Service' },
            connection: { label: 'Git provider connection' },
            pullRequestNumber: {
                label: 'Pull request number',
                hint: 'The numeric pull request id on the provider.',
            },
            headSha: {
                label: 'Head commit SHA',
                hint: 'The commit to deploy for the preview.',
            },
            headBranch: { label: 'Head branch' },
            baseBranch: { label: 'Base branch' },
            pullRequestUrl: {
                label: 'Pull request URL',
                hint: 'Optional link to the pull request on the provider.',
            },
        },
        triggerPlaceholders: {
            pullRequestNumber: '42',
            headSha: '40-character commit SHA',
            headBranch: 'feat/login',
            baseBranch: 'main',
            pullRequestUrl: 'https://github.com/acme/api/pull/42',
        },
        triggerValidation: {
            service: 'Choose a service.',
            connection: 'Choose a git provider connection.',
            pullRequestNumber: 'Enter a positive whole pull request number.',
            headSha: 'Enter the head commit SHA.',
            headBranch: 'Enter the head branch.',
            baseBranch: 'Enter the base branch.',
        },
    },
    approvals: {
        title: 'Pending approvals',
        description:
            'Previews waiting for a person to approve or reject them before they start.',
        meta: (count: number): string => `${String(count)} pending`,
        loading: 'Reading pending approvals…',
        what: 'the pending preview approvals',
        approve: 'Approve',
        reject: 'Reject',
        approveTitle: (serviceName: string, previewName: string): string =>
            `Approve ${serviceName} ${previewName}?`,
        approveConsequence:
            'Approving resumes this preview with its stored commit and policy. It will provision a real deployment.',
        approveConfirm: 'Approve preview',
        rejectTitle: (serviceName: string, previewName: string): string =>
            `Reject ${serviceName} ${previewName}?`,
        rejectConsequence:
            'Rejecting marks the preview skipped and publishes a failure status. A later commit or manual trigger can ask for a new preview.',
        rejectConfirm: 'Reject preview',
        rejectReasonLabel: 'Reason',
        rejectReasonHint: 'Optional. Recorded on the approval decision.',
        rejectReasonPlaceholder: 'Why this preview is rejected',
        detailTitle: 'Approval',
        detailDescription:
            'Whether this preview is waiting for a person, and the decisions recorded for it.',
        nonePending: 'No approval is waiting for this preview.',
        awaiting: 'This preview is waiting for approval before it starts.',
        decisionTitle: (approved: boolean): string =>
            approved ? 'Preview approved' : 'Preview rejected',
        decisionDetail: (status: string, reason: string | null): string =>
            reason === null || reason === ''
                ? `The decision is recorded as ${status}.`
                : `The decision is recorded as ${status}: ${reason}`,
        requestMeta: (requestedBy: string, createdAt: string): string =>
            `Requested by ${requestedBy} · ${createdAt}`,
    },
    access: {
        title: 'Protection and access',
        description:
            'How the preview route is protected, what fleet enforced and why a mode was refused.',
        what: "this preview's access protection",
        notConfigured:
            'No access protection state has been recorded for this preview.',
        mode: 'Mode',
        status: 'Status',
        enforced: 'Enforced',
        authProvider: 'Auth provider',
        middleware: 'Traefik middleware',
        router: 'Traefik route',
        reason: 'Reason',
        updated: 'Updated',
        refusedTitle: 'Preview protection refused this preview',
        refusedFallback:
            'This protection mode is not available, so the preview was refused.',
        unavailableTitle: 'Protection mode is not enforced',
        pendingBody:
            'The protection binding is valid, but no route has been bound to its auth middleware yet. The preview is not protected until the route middleware is attached.',
        noReason: 'No reason recorded',
    },
    actions: {
        extend: 'Extend',
        retry: 'Retry',
        redeploy: 'Redeploy',
        extendLabel: 'Extend preview',
        retryLabel: 'Retry preview',
        redeployLabel: 'Redeploy preview',
        triggerLabel: 'Trigger preview',
        extendTitle: (label: string): string => `Extend ${label}`,
        extendDescription:
            'Push the preview expiry out without redeploying it.',
        extendHoursLabel: 'Additional hours',
        extendHoursHint: 'A whole number between 1 and 2160 (up to 90 days).',
        extendPlaceholder: '24',
        extendSubmit: 'Extend preview',
        extendValidation: 'Enter a whole number of hours between 1 and 2160.',
        extendSuccess: (hours: number): string =>
            `Preview extended by ${String(hours)} h`,
        retrySuccess: 'Preview retry started',
        redeploySuccess: 'Preview redeploy started',
        triggerSuccess: 'Preview trigger started',
        policyRefused: 'The preview policy refused this action.',
        historyTitle: 'Operator history',
        historyDescription:
            'Every operator action attempted for this preview and what fleet recorded.',
        historyCaption: 'Preview operator actions',
        historyWhat: "this preview's operator history",
        historyEmptyTitle: 'No operator actions yet',
        historyEmptyHint:
            'Extend, retry, redeploy, approval and trigger attempts appear here.',
        historyColumns: {
            time: 'Time',
            action: 'Action',
            actor: 'Actor',
            outcome: 'Outcome',
            reason: 'Reason',
        },
    },
    secrets: {
        title: 'Preview secrets',
        description:
            'Preview-scoped secret bindings for this service. Values are write-only and never shown again.',
        caption: 'Preview secret bindings',
        what: 'the preview secret bindings',
        loading: 'Reading preview secrets…',
        emptyTitle: 'No preview-scoped secrets',
        emptyHint:
            'Add a literal value or an environment variable reference for previews of this service.',
        columns: {
            key: 'Key',
            source: 'Source',
            value: 'Reference',
            classification: 'Classification',
            inheritFromBaseline: 'Baseline inheritance',
            required: 'Required',
            updated: 'Updated',
        },
        remove: 'Remove',
        removeTitle: (key: string): string =>
            `Remove the preview secret ${key}?`,
        removeConsequence:
            'Previews of this service stop receiving this binding. This cannot be undone; add it again to restore it.',
        removeConfirm: 'Remove secret binding',
        removerLabel: 'Remove secret binding',
        formTitle: 'Add or update a secret binding',
        formDescription:
            'Saving uses service and key as the identity. Leave the value blank on an existing literal binding to keep the stored value.',
        fields: {
            key: {
                label: 'Key',
                hint: 'Environment variable name exposed to the preview, for example DATABASE_URL.',
                placeholder: 'API_KEY',
            },
            source: { label: 'Source' },
            value: {
                label: 'Value',
                hint: 'Write-only. Leave blank to keep an existing stored value.',
                placeholder: 'Enter a new literal value',
            },
            secretRef: {
                label: 'Secret reference',
                hint: 'Environment variable name or platform secret reference.',
                placeholder: 'DATABASE_URL',
            },
            required: {
                label: 'Required',
                description:
                    'Refuse the preview when this secret binding cannot be resolved.',
            },
            classification: {
                label: 'Classification',
                description:
                    'Unclassified values are secrets; non-secret values may inherit from the baseline; sealed references stay as references.',
            },
            inheritFromBaseline: {
                label: 'Inherit from baseline',
                description:
                    'Only inject this binding when the preview policy explicitly allows the baseline key.',
            },
        },
        submit: 'Save secret binding',
        saved: (key: string): string => `Secret binding ${key} saved`,
        removed: 'Secret binding removed',
        alreadyGone: 'Secret binding already removed',
        errorTitle: 'Could not save the secret binding',
        platformSecretTitle: 'Platform secret store is unavailable',
        platformSecretBody:
            'Preview-scoped bindings cannot use the platform secret store. Fleet refuses platform-secret sources; use a literal or environment-variable binding instead.',
        keyRequired: 'Enter a variable name for the binding.',
    },
    dependencies: {
        title: 'Preview dependencies',
        description:
            'How previews of this service bind to other services or external dependencies, checked against the preview policy.',
        caption: 'Preview dependency bindings',
        what: 'the preview dependency bindings',
        loading: 'Reading preview dependency bindings…',
        emptyTitle: 'No preview dependency bindings',
        emptyHint:
            'Add a dependency binding to tell fleet which instance a preview should use.',
        columns: {
            key: 'Dependency key',
            mode: 'Mode',
            seed: 'Seed',
            target: 'Target',
            linkConfig: 'Link config',
            updated: 'Updated',
        },
        remove: 'Remove',
        removeTitle: (key: string): string =>
            `Remove the preview dependency ${key}?`,
        removeConsequence:
            'Previews of this service stop using this dependency binding. This cannot be undone; add it again to restore it.',
        removeConfirm: 'Remove dependency binding',
        formTitle: 'Add or update a dependency binding',
        formDescription:
            'Saving uses service and dependency key as the identity. Fleet validates the binding against the resolved preview policy.',
        fields: {
            dependencyKey: {
                label: 'Dependency key',
                hint: 'The name other services use to refer to this dependency.',
                placeholder: 'database',
            },
            dependencyServiceId: {
                label: 'Dependency service id',
                hint: 'Optional service id for a shared, staging, isolated or ephemeral dependency.',
                placeholder: 'Service id',
            },
            mode: { label: 'Mode' },
            seed: { label: 'Seed' },
            externalUrl: {
                label: 'External URL',
                hint: 'Required for an external dependency; must start with http:// or https://.',
                placeholder: 'https://example.com',
            },
            linkConfig: {
                label: 'Link config',
                hint: 'One KEY=value per line. Blank lines and # comments are ignored.',
                placeholder: 'HOST=database\nPORT=5432',
            },
        },
        submit: 'Save dependency binding',
        saved: (key: string): string => `Dependency binding ${key} saved`,
        removed: 'Dependency binding removed',
        alreadyGone: 'Dependency binding already removed',
        errorTitle: 'Could not save the dependency binding',
        keyRequired: 'Enter a dependency key.',
    },
    protection: {
        title: 'Preview protection',
        description:
            'Persisted protection bindings for this service. Each binding references an auth provider and a Traefik middleware definition; fleet validates both and attaches the middleware only when it can prove the preview route is protected.',
        noticeTitle:
            'A binding is a stored reference, not proof of enforcement',
        noticeBody:
            'Saving records the auth provider reference, Traefik middleware definition and token hash. Fleet validates the middleware and its service scope; a preview route is protected only when fleet can attach that middleware, and a refused or pending route stays visibly unprotected.',
        caption: 'Preview protection bindings',
        what: 'the preview protection bindings',
        loading: 'Reading preview protection bindings…',
        emptyTitle: 'No preview protection bindings',
        emptyHint:
            'Add a sign-in or link-token binding and reference an enabled Traefik auth middleware for this service.',
        columns: {
            mode: 'Mode',
            authProvider: 'Auth provider',
            middleware: 'Traefik middleware',
            router: 'Traefik route',
            token: 'Token',
            enabled: 'Enabled',
            updated: 'Updated',
        },
        remove: 'Remove',
        removeTitle: (mode: string): string =>
            `Remove the ${mode} preview protection binding?`,
        removeConsequence:
            'Previews of this service lose this protection binding reference. This cannot be undone; add it again to restore it.',
        removeConfirm: 'Remove protection binding',
        formTitle: 'Add or update a protection binding',
        formDescription:
            'Saving uses service and mode as the identity. The middleware must be an enabled Traefik auth middleware definition scoped to this service.',
        fields: {
            mode: { label: 'Protection mode' },
            authProviderRef: {
                label: 'Auth provider reference',
                hint: 'Names the auth provider for sign-in protection. Optional for token mode.',
                placeholder: 'e.g. authentik',
            },
            middlewareDefinitionId: {
                label: 'Traefik middleware definition id',
                hint: 'UUID of an enabled Traefik auth middleware definition scoped to this service.',
                placeholder: '00000000-0000-4000-8000-000000000000',
            },
            routerName: {
                label: 'Traefik route name',
                hint: 'Optional. Left blank, fleet uses the existing route name or derives one from the mode and service.',
                placeholder: 'preview-sign-in-…',
            },
            token: {
                label: 'Preview token',
                hint: 'Optional and write-only. Stored hashed only; never returned. Leave blank to keep an existing token, or let fleet generate one when none exists.',
                placeholder: 'Enter a new token',
            },
            tokenStatus: {
                label: 'Token status',
                description:
                    'Revoking keeps the binding but refuses the stored token.',
            },
            enabled: {
                label: 'Enabled',
                description:
                    'Disabling keeps the binding but takes it out of preview protection.',
            },
        },
        submit: 'Save protection binding',
        saved: (mode: string): string =>
            `Preview protection binding (${mode}) saved`,
        removed: 'Preview protection binding removed',
        alreadyGone: 'Preview protection binding already removed',
        errorTitle: 'Could not save the protection binding',
    },
    connectionSheet: {
        fallbackTitle: 'Git provider connection',
        title: (name: string): string => `${name} connection`,
        description:
            'What the last probe proved about this git provider connection, and the pull-request previews that use it.',
        what: 'this git provider connection',
        loading: 'Reading the connection…',
        recentTitle: 'Recent previews',
        recentDescription:
            'The latest pull-request previews created through this connection.',
        recentEmpty: 'No pull request previews use this connection yet.',
        recentWhat: "this connection's recent previews",
        close: 'Close',
        labels: {
            name: 'Name',
            provider: 'Provider',
            authKind: 'Credential',
            baseUrl: 'API address',
            account: 'Account',
            status: 'Status',
            statusDetail: 'Status detail',
            lastProbedAt: 'Last probed',
            capabilities: 'Capabilities',
            webhookConfigured: 'Webhook configured',
            webhookUrl: 'Webhook URL',
        },
        granted: 'Granted',
        notGranted: 'Not granted',
        unverifiedHint:
            'The last probe did not prove this connection. Check the credential and API address, then probe it again on the Git connections page.',
        openSettings: 'Open git connections',
    },
    policy: {
        enforcedTitle: 'Enforced by fleet and runtime',
        enforcedBody:
            'These preview policy settings are enforced by fleet and runtime when a preview is created, updated or accessed. Do not treat the stored values as advisory.',
        inheritedNote:
            'Preview policy is enforced by fleet and runtime. These values are resolved from the stored policy on the groups above.',
    },
} as const
