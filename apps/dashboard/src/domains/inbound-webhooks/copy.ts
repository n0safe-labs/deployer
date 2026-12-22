/**
 * Copy for the inbound webhooks domain and screen.
 *
 * Kept in a `.ts` module so the `.tsx` screen never carries literal English
 * copy outside the message-catalog scan boundary.
 */
export const inboundWebhooksCopy = {
    routes: {
        loading: 'Loading incoming webhooks',
        errorArea: 'inbound webhooks',
    },
    common: {
        placeholder: '—',
        refresh: 'Refresh',
        cancel: 'Cancel',
        save: 'Save endpoint',
        create: 'Create endpoint',
        creating: 'Creating…',
        saving: 'Saving…',
        edit: 'Edit',
        close: 'Close',
        copy: 'Copy',
        copied: 'Copied',
        none: 'Not set',
        loading: 'Loading…',
        dismiss: 'Dismiss',
        enabled: 'Enabled',
        disabled: 'Disabled',
    },
    catalogue: {
        title: 'Inbound webhooks',
        description:
            'Tenant-scoped endpoints that accept signed inbound webhook events, persist a redacted event ledger and optionally trigger a runtime runbook with triggerKind webhook.',
        caption: 'Inbound webhook endpoints',
        create: 'Add endpoint',
        emptyTitle: 'No inbound webhook endpoints yet',
        emptyHint:
            'Create an endpoint with a shared HMAC or bearer secret, select event patterns and optionally bind a webhook-triggered runbook.',
        deniedTitle: 'Not available to your role',
        deniedMessage:
            'Your role cannot manage inbound webhooks. Platform admins manage these endpoints.',
        columns: {
            name: 'Endpoint',
            auth: 'Authentication',
            events: 'Event patterns',
            runbook: 'Runbook',
            state: 'State',
            grace: 'Secret rotation',
            actions: 'Actions',
        },
        endpointPath: (path: string): string => `POST ${path}`,
        noRunbook: 'Event log only',
        rotationNever: 'Never rotated',
        actionEdit: (name: string): string => `Edit ${name}`,
        actionEnable: (name: string): string => `Enable ${name}`,
        actionDisable: (name: string): string => `Disable ${name}`,
        actionRotate: (name: string): string => `Rotate secret for ${name}`,
        actionTest: (name: string): string => `Test binding for ${name}`,
        actionDelete: (name: string): string => `Delete ${name}`,
        actionEvents: (name: string): string => `Show events for ${name}`,
    },
    authMode: {
        hmac_sha256: 'HMAC SHA-256',
        bearer: 'Bearer token',
    },
    authModeHints: {
        hmac_sha256:
            'Sign `${timestamp}.${rawBody}` with HMAC-SHA256 and send x-deployer-timestamp plus x-deployer-signature: sha256=<hex> (300 second replay window).',
        bearer: 'Send the shared secret as Authorization: Bearer <secret> or x-webhook-secret.',
    },
    status: {
        received: 'Received',
        verified: 'Verified',
        duplicate: 'Duplicate',
        rejected: 'Rejected',
        unmatched: 'Unmatched',
        triggered: 'Triggered',
        trigger_failed: 'Trigger failed',
        rate_limited: 'Rate limited',
    },
    sheet: {
        createTitle: 'Add inbound webhook endpoint',
        editTitle: (name: string): string => `Edit ${name}`,
        description:
            'The shared secret is sealed at rest and revealed only once on create or rotation. Event patterns accept exact names or bounded prefixes ending in *.',
        fields: {
            name: 'Name',
            nameHint: 'How this endpoint is listed in the console.',
            projectId: 'Project ID',
            projectIdHint:
                'Optional project UUID scope; leave blank for the organization.',
            authMode: 'Authentication',
            eventTypes: 'Event patterns',
            eventTypesHint:
                'One pattern per line or comma-separated: deployment.failed, deployment.*, or *.',
            maxPayloadBytes: 'Max payload bytes',
            maxPayloadBytesHint:
                'Between 256 and 1048576; larger bodies are refused before parsing.',
            rateLimitPerMinute: 'Rate limit per minute',
            rateLimitPerMinuteHint:
                'Between 1 and 10000 events in a sliding minute.',
            runbookId: 'Runbook ID',
            runbookIdHint:
                'Optional runtime runbook UUID with triggerKind webhook in this organization.',
            dedupeKey: 'Runbook dedupe key',
            dedupeKeyHint:
                'Optional incoming dedupe key for the signed runtime system trigger; defaults to the event id.',
            reason: 'Trigger reason',
            reasonHint: 'Optional sentence recorded on the runbook run.',
            secret: 'Shared secret',
            secretHint:
                'Optional on create (16–256 chars). Leave blank to generate a 256-bit hex secret. On update use Rotate secret instead.',
            enabled: 'Enabled',
            enabledHint:
                'Disabled endpoints refuse deliveries without triggering anything.',
        },
        validation: {
            name: 'Enter a name of at most 120 characters.',
            projectId: 'Project ID must be a UUID when provided.',
            eventTypes:
                'Enter at least one valid event pattern (exact or prefix ending in *).',
            maxPayloadBytes:
                'Max payload must be an integer between 256 and 1048576.',
            rateLimit: 'Rate limit must be an integer between 1 and 10000.',
            runbookId: 'Runbook ID must be a UUID when provided.',
            dedupeKey: 'Dedupe key must be at most 200 characters.',
            reason: 'Reason must be at most 2000 characters.',
            secret: 'Secret must be blank or between 16 and 256 characters.',
        },
        createSuccess: 'Inbound webhook endpoint created',
        updateSuccess: 'Inbound webhook endpoint saved',
    },
    reveal: {
        title: 'Copy the shared secret now',
        description:
            'This secret is shown once and never returned again by any read. Store it before closing.',
        createTitle: 'Endpoint created',
        rotateTitle: 'Secret rotated',
        previousGrace: (until: string): string =>
            `Previous secret accepted until ${until}.`,
        noGrace: 'The previous secret stops working immediately.',
        done: 'Done',
    },
    rotate: {
        title: (name: string): string => `Rotate secret for ${name}`,
        description:
            'A new secret is revealed once. The previous secret remains accepted only until the grace window expires.',
        secretLabel: 'New secret',
        secretHint:
            'Optional 16–256 characters; leave blank to generate a fresh 256-bit hex secret.',
        graceLabel: 'Grace seconds',
        graceHint:
            '0 stops the previous secret immediately; otherwise up to 86400 seconds.',
        submit: 'Rotate secret',
        pending: 'Rotating…',
        validation: {
            secret: 'Secret must be blank or between 16 and 256 characters.',
            grace: 'Grace seconds must be an integer between 0 and 86400.',
        },
        success: 'Signing secret rotated',
    },
    test: {
        button: 'Test binding',
        pending: 'Testing…',
        success: (runbookName: string | null): string =>
            runbookName === null
                ? 'Endpoint has no runbook binding; events are recorded only.'
                : `Runbook binding valid: ${runbookName}`,
        failed: 'The runbook binding was refused.',
        label: 'Test binding',
    },
    delete: {
        title: (name: string): string => `Delete ${name}?`,
        description:
            'The endpoint and its persisted event ledger are deleted. Deliveries to its URL will be refused.',
        confirm: 'Delete endpoint',
        pending: 'Deleting…',
        success: 'Inbound webhook endpoint deleted',
    },
    toggle: {
        enableSuccess: 'Inbound webhook endpoint enabled',
        disableSuccess: 'Inbound webhook endpoint disabled',
        enableLabel: 'Enable endpoint',
        disableLabel: 'Disable endpoint',
    },
    events: {
        title: 'Inbound event ledger',
        description:
            'Every verified delivery is persisted before processing with a redacted, bounded payload. Statuses report unmatched events, rate limits, trigger outcomes and refusals honestly.',
        emptyTitle: 'No inbound events yet',
        emptyHint:
            'Deliveries to an endpoint appear here after authentication and persistence.',
        filterEndpoint: 'Endpoint',
        filterAll: 'All endpoints',
        filterStatus: 'Status',
        filterStatusAll: 'All statuses',
        refresh: 'Refresh events',
        columns: {
            event: 'Event',
            endpoint: 'Endpoint',
            status: 'Status',
            idempotency: 'Idempotency key',
            runbook: 'Runbook run',
            attempts: 'Attempts',
            received: 'Received',
            actions: 'Detail',
        },
        view: (eventType: string): string => `Open ${eventType} event`,
        noIdempotency: 'None',
        noRunbookRun: 'No run',
        detailTitle: 'Inbound event',
        detailDescription:
            'The stored payload is the redacted, bounded snapshot. Secrets and payloads are never written to audit rows.',
        detailFields: {
            eventId: 'Event ID',
            endpointId: 'Endpoint ID',
            eventType: 'Event type',
            status: 'Status',
            idempotencyKey: 'Idempotency key',
            matchedRunbook: 'Matched runbook',
            runbookRun: 'Runbook run',
            attempts: 'Attempts',
            sourceIp: 'Source IP',
            receivedAt: 'Received',
            processedAt: 'Processed',
            error: 'Error',
            payload: 'Redacted payload',
        },
        errorHeading: 'Processing error',
        noError: 'No error recorded.',
        payloadHeading: 'Stored payload (redacted)',
        statuses: {
            received: 'Received and waiting for processing.',
            verified: 'Verified; no runbook was bound to this endpoint.',
            duplicate: 'Duplicate idempotency key; original result returned.',
            rejected: 'Rejected before processing; see error.',
            unmatched: 'Event type did not match any configured pattern.',
            triggered: 'Runbook trigger was accepted by the runtime.',
            trigger_failed:
                'Runbook trigger was refused or failed; inspect error.',
            rate_limited: 'Refused by the sliding-minute rate limit.',
        },
    },
    auditNote: {
        title: 'Delivery contract',
        body: 'Authentication runs before parsing. Requests over the body limit are refused with 413 before JSON parse. Duplicate idempotency keys return the original event without a second runbook run. All admin changes, rotations, tests and inbound outcomes are audited without secrets or payloads.',
        headerTitle: 'Headers',
        hmacHeaders:
            'x-deployer-timestamp: unix seconds; x-deployer-signature: sha256=hex(HMAC_SHA256(secret, timestamp + "." + rawBody)); optional idempotency-key and x-deployer-event.',
        bearerHeaders:
            'Authorization: Bearer <secret> or x-webhook-secret: <secret>; optional idempotency-key and x-deployer-event.',
    },
    toasts: {
        loadError: 'Could not load inbound webhooks',
        eventsError: 'Could not load inbound events',
        testError: 'Runbook binding test refused',
    },
} as const
