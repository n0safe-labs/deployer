import type { SettingSpec, SettingValueProblem } from '@deployer/capabilities'

type Values = Readonly<Record<string, unknown>>

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)

/** Trimmed text; a non-string is empty (the control refuses it before these rules run). */
const textOf = (value: unknown): string =>
    typeof value === 'string' ? value.trim() : ''

const rowsOf = (value: unknown): Record<string, unknown>[] =>
    Array.isArray(value) ? value.filter(isRecord) : []

const numberAt = (values: Values, key: string): number | undefined => {
    const value = values[key]
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : undefined
}

const problem = (path: string, message: string): SettingValueProblem => ({
    path,
    message,
})

const ENV_VAR_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const VOLUME_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/
/** Swarm constraint keys: node.id — node.labels.zone — engine.labels.os. */
const SWARM_CONSTRAINT =
    /^(node|engine)\.(id|hostname|role|platform\.[a-z.]+|labels\.[A-Za-z0-9][A-Za-z0-9_.-]*)$/

/**
 * The first slice of the settings registry (`20-service-settings-model.md`).
 *
 * Only keys whose consumer exists are settable. Four keys the old Build tab offered are marked
 * `consumer: 'none'` on purpose: `20a-settings-inventory.md` found that no builder or runner reads
 * `rootPath`, `buildContext`, `builderConfig.args` or `composeFile`, so rendering them as switches
 * promised a change that did nothing.
 *
 * This seed proves the mechanism (conditions, variants, rows, checks, bindings); the remaining
 * inventory is added in the same format, key by key, with its consumer.
 */
export const SETTING_SPECS: readonly SettingSpec[] = [
    // ── source ───────────────────────────────────────────────────────────────
    {
        key: 'source.rootPath',
        section: 'source',
        label: 'Root folder',
        hint: 'The directory the build runs in. Empty means the repository root.',
        order: 10,
        control: { kind: 'text', placeholder: '/' },
        mode: 'override',
        scope: 'service',
        binding: {
            consumer: 'none',
            reason: 'No builder or runner reads it yet (20a inventory §2).',
        },
    },

    // ── build ────────────────────────────────────────────────────────────────
    {
        key: 'build.dockerfilePath',
        section: 'build',
        label: 'Dockerfile',
        hint: 'Relative to the root folder.',
        order: 20,
        control: { kind: 'text', placeholder: 'Dockerfile', mono: true },
        default: 'Dockerfile',
        mode: 'override',
        scope: 'service',
        appliesWhen: { op: 'builder', values: ['dockerfile'] },
        binding: { consumer: 'plan', target: 'build.dockerfilePath' },
        validate: (value) =>
            textOf(value) === ''
                ? [
                      problem(
                          'build.dockerfilePath',
                          'A Dockerfile path is required.'
                      ),
                  ]
                : [],
    },
    {
        key: 'build.composeFile',
        section: 'build',
        label: 'Compose file',
        order: 21,
        control: {
            kind: 'text',
            placeholder: 'docker-compose.yml',
            mono: true,
        },
        mode: 'override',
        scope: 'service',
        appliesWhen: { op: 'builder', values: ['compose'] },
        binding: {
            consumer: 'none',
            reason: 'Compose deploys still read the legacy provider config (20a §2).',
        },
    },
    {
        key: 'build.args',
        section: 'build',
        label: 'Build arguments',
        order: 22,
        control: {
            kind: 'rows',
            columns: [
                {
                    key: 'name',
                    label: 'Name',
                    control: { kind: 'text', mono: true },
                },
                { key: 'value', label: 'Value', control: { kind: 'text' } },
            ],
            uniqueBy: 'name',
        },
        mode: 'merge',
        scope: 'service',
        binding: {
            consumer: 'none',
            reason: 'Nothing applies builderConfig.args to a build yet (20a §2).',
        },
        validate: (value) =>
            rowsOf(value).flatMap((row, index) => {
                const name = textOf(row.name)
                return name !== '' && !ENV_VAR_NAME.test(name)
                    ? [
                          problem(
                              `build.args[${String(index)}].name`,
                              `'${name}' is not a build-argument name.`
                          ),
                      ]
                    : []
            }),
    },

    // ── runtime ──────────────────────────────────────────────────────────────
    {
        key: 'runtime.replicas',
        section: 'runtime',
        label: 'Replicas',
        hint: 'How many copies run. 0 stops it without deleting it.',
        order: 30,
        control: { kind: 'number', min: 0, max: 100 },
        default: 1,
        mode: 'override',
        scope: 'service',
        supports: { runner: ['swarm', 'docker'] },
        binding: { consumer: 'plan', target: 'replicas' },
    },
    {
        key: 'runtime.cpuCores',
        section: 'runtime',
        label: 'CPU limit',
        order: 31,
        control: { kind: 'quantity', unit: 'cores' },
        mode: 'override',
        scope: 'environment',
        binding: { consumer: 'plan', target: 'resources.limits.cpu' },
        checks: [
            {
                code: 'cpu-positive',
                message: 'CPU must be greater than zero.',
                path: 'runtime.cpuCores',
                when: { op: 'lte', key: 'runtime.cpuCores', value: 0 },
            },
        ],
    },
    {
        key: 'runtime.memoryMiB',
        section: 'runtime',
        label: 'Memory limit',
        order: 32,
        control: { kind: 'quantity', unit: 'mib' },
        mode: 'override',
        scope: 'environment',
        binding: { consumer: 'plan', target: 'resources.limits.memory' },
        validate: (value) =>
            typeof value === 'number' && value >= 1
                ? []
                : [
                      problem(
                          'runtime.memoryMiB',
                          'Memory must be at least 1 MiB.'
                      ),
                  ],
    },
    {
        key: 'runtime.image',
        section: 'runtime',
        label: 'Image for this environment',
        hint: "Pins the image this environment runs, without changing the service's base image. Empty means the base image.",
        order: 29,
        control: {
            kind: 'text',
            mono: true,
            placeholder: 'registry.example/app:1.2.3',
        },
        mode: 'override',
        scope: 'environment',
        binding: { consumer: 'plan', target: 'providerConfig.image' },
        validate: (value) => {
            const image = textOf(value)
            if (image === '') {
                return [
                    problem('runtime.image', 'An image reference is required.'),
                ]
            }
            const valid =
                /^(?:[a-z0-9.-]+(?::\d+)?\/)?[a-z0-9]+(?:[._/-][a-z0-9]+)*(?::[A-Za-z0-9._-]+)?(?:@sha256:[a-f0-9]{64})?$/.test(
                    image
                )
            return valid
                ? []
                : [
                      problem(
                          'runtime.image',
                          `'${image}' is not an image reference.`
                      ),
                  ]
        },
    },
    {
        key: 'runtime.startCommand',
        section: 'runtime',
        label: 'Start command',
        hint: 'Overrides the image command.',
        order: 33,
        control: { kind: 'text', mono: true },
        mode: 'override',
        scope: 'service',
        binding: { consumer: 'plan', target: 'command' },
        validate: (value) =>
            textOf(value) === ''
                ? [
                      problem(
                          'runtime.startCommand',
                          'The command cannot be empty.'
                      ),
                  ]
                : [],
    },
    {
        key: 'runtime.restartPolicy',
        section: 'runtime',
        label: 'Restart policy',
        order: 34,
        control: {
            kind: 'select',
            options: [
                { value: 'none', label: 'Never' },
                { value: 'on-failure', label: 'On failure' },
                { value: 'any', label: 'Always' },
            ],
        },
        default: 'on-failure',
        mode: 'override',
        scope: 'service',
        binding: { consumer: 'plan', target: 'restartPolicy' },
        checks: [
            {
                code: 'restart-attempts',
                message: 'A retry limit needs On failure.',
                path: 'runtime.restartPolicy',
                when: {
                    all: [
                        { op: 'set', key: 'runtime.restartMaxAttempts' },
                        {
                            op: 'ne',
                            key: 'runtime.restartPolicy',
                            value: 'on-failure',
                        },
                    ],
                },
            },
        ],
    },
    {
        key: 'runtime.restartMaxAttempts',
        section: 'runtime',
        label: 'Retry limit',
        order: 35,
        control: { kind: 'number', min: 1, max: 1000 },
        mode: 'override',
        scope: 'service',
        appliesWhen: {
            op: 'eq',
            key: 'runtime.restartPolicy',
            value: 'on-failure',
        },
        binding: {
            consumer: 'plan',
            target: 'restartPolicy.maximumRetryCount',
        },
    },
    {
        key: 'runtime.stopGracePeriodSeconds',
        section: 'runtime',
        label: 'Graceful shutdown',
        hint: 'Time between SIGTERM and SIGKILL.',
        order: 36,
        control: { kind: 'quantity', unit: 'seconds' },
        mode: 'override',
        scope: 'environment',
        binding: {
            consumer: 'plan',
            target: 'stopGracePeriodSeconds',
        },
    },
    {
        key: 'runtime.health.path',
        section: 'runtime',
        label: 'Health path',
        order: 40,
        control: { kind: 'text', placeholder: '/healthz', mono: true },
        mode: 'override',
        scope: 'service',
        appliesWhen: { op: 'truthy', key: 'runtime.health.enabled' },
        binding: { consumer: 'plan', target: 'healthcheck.path' },
        validate: (value, values) => {
            const command = textOf(values['runtime.health.command'])
            if (command !== '') return []
            const path = textOf(value)
            if (path === '') {
                return [
                    problem(
                        'runtime.health.path',
                        'A health check needs a path or a command.'
                    ),
                ]
            }
            return path.startsWith('/')
                ? []
                : [
                      problem(
                          'runtime.health.path',
                          'The health path must start with "/".'
                      ),
                  ]
        },
    },
    {
        key: 'runtime.health.enabled',
        section: 'runtime',
        label: 'Health check',
        order: 39,
        control: { kind: 'boolean' },
        default: true,
        mode: 'override',
        scope: 'service',
        binding: { consumer: 'plan', target: 'healthcheck.enabled' },
    },
    {
        key: 'runtime.health.intervalSeconds',
        section: 'runtime',
        label: 'Check every',
        order: 41,
        control: { kind: 'quantity', unit: 'seconds' },
        default: 30,
        mode: 'override',
        scope: 'service',
        binding: { consumer: 'plan', target: 'healthcheck.intervalSeconds' },
        validate: (value) =>
            typeof value === 'number' && value > 0
                ? []
                : [
                      problem(
                          'runtime.health.intervalSeconds',
                          'The interval must be greater than zero.'
                      ),
                  ],
    },
    {
        key: 'runtime.health.timeoutSeconds',
        section: 'runtime',
        label: 'Timeout',
        order: 42,
        control: { kind: 'quantity', unit: 'seconds' },
        default: 5,
        mode: 'override',
        scope: 'service',
        checks: [
            {
                // A timeout at or above the interval makes every second probe overlap.
                code: 'health-timeout-vs-interval',
                message: 'The timeout must be shorter than the interval.',
                path: 'runtime.health.timeoutSeconds',
                when: {
                    op: 'compare',
                    keys: [
                        'runtime.health.timeoutSeconds',
                        'runtime.health.intervalSeconds',
                    ],
                    cmp: 'gte',
                },
            },
        ],
        binding: { consumer: 'plan', target: 'healthcheck.timeoutSeconds' },
        validate: (value) =>
            typeof value === 'number' && value > 0
                ? []
                : [
                      problem(
                          'runtime.health.timeoutSeconds',
                          'The timeout must be greater than zero.'
                      ),
                  ],
    },
    {
        key: 'runtime.restartDelaySeconds',
        section: 'runtime',
        label: 'Restart delay',
        hint: 'How long the runner waits before restarting a failed task.',
        order: 37,
        control: { kind: 'quantity', unit: 'seconds' },
        mode: 'override',
        scope: 'service',
        appliesWhen: {
            any: [
                { op: 'eq', key: 'runtime.restartPolicy', value: 'on-failure' },
                { op: 'eq', key: 'runtime.restartPolicy', value: 'any' },
            ],
        },
        binding: { consumer: 'plan', target: 'restartPolicy.delaySeconds' },
    },
    {
        key: 'runtime.networkMode',
        section: 'runtime',
        label: 'Network mode',
        order: 38,
        control: {
            kind: 'select',
            options: [
                { value: 'bridge', label: 'Bridge (per container)' },
                { value: 'overlay', label: 'Overlay (swarm services)' },
                { value: 'host', label: 'Host (share the node network)' },
            ],
        },
        mode: 'override',
        scope: 'service',
        supports: { runner: ['swarm', 'docker'] },
        binding: { consumer: 'plan', target: 'networkMode' },
        validate: (value, _values, facts) =>
            value === 'overlay' && facts.runner !== 'swarm'
                ? [
                      problem(
                          'runtime.networkMode',
                          'Overlay networking needs the swarm runner.'
                      ),
                  ]
                : [],
    },
    {
        key: 'runtime.health.retries',
        section: 'runtime',
        label: 'Retries before unhealthy',
        order: 43,
        control: { kind: 'number', min: 1, max: 50 },
        mode: 'override',
        scope: 'service',
        appliesWhen: { op: 'truthy', key: 'runtime.health.enabled' },
        binding: { consumer: 'plan', target: 'healthcheck.retries' },
    },
    {
        key: 'runtime.health.method',
        section: 'runtime',
        label: 'Probe method',
        order: 44,
        control: {
            kind: 'select',
            options: [
                { value: 'GET', label: 'GET' },
                { value: 'HEAD', label: 'HEAD' },
            ],
        },
        default: 'GET',
        mode: 'override',
        scope: 'service',
        appliesWhen: { op: 'truthy', key: 'runtime.health.enabled' },
        binding: { consumer: 'plan', target: 'healthcheck.method' },
    },
    {
        key: 'runtime.health.scheme',
        section: 'runtime',
        label: 'Probe scheme',
        order: 45,
        control: {
            kind: 'select',
            options: [
                { value: 'http', label: 'http' },
                { value: 'https', label: 'https' },
            ],
        },
        default: 'http',
        mode: 'override',
        scope: 'service',
        appliesWhen: { op: 'truthy', key: 'runtime.health.enabled' },
        binding: { consumer: 'plan', target: 'healthcheck.scheme' },
    },
    {
        key: 'runtime.health.host',
        section: 'runtime',
        label: 'Probe host header',
        order: 46,
        control: { kind: 'text', placeholder: 'localhost' },
        mode: 'override',
        scope: 'service',
        appliesWhen: { op: 'truthy', key: 'runtime.health.enabled' },
        binding: { consumer: 'plan', target: 'healthcheck.host' },
        validate: (value) => {
            const host = textOf(value)
            if (host === '') return []
            return /^[A-Za-z0-9.-]+(:\d+)?$/.test(host)
                ? []
                : [
                      problem(
                          'runtime.health.host',
                          'Use a host name, optionally with a port; no scheme or path.'
                      ),
                  ]
        },
    },
    {
        key: 'runtime.health.port',
        section: 'runtime',
        label: 'Probe port',
        order: 47,
        control: { kind: 'number', min: 1, max: 65535 },
        mode: 'override',
        scope: 'service',
        appliesWhen: { op: 'truthy', key: 'runtime.health.enabled' },
        binding: { consumer: 'plan', target: 'healthcheck.port' },
        validate: (value, values) => {
            if (typeof value !== 'number') return []
            const declared = [
                numberAt(values, 'runtime.port'),
                ...rowsOf(values['runtime.ports.entries']).map((row) =>
                    typeof row.containerPort === 'number'
                        ? row.containerPort
                        : undefined
                ),
            ].filter((port): port is number => port !== undefined)
            // Without a declared port the base service port is unknown here; do not guess.
            if (declared.length === 0 || declared.includes(value)) return []
            return [
                problem(
                    'runtime.health.port',
                    `Port ${String(value)} is not one the service publishes (${declared.join(', ')}).`
                ),
            ]
        },
    },
    {
        key: 'runtime.health.startPeriodSeconds',
        section: 'runtime',
        label: 'Start grace',
        hint: 'How long the app may take to boot before probes count.',
        order: 48,
        control: { kind: 'quantity', unit: 'seconds' },
        default: 0,
        mode: 'override',
        scope: 'service',
        appliesWhen: { op: 'truthy', key: 'runtime.health.enabled' },
        binding: { consumer: 'plan', target: 'healthcheck.startPeriodSeconds' },
    },
    {
        key: 'runtime.health.expectedStatus',
        section: 'runtime',
        label: 'Expected status',
        order: 49,
        control: { kind: 'number', min: 100, max: 599 },
        default: 200,
        mode: 'override',
        scope: 'service',
        appliesWhen: { op: 'truthy', key: 'runtime.health.enabled' },
        binding: { consumer: 'plan', target: 'healthcheck.expectedStatus' },
    },
    {
        key: 'runtime.health.expectedText',
        section: 'runtime',
        label: 'Expected body text',
        order: 50,
        control: { kind: 'text' },
        mode: 'override',
        scope: 'service',
        appliesWhen: { op: 'truthy', key: 'runtime.health.enabled' },
        binding: { consumer: 'plan', target: 'healthcheck.expectedText' },
    },
    {
        key: 'runtime.health.command',
        section: 'runtime',
        label: 'Command probe',
        hint: 'Runs inside the container instead of an HTTP probe.',
        order: 51,
        control: {
            kind: 'text',
            mono: true,
            placeholder: 'curl -f http://localhost:3000/healthz',
        },
        mode: 'override',
        scope: 'service',
        appliesWhen: { op: 'truthy', key: 'runtime.health.enabled' },
        binding: { consumer: 'plan', target: 'healthcheck.command' },
    },

    // ── rolling update (swarm) ──────────────────────────────────────────────
    {
        key: 'runtime.update.parallelism',
        section: 'runtime',
        label: 'Update in parallel',
        hint: 'How many tasks are replaced at once.',
        order: 60,
        control: { kind: 'number', min: 1, max: 100 },
        default: 1,
        mode: 'override',
        scope: 'service',
        supports: { runner: ['swarm'] },
        binding: { consumer: 'plan', target: 'updateConfig.parallelism' },
    },
    {
        key: 'runtime.update.delaySeconds',
        section: 'runtime',
        label: 'Delay between tasks',
        order: 61,
        control: { kind: 'quantity', unit: 'seconds' },
        default: 0,
        mode: 'override',
        scope: 'service',
        supports: { runner: ['swarm'] },
        binding: { consumer: 'plan', target: 'updateConfig.delayMs' },
    },
    {
        key: 'runtime.update.order',
        section: 'runtime',
        label: 'Replace order',
        order: 62,
        control: {
            kind: 'select',
            options: [
                { value: 'start-first', label: 'Start the new task first' },
                { value: 'stop-first', label: 'Stop the old task first' },
            ],
        },
        default: 'start-first',
        mode: 'override',
        scope: 'service',
        supports: { runner: ['swarm'] },
        binding: { consumer: 'plan', target: 'updateConfig.order' },
    },
    {
        key: 'runtime.update.failureAction',
        section: 'runtime',
        label: 'When an update fails',
        order: 63,
        control: {
            kind: 'select',
            options: [
                { value: 'rollback', label: 'Roll back automatically' },
                { value: 'pause', label: 'Pause and wait for a person' },
                { value: 'continue', label: 'Continue with the rest' },
            ],
        },
        default: 'rollback',
        mode: 'override',
        scope: 'service',
        supports: { runner: ['swarm'] },
        binding: { consumer: 'plan', target: 'updateConfig.failureAction' },
    },
    {
        key: 'runtime.update.monitorSeconds',
        section: 'runtime',
        label: 'Watch a new task for',
        hint: 'How long a replaced task must keep running before the next one moves.',
        order: 64,
        control: { kind: 'quantity', unit: 'seconds' },
        default: 5,
        mode: 'override',
        scope: 'service',
        supports: { runner: ['swarm'] },
        binding: { consumer: 'plan', target: 'updateConfig.monitorMs' },
    },
    {
        key: 'runtime.update.maxFailureRatio',
        section: 'runtime',
        label: 'Failure ratio that cancels the update',
        order: 65,
        control: { kind: 'number', min: 0, max: 1, step: 0.05 },
        default: 0,
        mode: 'override',
        scope: 'service',
        supports: { runner: ['swarm'] },
        binding: { consumer: 'plan', target: 'updateConfig.maxFailureRatio' },
    },

    // ── volumes ──────────────────────────────────────────────────────────────
    {
        key: 'runtime.volumes',
        section: 'runtime',
        label: 'Volumes',
        hint: 'Persistent storage attached to the container. A removed mount hides its data.',
        order: 70,
        control: {
            kind: 'rows',
            columns: [
                {
                    key: 'kind',
                    label: 'Kind',
                    control: {
                        kind: 'select',
                        options: [
                            { value: 'volume', label: 'Named volume' },
                            { value: 'bind', label: 'Host path' },
                        ],
                    },
                },
                {
                    key: 'source',
                    label: 'Source',
                    control: { kind: 'text', mono: true },
                },
                {
                    key: 'target',
                    label: 'Container path',
                    control: { kind: 'text', mono: true },
                },
                {
                    key: 'readOnly',
                    label: 'Read only',
                    control: { kind: 'boolean' },
                },
            ],
            uniqueBy: 'target',
        },
        mode: 'override',
        scope: 'service',
        supports: { runner: ['swarm', 'docker'] },
        binding: { consumer: 'plan', target: 'mounts' },
        validate: (value) =>
            rowsOf(value).flatMap((row, index) => {
                const source = textOf(row.source)
                const target = textOf(row.target)
                const kind = textOf(row.kind)
                const problems: SettingValueProblem[] = []
                if (source === '') {
                    problems.push(
                        problem(
                            `runtime.volumes[${String(index)}].source`,
                            'A mount needs a source.'
                        )
                    )
                } else if (kind === 'bind' && !source.startsWith('/')) {
                    problems.push(
                        problem(
                            `runtime.volumes[${String(index)}].source`,
                            'A host path must be absolute.'
                        )
                    )
                } else if (kind === 'volume' && !VOLUME_NAME.test(source)) {
                    problems.push(
                        problem(
                            `runtime.volumes[${String(index)}].source`,
                            `'${source}' is not a volume name.`
                        )
                    )
                }
                if (target === '') {
                    problems.push(
                        problem(
                            `runtime.volumes[${String(index)}].target`,
                            'A mount needs a container path.'
                        )
                    )
                } else if (!target.startsWith('/')) {
                    problems.push(
                        problem(
                            `runtime.volumes[${String(index)}].target`,
                            'The container path must be absolute.'
                        )
                    )
                }
                return problems
            }),
    },

    // ── ports ────────────────────────────────────────────────────────────────
    {
        key: 'runtime.port',
        section: 'runtime',
        label: 'Primary port',
        hint: 'The port the service listens on. Routing and the health probe use it.',
        order: 80,
        control: { kind: 'number', min: 1, max: 65535 },
        mode: 'override',
        scope: 'service',
        supports: { runner: ['swarm', 'docker'] },
        binding: { consumer: 'plan', target: 'port' },
    },
    {
        key: 'runtime.ports.entries',
        section: 'runtime',
        label: 'Published ports',
        hint: 'Extra ports to expose, and optionally publish on the node.',
        order: 81,
        control: {
            kind: 'rows',
            columns: [
                {
                    key: 'containerPort',
                    label: 'Container port',
                    control: { kind: 'number', min: 1, max: 65535 },
                },
                {
                    key: 'hostPort',
                    label: 'Node port',
                    control: { kind: 'number', min: 1, max: 65535 },
                },
                {
                    key: 'protocol',
                    label: 'Protocol',
                    control: {
                        kind: 'select',
                        options: [
                            { value: 'tcp', label: 'TCP' },
                            { value: 'udp', label: 'UDP' },
                        ],
                    },
                },
            ],
            uniqueBy: 'containerPort',
        },
        mode: 'override',
        scope: 'service',
        supports: { runner: ['swarm', 'docker'] },
        binding: { consumer: 'plan', target: 'portMappings' },
        validate: (value) => {
            const rows = rowsOf(value)
            const problems: SettingValueProblem[] = []
            const hostPorts = new Map<number, number>()
            for (const [index, row] of rows.entries()) {
                if (typeof row.containerPort !== 'number') {
                    problems.push(
                        problem(
                            `runtime.ports.entries[${String(index)}].containerPort`,
                            'A published port needs its container port.'
                        )
                    )
                }
                if (typeof row.hostPort !== 'number') continue
                const first = hostPorts.get(row.hostPort)
                if (first !== undefined) {
                    problems.push(
                        problem(
                            `runtime.ports.entries[${String(index)}].hostPort`,
                            `Node port ${String(row.hostPort)} is already used by row ${String(first + 1)}.`
                        )
                    )
                } else {
                    hostPorts.set(row.hostPort, index)
                }
            }
            return problems
        },
    },

    // ── placement ────────────────────────────────────────────────────────────
    {
        key: 'runtime.placement.constraints',
        section: 'runtime',
        label: 'Placement constraints',
        hint: 'Where tasks may run, e.g. node.labels.zone is eu-west.',
        order: 90,
        control: {
            kind: 'rows',
            columns: [
                {
                    key: 'key',
                    label: 'Key',
                    control: {
                        kind: 'text',
                        mono: true,
                        placeholder: 'node.labels.zone',
                    },
                },
                {
                    key: 'operator',
                    label: 'Operator',
                    control: {
                        kind: 'select',
                        options: [
                            { value: 'eq', label: 'is' },
                            { value: 'ne', label: 'is not' },
                        ],
                    },
                },
                {
                    key: 'value',
                    label: 'Value',
                    control: { kind: 'text', mono: true },
                },
            ],
            uniqueBy: 'key',
        },
        mode: 'override',
        scope: 'service',
        supports: { runner: ['swarm'] },
        binding: { consumer: 'plan', target: 'placement.constraints' },
        validate: (value) =>
            rowsOf(value).flatMap((row, index) => {
                const key = textOf(row.key)
                const problems: SettingValueProblem[] = []
                if (key === '') {
                    problems.push(
                        problem(
                            `runtime.placement.constraints[${String(index)}].key`,
                            'A placement constraint needs a key.'
                        )
                    )
                } else if (!SWARM_CONSTRAINT.test(key)) {
                    problems.push(
                        problem(
                            `runtime.placement.constraints[${String(index)}].key`,
                            `'${key}' is not a swarm constraint key (node.labels.zone, node.id, …).`
                        )
                    )
                }
                if (textOf(row.value) === '') {
                    problems.push(
                        problem(
                            `runtime.placement.constraints[${String(index)}].value`,
                            'A constraint needs a value.'
                        )
                    )
                }
                return problems
            }),
    },
    {
        key: 'runtime.placement.strategy',
        section: 'runtime',
        label: 'Placement strategy',
        order: 91,
        control: {
            kind: 'select',
            options: [
                { value: 'spread', label: 'Spread across nodes' },
                { value: 'none', label: 'No preference' },
            ],
        },
        default: 'spread',
        mode: 'override',
        scope: 'service',
        supports: { runner: ['swarm'] },
        binding: { consumer: 'plan', target: 'placement.strategy' },
    },

    // ── deploy ───────────────────────────────────────────────────────────────
    {
        key: 'promotion.enabled',
        section: 'deploy',
        label: 'Allow promotion',
        hint: 'Off by default. Promotion is available only when this is on and the caller holds one of the roles below.',
        order: 95,
        control: { kind: 'boolean' },
        default: false,
        mode: 'override',
        scope: 'service',
        enforceable: true,
        binding: {
            consumer: 'display',
            reason: 'Read by the promotion gate; it is not a build/deploy plan value.',
        },
    },
    {
        key: 'promotion.allowedRoles',
        section: 'deploy',
        label: 'Roles allowed to promote',
        hint: 'The roles that may promote when promotion is on. Platform roles do not bypass this list.',
        order: 96,
        control: {
            kind: 'multiselect',
            options: [
                { value: 'owner', label: 'Owner' },
                { value: 'maintainer', label: 'Maintainer' },
                { value: 'deployer', label: 'Deployer' },
                { value: 'member', label: 'Member' },
            ],
        },
        default: ['owner', 'maintainer'],
        mode: 'override',
        scope: 'service',
        enforceable: true,
        appliesWhen: { op: 'truthy', key: 'promotion.enabled' },
        binding: {
            consumer: 'display',
            reason: 'Read by the promotion gate; it is not a build/deploy plan value.',
        },
    },
    {
        key: 'promotion.targetKinds',
        section: 'deploy',
        label: 'Target kinds',
        hint: 'Empty means any environment kind. Otherwise a target must have one of these kinds. Name-level allowlists are a follow-up.',
        order: 97,
        control: {
            kind: 'multiselect',
            options: [
                { value: 'stable', label: 'Stable' },
                { value: 'preview', label: 'Preview' },
                { value: 'ephemeral', label: 'Ephemeral' },
            ],
        },
        default: [],
        mode: 'override',
        scope: 'service',
        enforceable: true,
        appliesWhen: { op: 'truthy', key: 'promotion.enabled' },
        binding: {
            consumer: 'display',
            reason: 'Read by the promotion gate; it is not a build/deploy plan value.',
        },
    },

    // ── observability ────────────────────────────────────────────────────────
    {
        key: 'observability.metrics.enabled',
        section: 'observability',
        label: 'Metrics scraping',
        hint: 'Expose this service as a Prometheus/VM scrape target.',
        order: 100,
        control: { kind: 'boolean' },
        default: false,
        mode: 'override',
        scope: 'service',
        binding: { consumer: 'plan', target: 'metrics' },
        checks: [
            {
                // Enabling scraping without a port would emit a target nothing can reach.
                code: 'metrics-port-required',
                message: 'Metrics scraping needs a port.',
                path: 'observability.metrics.port',
                when: {
                    all: [
                        { op: 'truthy', key: 'observability.metrics.enabled' },
                        { op: 'unset', key: 'observability.metrics.port' },
                    ],
                },
            },
        ],
    },
    {
        key: 'observability.metrics.path',
        section: 'observability',
        label: 'Metrics path',
        hint: 'The HTTP path the metrics endpoint serves.',
        order: 101,
        control: { kind: 'text', placeholder: '/metrics', mono: true },
        default: '/metrics',
        mode: 'override',
        scope: 'service',
        appliesWhen: { op: 'truthy', key: 'observability.metrics.enabled' },
        binding: { consumer: 'plan', target: 'metrics' },
        validate: (value) => {
            const path = textOf(value)
            if (path === '') {
                return [
                    problem(
                        'observability.metrics.path',
                        'A metrics path is required.'
                    ),
                ]
            }
            return path.startsWith('/')
                ? []
                : [
                      problem(
                          'observability.metrics.path',
                          'The metrics path must start with "/".'
                      ),
                  ]
        },
    },
    {
        key: 'observability.metrics.port',
        section: 'observability',
        label: 'Metrics port',
        hint: 'The port the metrics endpoint listens on, inside the container.',
        order: 102,
        control: { kind: 'number', min: 1, max: 65535 },
        mode: 'override',
        scope: 'service',
        appliesWhen: { op: 'truthy', key: 'observability.metrics.enabled' },
        binding: { consumer: 'plan', target: 'metrics' },
        validate: (value, values) => {
            if (typeof value !== 'number') return []
            const declared = [
                numberAt(values, 'runtime.port'),
                ...rowsOf(values['runtime.ports.entries']).map((row) =>
                    typeof row.containerPort === 'number'
                        ? row.containerPort
                        : undefined
                ),
            ].filter((port): port is number => port !== undefined)
            // Without a declared port the base service port is unknown here; do not guess.
            if (declared.length === 0 || declared.includes(value)) return []
            return [
                problem(
                    'observability.metrics.port',
                    `Port ${String(value)} is not one the service publishes (${declared.join(', ')}).`
                ),
            ]
        },
    },
    {
        key: 'observability.metrics.intervalSeconds',
        section: 'observability',
        label: 'Scrape every',
        order: 103,
        control: { kind: 'quantity', unit: 'seconds' },
        default: 15,
        mode: 'override',
        scope: 'service',
        appliesWhen: { op: 'truthy', key: 'observability.metrics.enabled' },
        binding: { consumer: 'plan', target: 'metrics' },
        validate: (value) =>
            typeof value === 'number' && value > 0
                ? []
                : [
                      problem(
                          'observability.metrics.intervalSeconds',
                          'The scrape interval must be greater than zero.'
                      ),
                  ],
    },
    {
        key: 'observability.metrics.scheme',
        section: 'observability',
        label: 'Metrics scheme',
        order: 104,
        control: {
            kind: 'select',
            options: [
                { value: 'http', label: 'http' },
                { value: 'https', label: 'https' },
            ],
        },
        default: 'http',
        mode: 'override',
        scope: 'service',
        appliesWhen: { op: 'truthy', key: 'observability.metrics.enabled' },
        binding: { consumer: 'plan', target: 'metrics' },
    },
]

/** The registry by key; the compiler and the form both read through it. */
export const SETTING_SPEC_BY_KEY: ReadonlyMap<string, SettingSpec> = new Map(
    SETTING_SPECS.map((spec) => [spec.key, spec])
)

export const SETTING_SECTIONS = [
    'source',
    'build',
    'runtime',
    'networking',
    'deploy',
    'preview',
    'observability',
] as const
