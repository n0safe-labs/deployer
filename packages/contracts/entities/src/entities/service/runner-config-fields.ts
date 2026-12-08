import type { ServiceRunnerType } from '@deployer/contracts-common'

/**
 * PROJ-045 — the editable half of a service's build configuration.
 *
 * The service row stores `builderId` (a `ServiceRunnerType`) and `builderConfig`
 * (the matching member of `runnerConfigSchemaById`). Without a field catalogue
 * the service page could only *show* that object, because a form has to know
 * which keys exist, which are required and which the schema pins.
 *
 * This catalogue is that view. It does NOT validate: the write path already
 * parses `builderConfig` with `runnerConfigSchemaById[builderId]`, which stays
 * the single source of truth. `runner-config-fields.spec.ts` asserts that a
 * draft built here is accepted by that schema for every runner, so the two
 * cannot drift.
 *
 * Fields a schema accepts but no form should edit (nested compose sub-services,
 * `declaredServices`, `environment` maps) are deliberately absent, not hidden
 * behind a flag: a save merges the edited keys over the stored object.
 */
export type BuildConfigFieldKind =
    | 'text'
    | 'number'
    | 'boolean'
    | 'text-list'
    | 'number-list'
    | 'key-value'
    | 'select'

export type BuildConfigField = {
    readonly key: string
    readonly label: string
    readonly kind: BuildConfigFieldKind
    readonly required: boolean
    readonly description?: string
    readonly options?: readonly string[]
    /** A value the saved schema pins (`strategy: 'recreate'` for static). */
    readonly fixedValue?: string
    /** What the schema applies when the key is absent; the form seeds this. */
    readonly defaultValue?: string | number | readonly string[]
}

const strategyOptions = ['rolling', 'recreate', 'blue-green', 'canary'] as const
const networkModeOptions = ['bridge', 'host', 'overlay'] as const

/** `executionShape` keys — present on manual, kubernetes, worker-runtime and nomad. */
const executionFields: readonly BuildConfigField[] = [
    {
        key: 'strategy',
        label: 'Strategy',
        kind: 'select',
        required: true,
        options: strategyOptions,
        defaultValue: 'rolling',
    },
    {
        key: 'startCommand',
        label: 'Start command',
        kind: 'text',
        required: false,
        description:
            'Overrides the image command. Empty leaves the image entrypoint.',
    },
    {
        key: 'args',
        label: 'Command arguments',
        kind: 'text-list',
        required: false,
        defaultValue: [],
    },
    {
        key: 'buildArgs',
        label: 'Build args',
        kind: 'key-value',
        required: false,
        description:
            'Build-time ARG values. They are visible in the image history; use build secrets for anything sensitive.',
    },
    {
        key: 'buildSecrets',
        label: 'Build secret env names',
        kind: 'text-list',
        required: false,
        defaultValue: [],
        description:
            'Environment variable names exposed to the build as BuildKit secret mounts.',
    },
    {
        key: 'ports',
        label: 'Container ports',
        kind: 'number-list',
        required: false,
        defaultValue: [],
    },
    {
        key: 'volumeMounts',
        label: 'Volume mounts',
        kind: 'text-list',
        required: false,
        defaultValue: [],
    },
    {
        key: 'secretRefs',
        label: 'Secret references',
        kind: 'text-list',
        required: false,
        defaultValue: [],
    },
    {
        key: 'networkMode',
        label: 'Network mode',
        kind: 'select',
        required: true,
        options: networkModeOptions,
        defaultValue: 'bridge',
    },
    {
        key: 'gracefulShutdownSeconds',
        label: 'Graceful shutdown (seconds)',
        kind: 'number',
        required: true,
        defaultValue: 30,
    },
    {
        key: 'preDeployCommand',
        label: 'Pre-deploy command',
        kind: 'text',
        required: false,
        description:
            'Runs once in a one-shot container before the new version is routed.',
    },
    {
        key: 'preDeploySnapshot',
        label: 'Snapshot the database before deploying',
        kind: 'boolean',
        required: false,
        description:
            'Takes a durable backup of this service’s managed database before the pre-deploy command runs. A failed snapshot aborts the deployment before anything is routed.',
    },
    {
        key: 'requirePreDeployMigration',
        label: 'Require a pre-deploy migration',
        kind: 'boolean',
        required: false,
        description:
            'Refuses to route the release when no pre-deploy command is configured. Turn on when the service cannot start against an unmigrated schema.',
    },
    {
        key: 'postDeployCommand',
        label: 'Post-deploy command',
        kind: 'text',
        required: false,
        description:
            'Runs once after the health gate; a failure fails the deployment.',
    },
    {
        key: 'lifecycleCommandTimeoutSeconds',
        label: 'Lifecycle command timeout (seconds)',
        kind: 'number',
        required: false,
        description:
            'Budget for each pre/post-deploy command. Defaults to 600.',
    },
]

export const SERVICE_RUNNER_BUILD_FIELDS = {
    manual: executionFields,
    kubernetes: [
        ...executionFields,
        { key: 'namespace', label: 'Namespace', kind: 'text', required: false },
        {
            key: 'deploymentName',
            label: 'Deployment name',
            kind: 'text',
            required: false,
        },
        {
            key: 'replicas',
            label: 'Replicas',
            kind: 'number',
            required: false,
        },
        {
            key: 'serviceAccountName',
            label: 'Service account',
            kind: 'text',
            required: false,
        },
    ],
    'worker-runtime': [
        ...executionFields,
        {
            key: 'queueName',
            label: 'Queue',
            kind: 'text',
            required: false,
        },
        {
            key: 'concurrency',
            label: 'Concurrency',
            kind: 'number',
            required: false,
        },
        {
            key: 'maxRetries',
            label: 'Max retries',
            kind: 'number',
            required: false,
        },
    ],
    nomad: [
        ...executionFields,
        {
            key: 'jobName',
            label: 'Job name',
            kind: 'text',
            required: false,
        },
        {
            key: 'datacenter',
            label: 'Datacenter',
            kind: 'text',
            required: false,
        },
        {
            key: 'nomadNamespace',
            label: 'Nomad namespace',
            kind: 'text',
            required: false,
        },
    ],
    compose: [
        {
            key: 'strategy',
            label: 'Strategy',
            kind: 'select',
            required: true,
            options: strategyOptions,
            defaultValue: 'rolling',
        },
        {
            key: 'networkMode',
            label: 'Network mode',
            kind: 'select',
            required: true,
            options: networkModeOptions,
            defaultValue: 'bridge',
        },
        {
            key: 'gracefulShutdownSeconds',
            label: 'Graceful shutdown (seconds)',
            kind: 'number',
            required: true,
            defaultValue: 30,
        },
        {
            key: 'appName',
            label: 'Compose project name',
            kind: 'text',
            required: false,
            description: 'Passed as `docker compose -p`.',
        },
        {
            key: 'composeFile',
            label: 'Compose file',
            kind: 'text',
            required: false,
            defaultValue: 'docker-compose.yml',
        },
        {
            key: 'profiles',
            label: 'Compose profiles',
            kind: 'text-list',
            required: false,
            defaultValue: [],
        },
    ],
    orchestrator: [
        {
            key: 'strategy',
            label: 'Strategy',
            kind: 'select',
            required: true,
            options: strategyOptions,
            defaultValue: 'rolling',
        },
        {
            key: 'networkMode',
            label: 'Network mode',
            kind: 'select',
            required: true,
            options: networkModeOptions,
            defaultValue: 'bridge',
        },
        {
            key: 'gracefulShutdownSeconds',
            label: 'Graceful shutdown (seconds)',
            kind: 'number',
            required: true,
            defaultValue: 30,
        },
        {
            key: 'composeFile',
            label: 'Compose file',
            kind: 'text',
            required: false,
            defaultValue: 'docker-compose.yml',
        },
        {
            key: 'composeProjectName',
            label: 'Compose project name',
            kind: 'text',
            required: false,
        },
        {
            key: 'profiles',
            label: 'Compose profiles',
            kind: 'text-list',
            required: false,
            defaultValue: [],
        },
        {
            key: 'autoDeploySubtree',
            label: 'Auto-deploy scope',
            kind: 'select',
            required: false,
            options: ['whole-stack', 'changed-only'],
            defaultValue: 'whole-stack',
        },
        {
            key: 'previewScope',
            label: 'Preview scope',
            kind: 'select',
            required: false,
            options: ['whole-stack', 'changed-only'],
            defaultValue: 'whole-stack',
        },
    ],
    static: [
        {
            key: 'strategy',
            label: 'Strategy',
            kind: 'select',
            required: true,
            options: ['recreate'],
            fixedValue: 'recreate',
        },
        {
            key: 'startCommand',
            label: 'Start command',
            kind: 'text',
            required: false,
        },
        {
            key: 'args',
            label: 'Command arguments',
            kind: 'text-list',
            required: false,
            defaultValue: [],
        },
        {
            key: 'ports',
            label: 'Container ports',
            kind: 'number-list',
            required: false,
            defaultValue: [],
        },
        {
            key: 'volumeMounts',
            label: 'Volume mounts',
            kind: 'text-list',
            required: false,
            defaultValue: [],
        },
        {
            key: 'secretRefs',
            label: 'Secret references',
            kind: 'text-list',
            required: false,
            defaultValue: [],
        },
        {
            key: 'networkMode',
            label: 'Network mode',
            kind: 'select',
            required: true,
            options: networkModeOptions,
            defaultValue: 'bridge',
        },
        {
            key: 'gracefulShutdownSeconds',
            label: 'Graceful shutdown (seconds)',
            kind: 'number',
            required: true,
            defaultValue: 30,
        },
        {
            key: 'outputDir',
            label: 'Output directory',
            kind: 'text',
            required: false,
            defaultValue: 'dist',
        },
        {
            key: 'indexFile',
            label: 'Index file',
            kind: 'text',
            required: false,
            defaultValue: 'index.html',
        },
        {
            key: 'errorPage',
            label: 'Error page',
            kind: 'text',
            required: false,
        },
    ],
    // A mock's config describes a contract + engine source, not a build. It has no
    // deployable runner (`SERVICE_RUNNER_EXECUTIONS.mock` is unavailable), so the
    // form shows it read-only instead of inventing fields.
    mock: [],
} satisfies Record<ServiceRunnerType, readonly BuildConfigField[]>

/** The editable fields of one runner's saved `builderConfig`. */
export function buildConfigFields(
    runnerId: ServiceRunnerType
): readonly BuildConfigField[] {
    return SERVICE_RUNNER_BUILD_FIELDS[runnerId]
}

/**
 * The `builderConfig` a form starts from: stored values first, schema defaults
 * for keys that are absent, and a schema-fixed value always. Keys the target
 * runner's schema does not accept are dropped — they would be refused by the
 * strict validator (and a runner switch is exactly when that happens).
 */
export function buildConfigDraft(
    runnerId: ServiceRunnerType,
    previous?: Record<string, unknown> | null
): Record<string, unknown> {
    const fields = buildConfigFields(runnerId)
    // Nothing editable (mock): keep the stored object so a save cannot erase it.
    if (fields.length === 0) return { ...(previous ?? {}) }
    const draft: Record<string, unknown> = {}
    for (const field of fields) {
        const stored = previous?.[field.key]
        if (field.fixedValue !== undefined) draft[field.key] = field.fixedValue
        else if (stored !== undefined && stored !== null)
            draft[field.key] = stored
        else if (field.defaultValue !== undefined)
            draft[field.key] = field.defaultValue
    }
    return draft
}
