/**
 * Local copy for the compose stacks screens. Kept in TS so no JSX text
 * literals or shared i18n catalogs are touched.
 */
export const STACKS_COPY = {
    pageTitle: 'Compose stacks',
    pageDescription:
        'Persisted compose stacks with validated files, lifecycle actions and an operation ledger. Runtime status comes from the engine, never from this screen.',
    detailTitle: 'Compose stack',
    backToList: 'All stacks',
    refresh: 'Refresh',
    createTitle: 'Create stack',
    adoptTitle: 'Adopt existing resources',
    project: 'Project',
    environment: 'Environment',
    name: 'Name',
    composePath: 'Compose file path',
    composeContent: 'Compose YAML',
    profiles: 'Profiles (comma separated)',
    envRefs: 'Environment refs (comma separated names, never values)',
    expectedHash: 'Expected compose hash',
    adoptExisting: 'Adopt existing engine resources by labels',
    create: 'Create stack',
    adopt: 'Adopt',
    actionsTitle: 'Actions',
    update: 'Update file',
    up: 'Up',
    down: 'Down',
    redeploy: 'Redeploy',
    gitSync: 'Sync from git',
    status: 'Live status',
    logs: 'Logs',
    operations: 'Operations',
    tail: 'Tail lines',
    empty: 'No compose stacks in this tenant view yet.',
    emptyOperations: 'No operations recorded for this stack.',
    loading: 'Loading…',
    detailIntro:
        'Actions call the runtime and persist an operation row. A partial failure or missing engine is shown as a refusal.',
    confirmDestructive: 'This is a destructive action. Continue?',
    upHint: 'Up re-applies the persisted compose file and is allowed again on a running stack.',
    statusUnavailable: 'Live status could not be read.',
    importLink: 'Already have a compose file? Manage it as a stack',
    saved: 'Stack saved.',
    stackContentLabel: 'Persisted compose YAML',
    currentHash: 'Current compose hash',
    deployedHash: 'Deployed compose hash',
    rowVersion: 'Row version',
    lastError: 'Last error',
    activeOperation: 'Active operation',
    noActiveOperation: 'None',
    servicesTitle: 'Engine services',
    noLiveServices: 'The engine reported no owned services for this stack.',
    fields: {
        status: 'Status',
        origin: 'Origin',
        source: 'Source',
        updated: 'Updated',
    },
} as const

export const STACKS_PATHS = {
    list: '/stacks',
    detail: (stackId: string) => `/stacks/${stackId}`,
} as const

export const STACKS_SEP = {
    dot: ' · ',
    arrow: ' → ',
    colon: ': ',
    space: ' ',
    empty: '—',
    newline: '\n',
} as const

export const STACKS_CLASSES = {
    page: 'space-y-6',
    list: 'space-y-2',
    row: 'rounded border p-4 space-y-1',
    form: 'space-y-3',
    formGrid: 'grid gap-3 md:grid-cols-2',
    actions: 'flex flex-wrap gap-2',
    code: 'max-h-96 overflow-auto rounded bg-muted p-2 font-mono text-xs',
    meta: 'text-muted-foreground text-sm',
    stackLink: 'font-medium underline',
} as const
