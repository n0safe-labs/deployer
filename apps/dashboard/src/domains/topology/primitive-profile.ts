import { TOOL_CATALOG } from './catalog'
import {
    primitiveInfo,
    type Exposure,
    type PortProtocol,
    type Primitive,
} from './types'

/**
 * What it takes to describe each primitive.
 *
 * A web app, a cron and a database share almost nothing when you create them: the app needs a
 * repository and a port, the cron needs a schedule and a command, the database needs an engine, a
 * volume size and a backup rule. The form used to ask all three the same questions. A PROFILE says,
 * for one primitive, which source it can come from, which product presets exist, which extra
 * fields it has, and which ports it starts with, so the form can show only what that primitive
 * needs and the model can store what it asked.
 *
 * It is data plus a few pure helpers, so adding "Typesense" or "a Python worker" is one entry.
 */

export interface PortSeed {
    name: string
    number: number
    protocol: PortProtocol
}

/** A product the primitive is usually run as: PostgreSQL, Redis, Grafana. Choosing one fills the image and ports. */
export interface Preset {
    value: string
    label: string
    image: string
    ports: PortSeed[]
    /** What the operator must still do: a password variable, a volume. */
    note: string
}

export type FieldSpec =
    | {
          kind: 'text'
          key: string
          label: string
          hint?: string
          placeholder?: string
          mono?: boolean
          optional?: boolean
          default: string
      }
    | {
          kind: 'number'
          key: string
          label: string
          hint?: string
          unit?: string
          optional?: boolean
          default: string
          min: number
          max: number
      }
    | {
          kind: 'select'
          key: string
          label: string
          hint?: string
          options: readonly {
              value: string
              label: string
              description?: string
          }[]
          default: string
      }
    | {
          kind: 'toggle'
          key: string
          label: string
          hint?: string
          default: string
      }

export type SourceKind = 'git' | 'image'

export interface Profile {
    primitive: Primitive
    /** What a new component of this primitive starts from. Any provider can be chosen; a database is usually a published image, a web app usually code. */
    defaultSource: SourceKind
    presetLabel: string | null
    presets: readonly Preset[]
    /** The preset chosen first, when there are presets. */
    defaultPreset: string | null
    /** Ports a new component starts with, when no preset says otherwise. */
    ports: readonly PortSeed[]
    portsHint: string
    fields: readonly FieldSpec[]
    command: {
        label: string
        hint: string
        placeholder: string
        required: boolean
    } | null
    health: { label: string; hint: string; default: string } | null
    /** Shows replicas, placement and rollout. A scheduled task has none: it runs when it is time. */
    scalable: boolean
    /** One line shown above the form: what this primitive is and what it will do here. */
    summary: string
}

const DB_NOTE = (variable: string) =>
    `Needs ${variable} in the variables before its first release, and a volume for its data.`

const DATABASES: readonly Preset[] = [
    {
        value: 'postgres',
        label: 'PostgreSQL',
        image: 'postgres:16-alpine',
        ports: [{ name: 'postgres', number: 5432, protocol: 'tcp' }],
        note: DB_NOTE('POSTGRES_PASSWORD'),
    },
    {
        value: 'mysql',
        label: 'MySQL',
        image: 'mysql:8',
        ports: [{ name: 'mysql', number: 3306, protocol: 'tcp' }],
        note: DB_NOTE('MYSQL_ROOT_PASSWORD'),
    },
    {
        value: 'mariadb',
        label: 'MariaDB',
        image: 'mariadb:11',
        ports: [{ name: 'mysql', number: 3306, protocol: 'tcp' }],
        note: DB_NOTE('MARIADB_ROOT_PASSWORD'),
    },
    {
        value: 'mongo',
        label: 'MongoDB',
        image: 'mongo:7',
        ports: [{ name: 'mongo', number: 27017, protocol: 'tcp' }],
        note: DB_NOTE('MONGO_INITDB_ROOT_PASSWORD'),
    },
    {
        value: 'clickhouse',
        label: 'ClickHouse',
        image: 'clickhouse/clickhouse-server:24',
        ports: [
            { name: 'http', number: 8123, protocol: 'http' },
            { name: 'native', number: 9000, protocol: 'tcp' },
        ],
        note: 'Analytics store. Give it a volume and a user in the variables.',
    },
    {
        value: 'other',
        label: 'Another image',
        image: '',
        ports: [],
        note: 'Set the image and the port yourself.',
    },
]

const CACHES: readonly Preset[] = [
    {
        value: 'redis',
        label: 'Redis',
        image: 'redis:7-alpine',
        ports: [{ name: 'redis', number: 6379, protocol: 'tcp' }],
        note: 'Memory only unless persistence is on below.',
    },
    {
        value: 'valkey',
        label: 'Valkey',
        image: 'valkey/valkey:8-alpine',
        ports: [{ name: 'redis', number: 6379, protocol: 'tcp' }],
        note: 'Redis-compatible and open source. Memory only unless persistence is on.',
    },
    {
        value: 'memcached',
        label: 'Memcached',
        image: 'memcached:1.6-alpine',
        ports: [{ name: 'memcached', number: 11211, protocol: 'tcp' }],
        note: 'Memory only; it has no persistence.',
    },
]

const QUEUES: readonly Preset[] = [
    {
        value: 'rabbitmq',
        label: 'RabbitMQ',
        image: 'rabbitmq:3-management',
        ports: [
            { name: 'amqp', number: 5672, protocol: 'tcp' },
            { name: 'management', number: 15672, protocol: 'http' },
        ],
        note: 'Set RABBITMQ_DEFAULT_USER and RABBITMQ_DEFAULT_PASS.',
    },
    {
        value: 'nats',
        label: 'NATS',
        image: 'nats:2-alpine',
        ports: [{ name: 'nats', number: 4222, protocol: 'tcp' }],
        note: 'Add -js to the command for JetStream (durable streams).',
    },
    {
        value: 'redpanda',
        label: 'Redpanda (Kafka API)',
        image: 'redpandadata/redpanda:v24.2.1',
        ports: [{ name: 'kafka', number: 9092, protocol: 'tcp' }],
        note: 'Needs several GiB of memory in production.',
    },
]

const OBJECT_STORES: readonly Preset[] = [
    {
        value: 'minio',
        label: 'MinIO',
        image: 'minio/minio:latest',
        ports: [
            { name: 's3', number: 9000, protocol: 'http' },
            { name: 'console', number: 9001, protocol: 'http' },
        ],
        note: 'Set MINIO_ROOT_USER and MINIO_ROOT_PASSWORD, and run "server /data --console-address :9001".',
    },
    {
        value: 'garage',
        label: 'Garage',
        image: 'dxflrs/garage:v1.0.1',
        ports: [{ name: 's3', number: 3900, protocol: 'http' }],
        note: 'A small S3-compatible store; configure garage.toml in a mounted file.',
    },
]

const SEARCHES: readonly Preset[] = [
    {
        value: 'meilisearch',
        label: 'Meilisearch',
        image: 'getmeili/meilisearch:v1',
        ports: [{ name: 'http', number: 7700, protocol: 'http' }],
        note: 'Set MEILI_MASTER_KEY.',
    },
    {
        value: 'typesense',
        label: 'Typesense',
        image: 'typesense/typesense:27.1',
        ports: [{ name: 'http', number: 8108, protocol: 'http' }],
        note: 'Set the API key with --api-key in the command.',
    },
    {
        value: 'elasticsearch',
        label: 'Elasticsearch',
        image: 'elasticsearch:8.15.0',
        ports: [{ name: 'http', number: 9200, protocol: 'http' }],
        note: 'Heavy: give it at least 2 GiB of memory.',
    },
]

const PROXIES: readonly Preset[] = [
    {
        value: 'traefik',
        label: 'Traefik',
        image: 'traefik:v3',
        ports: [
            { name: 'web', number: 80, protocol: 'http' },
            { name: 'websecure', number: 443, protocol: 'https' },
        ],
        note: 'Configure its routes in a mounted file or labels.',
    },
    {
        value: 'caddy',
        label: 'Caddy',
        image: 'caddy:2-alpine',
        ports: [
            { name: 'web', number: 80, protocol: 'http' },
            { name: 'websecure', number: 443, protocol: 'https' },
        ],
        note: 'Mount a Caddyfile.',
    },
    {
        value: 'nginx',
        label: 'nginx',
        image: 'nginx:1.27-alpine',
        ports: [{ name: 'web', number: 80, protocol: 'http' }],
        note: 'Mount an nginx.conf with its upstreams.',
    },
    {
        value: 'haproxy',
        label: 'HAProxy',
        image: 'haproxy:3.0-alpine',
        ports: [{ name: 'web', number: 80, protocol: 'http' }],
        note: 'Mount haproxy.cfg.',
    },
]

const GATEWAYS: readonly Preset[] = [
    {
        value: 'kong',
        label: 'Kong',
        image: 'kong:3.7',
        ports: [
            { name: 'proxy', number: 8000, protocol: 'http' },
            { name: 'admin', number: 8001, protocol: 'http' },
        ],
        note: 'Run it DB-less with a declarative config, or give it a database.',
    },
    {
        value: 'envoy',
        label: 'Envoy',
        image: 'envoyproxy/envoy:v1.31-latest',
        ports: [
            { name: 'listener', number: 10000, protocol: 'http' },
            { name: 'admin', number: 9901, protocol: 'http' },
        ],
        note: 'Mount envoy.yaml.',
    },
    {
        value: 'krakend',
        label: 'KrakenD',
        image: 'krakend:2.7',
        ports: [{ name: 'http', number: 8080, protocol: 'http' }],
        note: 'Mount krakend.json describing the endpoints.',
    },
]

const TOOLS: readonly Preset[] = [
    ...TOOL_CATALOG.map((tool) => ({
        value: tool.id,
        label: tool.name,
        image: tool.image,
        ports: tool.ports.map((port) => ({
            name: port.name,
            number: port.number,
            protocol: port.protocol,
        })),
        note: tool.description,
    })),
    {
        value: 'custom',
        label: 'Another tool',
        image: '',
        ports: [],
        note: 'Any image: a console, an exporter, a mail catcher.',
    },
]

const base = (
    primitive: Primitive
): Pick<
    Profile,
    | 'primitive'
    | 'defaultSource'
    | 'presetLabel'
    | 'presets'
    | 'defaultPreset'
    | 'scalable'
    | 'command'
    | 'health'
> => ({
    primitive,
    defaultSource: 'git',
    presetLabel: null,
    presets: [],
    defaultPreset: null,
    scalable: true,
    command: null,
    health: null,
})

export const PROFILES: Record<Primitive, Profile> = {
    webapp: {
        ...base('webapp'),
        ports: [{ name: 'http', number: 3000, protocol: 'http' }],
        portsHint:
            'The port your server listens on. Public by default: a router and a hostname are created for it.',
        command: {
            label: 'Start command',
            hint: 'Empty uses the command the image or Dockerfile defines.',
            placeholder: 'node server.js',
            required: false,
        },
        health: {
            label: 'Health check path',
            hint: 'A path that answers 200 when a copy is ready to take traffic.',
            default: '/',
        },
        fields: [
            {
                kind: 'select',
                key: 'framework',
                label: 'Framework',
                hint: 'Only used to pick the port and build hints; it does not change how it runs.',
                options: [
                    { value: 'auto', label: 'Detect from the repository' },
                    { value: 'next', label: 'Next.js' },
                    { value: 'node', label: 'Node.js' },
                    { value: 'python', label: 'Python' },
                    { value: 'go', label: 'Go' },
                    { value: 'php', label: 'PHP' },
                    { value: 'ruby', label: 'Ruby' },
                    { value: 'other', label: 'Something else' },
                ],
                default: 'auto',
            },
            {
                kind: 'toggle',
                key: 'sticky',
                label: 'Keep a visitor on the same copy',
                hint: 'Sticky sessions at the load balancer. Turn on only if the app keeps session state in memory.',
                default: 'false',
            },
        ],
        summary:
            'Serves pages to people. It gets a public hostname, a router and, with more than one copy, a load balancer.',
    },
    api: {
        ...base('api'),
        ports: [{ name: 'http', number: 3000, protocol: 'http' }],
        portsHint:
            'Reached by other services, not by the internet, unless you open it.',
        command: {
            label: 'Start command',
            hint: 'Empty uses the command the image or Dockerfile defines.',
            placeholder: 'node dist/main.js',
            required: false,
        },
        health: {
            label: 'Health check path',
            hint: 'A path that answers 200 when a copy is ready.',
            default: '/health',
        },
        fields: [
            {
                kind: 'select',
                key: 'style',
                label: 'Speaks',
                options: [
                    { value: 'rest', label: 'REST or JSON over HTTP' },
                    { value: 'grpc', label: 'gRPC' },
                    { value: 'graphql', label: 'GraphQL' },
                ],
                default: 'rest',
            },
            {
                kind: 'text',
                key: 'basePath',
                label: 'Base path',
                hint: 'Where a router mounts it when you publish it, like /v1.',
                placeholder: '/v1',
                mono: true,
                optional: true,
                default: '',
            },
            {
                kind: 'number',
                key: 'timeoutSeconds',
                label: 'Request timeout',
                unit: 'seconds',
                hint: 'The balancer gives up on a copy after this long.',
                default: '30',
                min: 1,
                max: 600,
            },
        ],
        summary:
            'Answers other programs. Private to the project until you publish a route.',
    },
    'static-site': {
        ...base('static-site'),
        ports: [{ name: 'http', number: 80, protocol: 'http' }],
        portsHint: 'Served by a small web server inside the container.',
        fields: [
            {
                kind: 'select',
                key: 'cache',
                label: 'Browser caching',
                options: [
                    {
                        value: 'hashed',
                        label: 'Long for hashed files, none for HTML',
                    },
                    { value: 'short', label: 'A few minutes for everything' },
                    { value: 'none', label: 'No caching' },
                ],
                default: 'hashed',
            },
        ],
        summary:
            'Files served as they are. How they are built (command and output folder) is set in the Build section; there is no server code, so no start command or health path.',
    },
    function: {
        ...base('function'),
        ports: [{ name: 'http', number: 3000, protocol: 'http' }],
        portsHint:
            'The function listens here while it runs; the platform starts it on the first request.',
        health: {
            label: 'Readiness path',
            hint: 'The platform waits for it before sending the first request.',
            default: '/',
        },
        fields: [
            {
                kind: 'number',
                key: 'timeoutSeconds',
                label: 'Longest run',
                unit: 'seconds',
                hint: 'A request that takes longer is stopped.',
                default: '60',
                min: 1,
                max: 900,
            },
            {
                kind: 'number',
                key: 'concurrency',
                label: 'Requests at once per copy',
                default: '10',
                min: 1,
                max: 1000,
            },
            {
                kind: 'number',
                key: 'maxInstances',
                label: 'Most copies',
                hint: 'Caps cost and the load on what it depends on.',
                default: '20',
                min: 1,
                max: 1000,
            },
            {
                kind: 'number',
                key: 'idleSeconds',
                label: 'Stop after idle for',
                unit: 'seconds',
                hint: 'It scales to zero when nobody calls it.',
                default: '300',
                min: 10,
                max: 86_400,
            },
        ],
        command: {
            label: 'Start command',
            hint: 'Empty uses the command the image defines.',
            placeholder: 'node handler.js',
            required: false,
        },
        summary:
            'Runs per request and scales to zero. You pay for time it runs, and the first call after idle is slower.',
    },
    worker: {
        ...base('worker'),
        ports: [],
        portsHint:
            'A worker usually opens no port. Add one only for metrics or a health endpoint.',
        command: {
            label: 'Start command',
            hint: 'The command that takes jobs and does them.',
            placeholder: 'node dist/worker.js',
            required: false,
        },
        fields: [
            {
                kind: 'number',
                key: 'concurrency',
                label: 'Jobs at once per copy',
                default: '5',
                min: 1,
                max: 1000,
            },
            {
                kind: 'number',
                key: 'gracePeriodSeconds',
                label: 'Time to finish a job on stop',
                unit: 'seconds',
                hint: 'On a release or a scale down, a copy gets this long to finish what it is doing.',
                default: '30',
                min: 0,
                max: 3600,
            },
        ],
        summary:
            'Takes jobs from a queue. It listens on nothing, so it is only reached through what it connects to.',
    },
    cron: {
        ...base('cron'),
        ports: [],
        portsHint: 'A scheduled task has no ports.',
        scalable: false,
        command: {
            label: 'Command',
            hint: 'What runs each time. The task stops when it exits.',
            placeholder: 'node dist/nightly.js',
            required: true,
        },
        fields: [
            {
                kind: 'select',
                key: 'schedulePreset',
                label: 'How often',
                options: [
                    { value: '*/15 * * * *', label: 'Every 15 minutes' },
                    { value: '0 * * * *', label: 'Every hour' },
                    { value: '0 3 * * *', label: 'Every day at 03:00' },
                    { value: '0 4 * * 1', label: 'Every Monday at 04:00' },
                    {
                        value: '0 5 1 * *',
                        label: 'On the 1st of each month at 05:00',
                    },
                    { value: 'custom', label: 'A custom schedule' },
                ],
                default: '0 3 * * *',
            },
            {
                kind: 'text',
                key: 'schedule',
                label: 'Schedule',
                hint: 'Five fields: minute, hour, day of month, month, day of week.',
                placeholder: '0 3 * * *',
                mono: true,
                default: '0 3 * * *',
            },
            {
                kind: 'select',
                key: 'timezone',
                label: 'Time zone',
                options: [
                    { value: 'UTC', label: 'UTC' },
                    { value: 'Europe/Paris', label: 'Europe/Paris' },
                    { value: 'America/New_York', label: 'America/New_York' },
                    { value: 'Asia/Tokyo', label: 'Asia/Tokyo' },
                ],
                default: 'UTC',
            },
            {
                kind: 'select',
                key: 'overlap',
                label: 'If the last run is still going',
                options: [
                    {
                        value: 'skip',
                        label: 'Skip this run',
                        description: 'The safe default.',
                    },
                    { value: 'allow', label: 'Start another alongside' },
                    {
                        value: 'replace',
                        label: 'Stop the old one and start fresh',
                    },
                ],
                default: 'skip',
            },
            {
                kind: 'number',
                key: 'timeoutMinutes',
                label: 'Stop it after',
                unit: 'minutes',
                hint: 'A run that takes longer is killed and counted as failed.',
                default: '30',
                min: 1,
                max: 1440,
            },
            {
                kind: 'number',
                key: 'retries',
                label: 'Retries after a failure',
                default: '1',
                min: 0,
                max: 10,
            },
        ],
        summary:
            'Runs on a schedule, then stops. It costs nothing between runs and keeps a history of each one.',
    },
    job: {
        ...base('job'),
        ports: [],
        portsHint: 'A job has no ports.',
        scalable: false,
        command: {
            label: 'Command',
            hint: 'What runs. The job is done when it exits with 0.',
            placeholder: 'node dist/migrate.js',
            required: true,
        },
        fields: [
            {
                kind: 'select',
                key: 'trigger',
                label: 'When it runs',
                options: [
                    {
                        value: 'release',
                        label: 'Before each release',
                        description:
                            'A migration: the release waits for it, and stops if it fails.',
                    },
                    {
                        value: 'manual',
                        label: 'Only when I start it',
                        description: 'An import or a backfill.',
                    },
                ],
                default: 'release',
            },
            {
                kind: 'number',
                key: 'timeoutMinutes',
                label: 'Stop it after',
                unit: 'minutes',
                default: '15',
                min: 1,
                max: 1440,
            },
            {
                kind: 'number',
                key: 'retries',
                label: 'Retries after a failure',
                default: '0',
                min: 0,
                max: 10,
            },
        ],
        summary:
            'Runs once and exits. Run before a release, it can block the release when it fails.',
    },
    database: {
        ...base('database'),
        defaultSource: 'image',
        presetLabel: 'Engine',
        presets: DATABASES,
        defaultPreset: 'postgres',
        ports: [{ name: 'postgres', number: 5432, protocol: 'tcp' }],
        portsHint:
            'Reached by services of this project. It is never given a public route by default.',
        fields: [
            {
                kind: 'number',
                key: 'storageGiB',
                label: 'Storage',
                unit: 'GiB',
                hint: 'The size of the data volume. It can grow later, not shrink.',
                default: '10',
                min: 1,
                max: 16_384,
            },
            {
                kind: 'text',
                key: 'databaseName',
                label: 'First database',
                hint: 'Created when the volume is empty.',
                placeholder: 'app',
                mono: true,
                optional: true,
                default: 'app',
            },
            {
                kind: 'select',
                key: 'backups',
                label: 'Backups',
                options: [
                    { value: 'daily', label: 'Every day, keep 7' },
                    { value: 'hourly', label: 'Every hour, keep 24' },
                    { value: 'weekly', label: 'Every week, keep 4' },
                    { value: 'off', label: 'No backups' },
                ],
                default: 'daily',
            },
            {
                kind: 'toggle',
                key: 'pitr',
                label: 'Point-in-time recovery',
                hint: 'Keeps the write-ahead log so you can restore to any second in the last 7 days.',
                default: 'false',
            },
        ],
        summary:
            'Keeps data on a volume with a stable identity. It is never scaled to zero or restarted with its data thrown away.',
    },
    cache: {
        ...base('cache'),
        defaultSource: 'image',
        presetLabel: 'Engine',
        presets: CACHES,
        defaultPreset: 'redis',
        ports: [{ name: 'redis', number: 6379, protocol: 'tcp' }],
        portsHint: 'Reached by services of this project.',
        fields: [
            {
                kind: 'number',
                key: 'maxMemoryMiB',
                label: 'Memory it may use',
                unit: 'MiB',
                hint: 'When full, the oldest keys are dropped.',
                default: '256',
                min: 16,
                max: 524_288,
            },
            {
                kind: 'select',
                key: 'eviction',
                label: 'When memory is full',
                options: [
                    {
                        value: 'allkeys-lru',
                        label: 'Drop the least recently used key',
                    },
                    {
                        value: 'volatile-lru',
                        label: 'Drop the least recently used key that has an expiry',
                    },
                    { value: 'noeviction', label: 'Refuse new writes' },
                ],
                default: 'allkeys-lru',
            },
            {
                kind: 'toggle',
                key: 'persistence',
                label: 'Keep data across restarts',
                hint: 'Writes snapshots to a volume. Off means a restart empties it, which is fine for a pure cache.',
                default: 'false',
            },
        ],
        summary:
            'Hot data in memory. One copy by default; losing it must not lose anything you cannot rebuild.',
    },
    queue: {
        ...base('queue'),
        defaultSource: 'image',
        presetLabel: 'Broker',
        presets: QUEUES,
        defaultPreset: 'rabbitmq',
        ports: [
            { name: 'amqp', number: 5672, protocol: 'tcp' },
            { name: 'management', number: 15672, protocol: 'http' },
        ],
        portsHint:
            'The broker port is for services; the management port is for people, so keep it off the internet.',
        fields: [
            {
                kind: 'number',
                key: 'storageGiB',
                label: 'Storage for undelivered messages',
                unit: 'GiB',
                default: '5',
                min: 1,
                max: 16_384,
            },
            {
                kind: 'toggle',
                key: 'durable',
                label: 'Survive a restart',
                hint: 'Messages are written to disk before they are acknowledged. Slower, safe.',
                default: 'true',
            },
            {
                kind: 'select',
                key: 'retention',
                label: 'Keep consumed messages',
                options: [
                    { value: '0', label: 'No, delete once handled' },
                    { value: '24h', label: '24 hours' },
                    { value: '7d', label: '7 days' },
                ],
                default: '0',
            },
        ],
        summary:
            'Carries messages between services. It keeps its data on a volume, so it is placed like a database.',
    },
    'object-storage': {
        ...base('object-storage'),
        defaultSource: 'image',
        presetLabel: 'Product',
        presets: OBJECT_STORES,
        defaultPreset: 'minio',
        ports: [
            { name: 's3', number: 9000, protocol: 'http' },
            { name: 'console', number: 9001, protocol: 'http' },
        ],
        portsHint: 'The S3 port is for services. The console is for people.',
        command: {
            label: 'Start command',
            hint: 'The image needs to be told where to keep data.',
            placeholder: 'server /data --console-address :9001',
            required: false,
        },
        fields: [
            {
                kind: 'number',
                key: 'storageGiB',
                label: 'Storage',
                unit: 'GiB',
                default: '50',
                min: 1,
                max: 1_048_576,
            },
            {
                kind: 'text',
                key: 'buckets',
                label: 'Buckets to create',
                hint: 'Comma-separated. They are created when the volume is empty.',
                placeholder: 'uploads, exports',
                mono: true,
                optional: true,
                default: 'uploads',
            },
            {
                kind: 'toggle',
                key: 'versioning',
                label: 'Keep old versions of overwritten files',
                default: 'false',
            },
        ],
        summary:
            'Files and blobs over an S3 API. It keeps its data on a volume.',
    },
    search: {
        ...base('search'),
        defaultSource: 'image',
        presetLabel: 'Engine',
        presets: SEARCHES,
        defaultPreset: 'meilisearch',
        ports: [{ name: 'http', number: 7700, protocol: 'http' }],
        portsHint: 'Reached by the services that index and query it.',
        fields: [
            {
                kind: 'number',
                key: 'storageGiB',
                label: 'Index storage',
                unit: 'GiB',
                default: '10',
                min: 1,
                max: 16_384,
            },
            {
                kind: 'number',
                key: 'heapMiB',
                label: 'Memory for the index',
                unit: 'MiB',
                hint: 'Search keeps its working set in memory; too little makes it slow, not wrong.',
                default: '1024',
                min: 128,
                max: 262_144,
            },
            {
                kind: 'toggle',
                key: 'rebuildable',
                label: 'The index can be rebuilt from my data',
                hint: 'When on, it is not backed up and a loss only costs a re-index.',
                default: 'true',
            },
        ],
        summary:
            'Full-text search over your data. Because it can usually be rebuilt, it is treated as a cache of your database.',
    },
    tool: {
        ...base('tool'),
        defaultSource: 'image',
        presetLabel: 'Tool',
        presets: TOOLS,
        defaultPreset: TOOLS[0]?.value ?? null,
        ports: [{ name: 'ui', number: 8080, protocol: 'http' }],
        portsHint: 'Usually a web console for people of the project.',
        fields: [
            {
                kind: 'select',
                key: 'mode',
                label: 'How it runs',
                options: [
                    {
                        value: 'shared',
                        label: 'One instance for the whole service',
                        description: 'Every component can use it.',
                    },
                    {
                        value: 'sidecar',
                        label: 'A copy beside the component it serves',
                        description: 'Shares its network; one per copy.',
                    },
                ],
                default: 'shared',
            },
            {
                kind: 'text',
                key: 'attachedTo',
                label: 'Serves',
                hint: 'The component it is attached to. Empty means all of them.',
                placeholder: 'db',
                mono: true,
                optional: true,
                default: '',
            },
        ],
        command: {
            label: 'Start command',
            hint: 'Empty uses the command the image defines.',
            placeholder: '',
            required: false,
        },
        summary:
            'A helper other components use: a console, an exporter, a mail catcher. It is part of this service, so it goes with it.',
    },
    proxy: {
        ...base('proxy'),
        defaultSource: 'image',
        presetLabel: 'Proxy',
        presets: PROXIES,
        defaultPreset: 'traefik',
        ports: [
            { name: 'web', number: 80, protocol: 'http' },
            { name: 'websecure', number: 443, protocol: 'https' },
        ],
        portsHint: 'The ports it accepts traffic on. Public by default.',
        command: {
            label: 'Start command',
            hint: 'Empty uses the command the image defines.',
            placeholder: '',
            required: false,
        },
        health: {
            label: 'Health check path',
            hint: 'A path that answers 200 when the proxy is up.',
            default: '/',
        },
        fields: [
            {
                kind: 'toggle',
                key: 'tlsTermination',
                label: 'Terminate TLS here',
                hint: 'Certificates are presented by this proxy instead of the platform edge.',
                default: 'false',
            },
            {
                kind: 'text',
                key: 'upstreams',
                label: 'Sends traffic to',
                hint: 'Components of this service, by name, comma-separated.',
                placeholder: 'web, api',
                mono: true,
                optional: true,
                default: '',
            },
        ],
        summary:
            'Sits in front of other components. Run it as your own entrance when the platform router is not enough.',
    },
    gateway: {
        ...base('gateway'),
        defaultSource: 'image',
        presetLabel: 'Gateway',
        presets: GATEWAYS,
        defaultPreset: 'kong',
        ports: [{ name: 'proxy', number: 8000, protocol: 'http' }],
        portsHint: 'The single entrance for the APIs behind it.',
        command: {
            label: 'Start command',
            hint: 'Empty uses the command the image defines.',
            placeholder: '',
            required: false,
        },
        health: {
            label: 'Health check path',
            hint: 'A path that answers 200 when the gateway is up.',
            default: '/health',
        },
        fields: [
            {
                kind: 'select',
                key: 'auth',
                label: 'Authenticate callers with',
                options: [
                    { value: 'none', label: 'Nothing, the APIs decide' },
                    { value: 'api-key', label: 'API keys' },
                    { value: 'jwt', label: 'Signed tokens (JWT)' },
                ],
                default: 'none',
            },
            {
                kind: 'number',
                key: 'rateLimit',
                label: 'Requests per minute per caller',
                hint: '0 means no limit.',
                default: '0',
                min: 0,
                max: 1_000_000,
            },
            {
                kind: 'text',
                key: 'upstreams',
                label: 'Routes to',
                hint: 'Components of this service, by name, comma-separated.',
                placeholder: 'api, billing',
                mono: true,
                optional: true,
                default: '',
            },
        ],
        summary:
            'One entrance that routes to several APIs and applies policy such as authentication and rate limits.',
    },
}

export function profileFor(primitive: Primitive): Profile {
    return PROFILES[primitive]
}

export function presetOf(
    profile: Profile,
    value: string | null
): Preset | null {
    return profile.presets.find((entry) => entry.value === value) ?? null
}

/** What the field starts with when the component is created. */
export function defaultConfig(profile: Profile): Record<string, string> {
    return Object.fromEntries(
        profile.fields.map((field) => [field.key, field.default])
    )
}

// ── ports a component starts with ────────────────────────────────────────────

export interface PortDraftSeed {
    number: number
    name: string
    protocol: PortProtocol
    exposure: Exposure
    publishedAs: number | null
}

/**
 * How far a port reaches when it is born. On its own, a web app is public and a database reaches
 * the project. Inside a stack the database is only for its siblings (`service`), because the point
 * of grouping them is that the stack decides what it shows outside.
 */
export function initialPorts(
    primitive: Primitive,
    presetValue: string | null,
    composite: boolean
): PortDraftSeed[] {
    const info = primitiveInfo(primitive)
    const profile = profileFor(primitive)
    const seeds = presetOf(profile, presetValue)?.ports ?? profile.ports
    return seeds.map((seed, index) => ({
        number: seed.number,
        name: seed.name,
        protocol: seed.protocol,
        exposure: exposureFor(
            primitive,
            seed,
            index,
            composite,
            info.defaultExposure
        ),
        publishedAs: null,
    }))
}

function exposureFor(
    primitive: Primitive,
    seed: PortSeed,
    index: number,
    composite: boolean,
    fallback: Exposure
): Exposure {
    // The management or admin port of a broker or gateway is for people on the project, never the internet.
    const admin = /management|admin|console|dashboard/.test(seed.name)
    if (admin) return composite ? 'service' : 'project'
    if (!composite)
        return index > 0 &&
            fallback === 'public' &&
            seed.protocol !== 'http' &&
            seed.protocol !== 'https'
            ? 'project'
            : fallback
    switch (primitive) {
        case 'webapp':
        case 'static-site':
        case 'proxy':
        case 'gateway':
            return 'public'
        default:
            return 'service'
    }
}

// ── schedules ────────────────────────────────────────────────────────────────

const WEEKDAYS = [
    'Sunday',
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
]

function two(value: number): string {
    return String(value).padStart(2, '0')
}

/** A cron expression in words, or a reason it is not valid. */
export function describeSchedule(
    expression: string
): { ok: true; text: string } | { ok: false; reason: string } {
    const parts = expression.trim().split(/\s+/)
    if (parts.length !== 5 || parts.some((part) => part === ''))
        return {
            ok: false,
            reason: 'A schedule has five fields: minute, hour, day of month, month and day of week.',
        }
    const [minute = '', hour = '', day = '', month = '', weekday = ''] = parts
    const field = /^(\*|\d+(-\d+)?(\/\d+)?|\*\/\d+|\d+(,\d+)+)$/
    if (![minute, hour, day, month, weekday].every((part) => field.test(part)))
        return {
            ok: false,
            reason: 'Each field is a number, a list like 1,15, a range like 1-5, or * and */n.',
        }
    const bounds: [string, number, number, string][] = [
        [minute, 0, 59, 'minute'],
        [hour, 0, 23, 'hour'],
        [day, 1, 31, 'day of month'],
        [month, 1, 12, 'month'],
        [weekday, 0, 7, 'day of week'],
    ]
    for (const [part, low, high, name] of bounds) {
        for (const number of part.match(/\d+/g) ?? []) {
            if (/^\*\/\d+$/.test(part) && number === part.slice(2)) continue
            const value = Number(number)
            if (value < low || value > high)
                return {
                    ok: false,
                    reason: `The ${name} must be between ${String(low)} and ${String(high)}.`,
                }
        }
    }
    const everyMinutes = /^\*\/(\d+)$/.exec(minute)
    if (
        everyMinutes &&
        hour === '*' &&
        day === '*' &&
        month === '*' &&
        weekday === '*'
    )
        return { ok: true, text: `Every ${everyMinutes[1] ?? ''} minutes` }
    if (
        minute === '*' &&
        hour === '*' &&
        day === '*' &&
        month === '*' &&
        weekday === '*'
    )
        return { ok: true, text: 'Every minute' }
    const fixedMinute = /^\d+$/.test(minute)
    if (
        fixedMinute &&
        hour === '*' &&
        day === '*' &&
        month === '*' &&
        weekday === '*'
    )
        return {
            ok: true,
            text:
                minute === '0'
                    ? 'Every hour, on the hour'
                    : `Every hour at minute ${minute}`,
        }
    if (fixedMinute && /^\d+$/.test(hour)) {
        const at = `${two(Number(hour))}:${two(Number(minute))}`
        if (day === '*' && month === '*' && weekday === '*')
            return { ok: true, text: `Every day at ${at}` }
        if (day === '*' && month === '*' && /^\d$/.test(weekday))
            return {
                ok: true,
                text: `Every ${WEEKDAYS[Number(weekday) % 7] ?? 'day'} at ${at}`,
            }
        if (/^\d+$/.test(day) && month === '*' && weekday === '*')
            return { ok: true, text: `On day ${day} of each month at ${at}` }
    }
    return { ok: true, text: 'A custom schedule' }
}

// ── component links ──────────────────────────────────────────────────────────

export interface LinkSeed {
    from: string
    to: string
    alias: string
    envVar: string | null
    why: string
}

const DATA_ENV: Partial<Record<Primitive, (preset: string | null) => string>> =
    {
        database: (preset) =>
            preset === 'mongo' ? 'MONGODB_URL' : 'DATABASE_URL',
        cache: () => 'REDIS_URL',
        queue: (preset) =>
            preset === 'nats'
                ? 'NATS_URL'
                : preset === 'redpanda'
                  ? 'KAFKA_BROKERS'
                  : 'AMQP_URL',
        'object-storage': () => 'S3_ENDPOINT',
        search: () => 'SEARCH_URL',
    }

/**
 * The wires a stack almost always needs, proposed so nobody types them: every app, worker or job
 * reaches every data component of the stack, and an edge component reaches every app. They are
 * suggestions; the form lets the operator untick or rename each.
 */
export function suggestLinks(
    components: readonly {
        name: string
        primitive: Primitive
        preset: string | null
    }[]
): LinkSeed[] {
    const links: LinkSeed[] = []
    for (const consumer of components) {
        const group = primitiveInfo(consumer.primitive).group
        const consumesData =
            consumer.primitive === 'webapp' ||
            consumer.primitive === 'api' ||
            consumer.primitive === 'function' ||
            group === 'run'
        for (const provider of components) {
            if (provider.name === consumer.name) continue
            const providerGroup = primitiveInfo(provider.primitive).group
            if (consumesData && providerGroup === 'data') {
                const envVar =
                    DATA_ENV[provider.primitive]?.(provider.preset) ?? null
                links.push({
                    from: consumer.name,
                    to: provider.name,
                    alias: provider.name,
                    envVar,
                    why: `${consumer.name} reads and writes ${provider.name}.`,
                })
            } else if (
                primitiveInfo(consumer.primitive).group === 'edge' &&
                (provider.primitive === 'webapp' ||
                    provider.primitive === 'api' ||
                    provider.primitive === 'static-site')
            ) {
                links.push({
                    from: consumer.name,
                    to: provider.name,
                    alias: provider.name,
                    envVar: null,
                    why: `${consumer.name} forwards requests to ${provider.name}.`,
                })
            }
        }
    }
    return links
}

// ── stacks ───────────────────────────────────────────────────────────────────

export interface StackTemplate {
    id: string
    label: string
    hint: string
    parts: { name: string; primitive: Primitive; preset?: string }[]
}

export const STACKS: readonly StackTemplate[] = [
    {
        id: 'app-db',
        label: 'Web app with a database',
        hint: 'The classic: a site and the database only it uses.',
        parts: [
            { name: 'web', primitive: 'webapp' },
            { name: 'db', primitive: 'database', preset: 'postgres' },
        ],
    },
    {
        id: 'app-full',
        label: 'Web app, worker, cache and database',
        hint: 'A site, a background worker, a cache and a database, scaled and updated separately.',
        parts: [
            { name: 'web', primitive: 'webapp' },
            { name: 'worker', primitive: 'worker' },
            { name: 'cache', primitive: 'cache', preset: 'redis' },
            { name: 'db', primitive: 'database', preset: 'postgres' },
        ],
    },
    {
        id: 'api-jobs',
        label: 'API with migrations and a nightly task',
        hint: 'An API, a migration that runs before each release, and a scheduled clean-up.',
        parts: [
            { name: 'api', primitive: 'api' },
            { name: 'migrate', primitive: 'job' },
            { name: 'nightly', primitive: 'cron' },
            { name: 'db', primitive: 'database', preset: 'postgres' },
        ],
    },
    {
        id: 'db-console',
        label: 'Database with its console',
        hint: 'A database and a web console for it, kept together so they are released and removed as one.',
        parts: [
            { name: 'db', primitive: 'database', preset: 'postgres' },
            { name: 'console', primitive: 'tool', preset: 'tool-adminer' },
        ],
    },
]
