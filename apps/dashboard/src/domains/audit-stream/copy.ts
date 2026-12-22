/**
 * Visible copy for the Audit SIEM streams settings domain. Kept in a `.ts`
 * module so TSX components express wording only through variables.
 */
export const AUDIT_STREAM_COPY = {
    pageTitle: 'Audit streams',
    pageDescription:
        'Stream platform and authentication audit events to a webhook, Splunk HEC collector or RFC5424 syslog endpoint with persisted checkpoints, retries and delivery history.',
    loadingLabel: 'Loading audit stream sinks',
    errorArea: 'audit stream settings',
    refresh: 'Refresh',
    loading: 'Loading…',
    none: '—',
    yes: 'Yes',
    no: 'No',
    enabled: 'Enabled',
    disabled: 'Disabled',
    testStatus: {
        ok: 'Connection test passed',
        failed: 'Connection test failed',
        untested: 'Not tested',
    },
    kindLabel: {
        webhook: 'Webhook (JSON POST)',
        splunk_hec: 'Splunk HEC',
        syslog_tcp: 'Syslog TCP (RFC5424)',
    },
    sourceLabel: {
        platform_audit: 'Platform audit',
        auth_audit: 'Auth audit',
    },
    scopeLabel: {
        platform: 'Platform',
        organization: 'Organization',
    },
    attemptStatus: {
        delivered: 'Delivered',
        failed: 'Failed',
    },
    sinksTitle: 'Sinks',
    sinksDescription:
        'Platform-scoped sinks require a superAdmin; organization-scoped sinks require membership in that organization. Credentials are write-only and revealed only once on create or rotation.',
    sinksEmpty:
        'No audit SIEM sinks are configured or visible to this account.',
    sinksReadRefused: 'The sink list could not be read',
    sinkMeta: (kind: string, scope: string, enabled: string) =>
        `${kind} · ${scope} · ${enabled}`,
    sinkTestMeta: (label: string, at: string | null) =>
        at === null ? label : `${label} · ${at}`,
    sinkCredentialStored: 'Credential stored (write-only)',
    sinkCredentialMissing: 'No credential stored',
    sinkSourceFilter: (sources: readonly string[]) => sources.join(', '),
    sinkPrefixFilter: (prefixes: readonly string[]) =>
        prefixes.length === 0 ? 'All' : prefixes.join(', '),

    createTitle: 'Create sink',
    createDescription:
        'Endpoint URLs must be http(s) with no embedded credentials, query string or fragment, and must resolve to a public address. Syslog uses host:port with optional TLS.',
    createNameLabel: 'Name',
    createNamePlaceholder: 'Production SIEM',
    createOrganizationLabel: 'Organization id (empty for platform scope)',
    createOrganizationPlaceholder: 'org-id or leave empty for platform',
    createKindLabel: 'Kind',
    createEndpointLabel: 'Endpoint',
    createEndpointPlaceholder: 'https://collector.example.com/audit',
    createCredentialLabel:
        'Credential (optional for webhook, required for HEC)',
    createCredentialPlaceholder:
        'Write-only signing secret or HEC token; generated when empty',
    createSourcesLabel: 'Sources (comma separated: platform_audit, auth_audit)',
    createSourcesPlaceholder: 'platform_audit',
    createActionPrefixesLabel: 'Action prefixes (optional, comma separated)',
    createActionPrefixesPlaceholder: 'service., deploy.',
    createResourcePrefixesLabel:
        'Resource type prefixes (optional, comma separated)',
    createResourcePrefixesPlaceholder: 'service, deployment',
    createTlsLabel: 'TLS (syslog only)',
    createTlsOn: 'TLS on',
    createTlsOff: 'TLS off',
    createBatchSizeLabel: 'Batch size (1-500)',
    createBatchSizePlaceholder: '100',
    createSubmit: 'Create sink',
    createRefused: 'Could not create the sink',
    createdCredentialTitle: 'Credential shown once',
    createdCredentialHint:
        'Copy this credential now. It is sealed at rest and will never be returned by list, get or delivery reads.',
    createdCredentialDismiss: 'Dismiss',
    createSuccess: 'Sink created.',
    rotateAction: 'Rotate credential',
    rotateTitle: 'Rotate the sink credential?',
    rotateConsequence:
        'The previous credential stops working for new deliveries. Checkpoints and delivery history are preserved.',
    rotateConfirm: 'Rotate credential',
    rotateRefused: 'Could not rotate the credential',
    rotateSuccess: 'Credential rotated and shown once.',

    editTitle: 'Edit sink',
    editDescription:
        'Name, endpoint, TLS, filters, retry policy and batch size are editable with optimistic concurrency. Kind and scope stay immutable.',
    editSinkLabel: 'Sink',
    editNameLabel: 'Name',
    editEndpointLabel: 'Endpoint',
    editRetryAttemptsLabel: 'Max attempts (1-20)',
    editBackoffBaseLabel: 'Backoff base ms (100-600000)',
    editBackoffMaxLabel: 'Backoff max ms (100-3600000)',
    editTimeoutLabel: 'Timeout ms (1000-30000)',
    editSubmit: 'Save changes',
    editRefused: 'Could not save the sink',
    editSuccess: 'Sink saved.',

    actionsEnable: 'Enable',
    actionsDisable: 'Disable',
    actionsTest: 'Test connection',
    actionsDelete: 'Delete',
    actionsStatus: 'Status',
    actionsDeliveries: 'Deliveries',
    actionsRefused: 'Action failed',
    deleteTitle: 'Delete this sink?',
    deleteConsequence:
        'Checkpoints and the delivery ledger cascade with the sink. The platform audit trail keeps a delete record with no endpoint or credential.',
    deleteConfirm: 'Delete sink',
    deleteRefused: 'Could not delete the sink',
    deleteSuccess: 'Sink deleted.',

    testTitle: 'Connection test',
    testDescription:
        'Sends one real test payload over the configured transport. Unreachable endpoints and rejected credentials are reported as typed refusals, never as success.',
    testMessageLabel: 'Test message',
    testMessagePlaceholder: 'deployer audit stream test',
    testSubmit: 'Send test',
    testSuccess: 'Connection test succeeded.',
    testRefused: 'Connection test failed',

    statusTitle: 'Delivery status',
    statusDescription:
        'Checkpoint cursor, delivery lag, next attempt, consecutive failures and the latest error per selected source.',
    statusReadRefused: 'Could not read sink status',
    statusSelectSink:
        'Select a sink to inspect its checkpoint and delivery ledger.',
    statusSourceLabel: 'Source',
    statusCheckpointLabel: 'Checkpoint event id',
    statusDeliveredAtLabel: 'Last delivered',
    statusLagLabel: 'Lag events',
    statusFailuresLabel: 'Consecutive failures',
    statusNextAttemptLabel: 'Next attempt',
    statusLastAttemptLabel: 'Last attempt',
    statusHttpLabel: 'Last HTTP status',
    statusErrorLabel: 'Last error',
    statusLeaseLabel: 'Lease',
    statusUnknownLag: 'Unknown (source read failed)',
    statusLeaseHeld: (owner: string, expires: string) =>
        `${owner} until ${expires}`,
    statusNoLease: 'No active worker lease',
    statusNoError: 'No error recorded',

    deliveriesTitle: 'Delivery ledger',
    deliveriesDescription:
        'Append-only attempt history. Batches are at-least-once with deterministic event dedupe keys; the checkpoint advances only after a successful acknowledgement.',
    deliveriesReadRefused: 'Could not read delivery history',
    deliveriesEmpty: 'No delivery attempts have been recorded for this sink.',
    deliveriesBatch: (key: string, attempt: number) =>
        `Batch ${key} · attempt ${attempt}`,
    deliveriesRange: (first: number, last: number, count: number) =>
        `Events ${first}–${last} (${count})`,
    deliveriesHttp: (status: number | null) =>
        status === null ? 'No HTTP status' : `HTTP ${status}`,
    deliveriesDeliveredAt: (at: string | null) =>
        at === null ? 'Not delivered' : `Delivered ${at}`,

    forbiddenTitle: 'Not allowed',
    forbiddenFallback:
        'Your role or organization scope cannot perform this audit stream action.',
    validationTitle: 'Refused',
    staleTitle: 'Sink changed elsewhere',
    staleMessage:
        'This sink changed since it was loaded. Refresh the list and retry your edit.',
    unreachableTitle: 'Sink unreachable',
    authFailedTitle: 'Sink rejected the credential',
    failedTitle: 'Sink test failed',
    notFoundTitle: 'Sink not found',
    unknownTitle: 'Request failed',
    unknownFallback: 'The API refused the audit stream request.',
    errorNotFound:
        'That audit SIEM sink does not exist or is not visible to you.',
} as const
