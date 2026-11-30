import { createStore } from '@/mocks/store'

/**
 * Preview data for the template catalog. The BFF has a real template module (list, findById,
 * install, compatibility) served by the project tier, but the dashboard's app contract does not
 * expose it yet, so these shapes follow it (`key`, `name`, `kind`, `version`, `isSystem`,
 * `metadata.category/tags`, the compatibility matrix and its validation result) and the screens
 * read them through `./hooks.ts`.
 */

export type TemplateCategory = 'web' | 'api' | 'database' | 'queue' | 'worker' | 'static'

export const CATEGORIES: readonly { value: TemplateCategory; label: string }[] = [
    { value: 'web', label: 'Web' },
    { value: 'api', label: 'API' },
    { value: 'database', label: 'Database' },
    { value: 'queue', label: 'Queue' },
    { value: 'worker', label: 'Worker' },
    { value: 'static', label: 'Static' },
]

export function categoryLabel(category: TemplateCategory): string {
    return CATEGORIES.find((entry) => entry.value === category)?.label ?? category
}

export type TemplateServiceKind = 'application' | 'worker' | 'database'

export interface TemplateService {
    name: string
    kind: TemplateServiceKind
    /** What it runs: an image reference, or a build from a repository. */
    image: string
    port: number | null
    memoryMb: number
    cpu: number
    storageGb: number | null
    /** Gets a public address when installed. */
    exposed: boolean
}

export type VariableKind = 'text' | 'url' | 'email' | 'secret'

export interface TemplateVariable {
    key: string
    label: string
    description: string
    kind: VariableKind
    required: boolean
    /** Left empty, the platform generates a value on install. */
    generated?: boolean
    defaultValue?: string
    placeholder?: string
}

export interface TemplateEntry {
    id: string
    key: string
    name: string
    description: string
    /** Two or three sentences for the detail page. */
    about: string
    kind: 'app' | 'database' | 'dependency'
    category: TemplateCategory
    version: string
    /** `isSystem` in the contract: shipped with the platform. */
    official: boolean
    tags: string[]
    services: TemplateService[]
    variables: TemplateVariable[]
    /** Plain-language requirements shown next to "what it creates". */
    needs: string[]
    /** `image` for a prebuilt image, else a build strategy. */
    build: 'image' | 'dockerfile' | 'nixpacks'
    deploy: 'rolling' | 'recreate'
}

function app(
    name: string,
    image: string,
    port: number,
    memoryMb = 512,
    cpu = 0.5
): TemplateService {
    return { name, kind: 'application', image, port, memoryMb, cpu, storageGb: null, exposed: true }
}

function worker(name: string, image: string, memoryMb = 256, cpu = 0.25): TemplateService {
    return { name, kind: 'worker', image, port: null, memoryMb, cpu, storageGb: null, exposed: false }
}

function db(name: string, image: string, port: number, storageGb: number, memoryMb = 512): TemplateService {
    return { name, kind: 'database', image, port, memoryMb, cpu: 0.5, storageGb, exposed: false }
}

const secret = (key: string, label: string, description: string): TemplateVariable => ({
    key,
    label,
    description,
    kind: 'secret',
    required: true,
    generated: true,
})

export const TEMPLATES: readonly TemplateEntry[] = [
    {
        id: 'tpl-nextjs',
        key: 'nextjs-app',
        name: 'Next.js app',
        description: 'A Next.js app built from your repository and served behind HTTPS.',
        about: 'Builds your repository with Nixpacks and runs the standalone server. Rolls out with zero downtime and keeps the previous release for rollback.',
        kind: 'app',
        category: 'web',
        version: '2.4.0',
        official: true,
        tags: ['node', 'ssr'],
        services: [app('web', 'Built from your repository', 3000, 768, 1)],
        variables: [
            {
                key: 'REPOSITORY_URL',
                label: 'Repository URL',
                description: 'Where the code lives. The first release builds from its default branch.',
                kind: 'url',
                required: true,
                placeholder: 'https://github.com/acme/site',
            },
            secret('AUTH_SECRET', 'Session secret', 'Signs session cookies.'),
        ],
        needs: ['A Git repository with a package.json', 'A build of about 2 minutes on a node'],
        build: 'nixpacks',
        deploy: 'rolling',
    },
    {
        id: 'tpl-node-api',
        key: 'node-api',
        name: 'Node API',
        description: 'A Node HTTP service with a health check and an API key.',
        about: 'Runs a Node service from your repository, checks /health before sending traffic, and rolls back on its own if the new release fails the check.',
        kind: 'app',
        category: 'api',
        version: '1.8.2',
        official: true,
        tags: ['node', 'http'],
        services: [app('api', 'Built from your repository', 8080)],
        variables: [
            {
                key: 'REPOSITORY_URL',
                label: 'Repository URL',
                description: 'Where the code lives.',
                kind: 'url',
                required: true,
                placeholder: 'https://github.com/acme/api',
            },
            secret('API_KEY', 'API key', 'Clients send it in the Authorization header.'),
            {
                key: 'DATABASE_URL',
                label: 'Database URL',
                description: 'Optional. Paste the connection string of a database in this project.',
                kind: 'text',
                required: false,
            },
        ],
        needs: ['A Git repository that listens on port 8080', 'A /health route that answers 200'],
        build: 'nixpacks',
        deploy: 'rolling',
    },
    {
        id: 'tpl-postgres',
        key: 'postgres',
        name: 'Postgres',
        description: 'A managed Postgres with a disk, a password and daily backups.',
        about: 'Creates one Postgres 16 database on a node, with a generated password and a backup every day at 02:00 UTC kept for 7 days.',
        kind: 'database',
        category: 'database',
        version: '16.4',
        official: true,
        tags: ['sql', 'stateful'],
        services: [db('postgres', 'postgres:16', 5432, 10)],
        variables: [
            {
                key: 'POSTGRES_DB',
                label: 'Database name',
                description: 'The first database created inside the server.',
                kind: 'text',
                required: true,
                defaultValue: 'app',
            },
            secret('POSTGRES_PASSWORD', 'Password', 'For the app user.'),
        ],
        needs: ['10 GiB of disk on the node', 'A node with 512 MiB of memory free'],
        build: 'image',
        deploy: 'recreate',
    },
    {
        id: 'tpl-redis',
        key: 'redis',
        name: 'Redis',
        description: 'An in-memory cache with a password and persistence on disk.',
        about: 'Creates Redis 7 with append-only persistence and a generated password. Good for caches, sessions and rate limits.',
        kind: 'database',
        category: 'database',
        version: '7.4.1',
        official: true,
        tags: ['cache', 'stateful'],
        services: [db('redis', 'redis:7.4', 6379, 2, 256)],
        variables: [secret('REDIS_PASSWORD', 'Password', 'Clients send it with AUTH.')],
        needs: ['2 GiB of disk on the node', 'A node with 256 MiB of memory free'],
        build: 'image',
        deploy: 'recreate',
    },
    {
        id: 'tpl-worker-queue',
        key: 'worker-queue',
        name: 'Worker and queue',
        description: 'A background worker that takes jobs from a Redis queue.',
        about: 'Runs your worker from a repository next to a Redis queue, and wires the queue address into the worker as REDIS_URL.',
        kind: 'app',
        category: 'queue',
        version: '1.3.0',
        official: true,
        tags: ['jobs', 'redis'],
        services: [worker('worker', 'Built from your repository'), db('queue', 'redis:7.4', 6379, 1, 256)],
        variables: [
            {
                key: 'REPOSITORY_URL',
                label: 'Repository URL',
                description: 'Where the worker code lives.',
                kind: 'url',
                required: true,
                placeholder: 'https://github.com/acme/jobs',
            },
            {
                key: 'CONCURRENCY',
                label: 'Jobs at once',
                description: 'How many jobs one worker runs in parallel.',
                kind: 'text',
                required: false,
                defaultValue: '4',
            },
        ],
        needs: ['A Git repository with a worker entry point', 'No public address: the worker takes no requests'],
        build: 'nixpacks',
        deploy: 'rolling',
    },
    {
        id: 'tpl-static',
        key: 'static-site',
        name: 'Static site',
        description: 'HTML, CSS and JavaScript served from a small web server.',
        about: 'Builds your site, copies the output into a lightweight server, and serves it with caching headers and HTTPS.',
        kind: 'app',
        category: 'static',
        version: '1.1.0',
        official: true,
        tags: ['html', 'cdn-friendly'],
        services: [app('site', 'nginx:1.27-alpine', 80, 128, 0.25)],
        variables: [
            {
                key: 'REPOSITORY_URL',
                label: 'Repository URL',
                description: 'Where the site source lives.',
                kind: 'url',
                required: true,
                placeholder: 'https://github.com/acme/docs',
            },
            {
                key: 'OUTPUT_DIR',
                label: 'Output folder',
                description: 'The folder the build writes to.',
                kind: 'text',
                required: false,
                defaultValue: 'dist',
            },
        ],
        needs: ['A Git repository with a build script'],
        build: 'dockerfile',
        deploy: 'rolling',
    },
    {
        id: 'tpl-wordpress',
        key: 'wordpress',
        name: 'WordPress',
        description: 'WordPress with its own MySQL database and uploads on disk.',
        about: 'Installs WordPress next to a MySQL 8 database, keeps uploads on a persistent disk, and backs the database up every night.',
        kind: 'app',
        category: 'web',
        version: '6.6.2',
        official: false,
        tags: ['cms', 'php', 'stateful'],
        services: [
            { ...app('wordpress', 'wordpress:6.6-apache', 80, 512, 0.5), storageGb: 5 },
            db('wordpress-db', 'mysql:8.0', 3306, 10, 512),
        ],
        variables: [
            {
                key: 'WP_ADMIN_EMAIL',
                label: 'Admin email',
                description: 'Where WordPress sends account and recovery mail.',
                kind: 'email',
                required: true,
                placeholder: 'you@example.com',
            },
            {
                key: 'WP_SITE_TITLE',
                label: 'Site title',
                description: 'Shown in the browser tab.',
                kind: 'text',
                required: false,
                defaultValue: 'My site',
            },
            secret('WORDPRESS_DB_PASSWORD', 'Database password', 'Shared by WordPress and MySQL.'),
        ],
        needs: ['15 GiB of disk on the node', 'A public address for the site'],
        build: 'image',
        deploy: 'recreate',
    },
    {
        id: 'tpl-ghost',
        key: 'ghost',
        name: 'Ghost',
        description: 'A publishing platform for newsletters and blogs, with MySQL.',
        about: 'Installs Ghost 5 with a MySQL 8 database and content on disk. The site address must be its final public URL, because Ghost writes it into links.',
        kind: 'app',
        category: 'web',
        version: '5.96.0',
        official: false,
        tags: ['cms', 'newsletter', 'stateful'],
        services: [
            { ...app('ghost', 'ghost:5-alpine', 2368, 512, 0.5), storageGb: 5 },
            db('ghost-db', 'mysql:8.0', 3306, 5, 512),
        ],
        variables: [
            {
                key: 'url',
                label: 'Public site address',
                description: 'The address readers use, with https://.',
                kind: 'url',
                required: true,
                placeholder: 'https://blog.example.com',
            },
            secret('database__connection__password', 'Database password', 'Shared by Ghost and MySQL.'),
        ],
        needs: ['10 GiB of disk on the node', 'A domain you control, pointed at the project'],
        build: 'image',
        deploy: 'recreate',
    },
    {
        id: 'tpl-n8n',
        key: 'n8n',
        name: 'n8n',
        description: 'Workflow automation with Postgres storage and webhooks.',
        about: 'Installs n8n with a Postgres database for workflows and run history. Webhooks need the public address, so set it before you build flows.',
        kind: 'app',
        category: 'worker',
        version: '1.62.1',
        official: false,
        tags: ['automation', 'webhooks', 'stateful'],
        services: [app('n8n', 'n8nio/n8n:1.62.1', 5678, 768, 0.5), db('n8n-db', 'postgres:16', 5432, 5, 512)],
        variables: [
            {
                key: 'WEBHOOK_URL',
                label: 'Public address',
                description: 'Where outside services reach your webhooks.',
                kind: 'url',
                required: true,
                placeholder: 'https://n8n.example.com',
            },
            secret('N8N_ENCRYPTION_KEY', 'Encryption key', 'Encrypts stored credentials. Losing it makes them unreadable.'),
        ],
        needs: ['5 GiB of disk on the node', 'A public address for webhooks'],
        build: 'image',
        deploy: 'recreate',
    },
    {
        id: 'tpl-grafana',
        key: 'grafana',
        name: 'Grafana',
        description: 'Dashboards and alerts, with data kept on a small disk.',
        about: 'Installs Grafana OSS with a persistent disk for dashboards and users. Connect your data sources after the first sign-in.',
        kind: 'app',
        category: 'web',
        version: '11.2.0',
        official: false,
        tags: ['monitoring', 'dashboards'],
        services: [{ ...app('grafana', 'grafana/grafana-oss:11.2.0', 3000, 384, 0.5), storageGb: 2 }],
        variables: [
            {
                key: 'GF_SERVER_ROOT_URL',
                label: 'Public address',
                description: 'Used in links in alert emails.',
                kind: 'url',
                required: true,
                placeholder: 'https://grafana.example.com',
            },
            secret('GF_SECURITY_ADMIN_PASSWORD', 'Admin password', 'For the admin user.'),
        ],
        needs: ['2 GiB of disk on the node'],
        build: 'image',
        deploy: 'recreate',
    },
    {
        id: 'tpl-plausible',
        key: 'plausible',
        name: 'Plausible',
        description: 'Privacy-friendly web analytics with Postgres and ClickHouse.',
        about: 'Installs Plausible with Postgres for accounts and ClickHouse for events. It is the heaviest template here: plan for about 3 GiB of memory.',
        kind: 'app',
        category: 'web',
        version: '2.1.4',
        official: false,
        tags: ['analytics', 'clickhouse', 'stateful'],
        services: [
            app('plausible', 'ghcr.io/plausible/community-edition:v2.1.4', 8000, 512, 0.5),
            db('plausible-db', 'postgres:16', 5432, 5, 512),
            db('plausible-events', 'clickhouse/clickhouse-server:24.3', 8123, 20, 2048),
        ],
        variables: [
            {
                key: 'BASE_URL',
                label: 'Public address',
                description: 'Where the dashboard and the tracking script are served.',
                kind: 'url',
                required: true,
                placeholder: 'https://stats.example.com',
            },
            secret('SECRET_KEY_BASE', 'Secret key', 'Signs sessions. At least 64 characters, generated for you.'),
        ],
        needs: ['25 GiB of disk on the node', 'A node with 3 GiB of memory free', 'A public address'],
        build: 'image',
        deploy: 'recreate',
    },
    {
        id: 'tpl-umami',
        key: 'umami',
        name: 'Umami',
        description: 'Simple, fast web analytics with a Postgres database.',
        about: 'Installs Umami with a Postgres database. Lighter than Plausible and enough for most sites.',
        kind: 'app',
        category: 'web',
        version: '2.13.2',
        official: false,
        tags: ['analytics', 'stateful'],
        services: [
            app('umami', 'ghcr.io/umami-software/umami:postgresql-v2.13.2', 3000, 384, 0.5),
            db('umami-db', 'postgres:16', 5432, 5, 512),
        ],
        variables: [
            {
                key: 'APP_SECRET',
                label: 'App secret',
                description: 'Signs sessions.',
                kind: 'secret',
                required: true,
                generated: true,
            },
            {
                key: 'TRACKER_SCRIPT_NAME',
                label: 'Tracker script name',
                description: 'Rename it so ad blockers do not match it.',
                kind: 'text',
                required: false,
                defaultValue: 'script.js',
            },
        ],
        needs: ['5 GiB of disk on the node', 'A public address'],
        build: 'image',
        deploy: 'recreate',
    },
    {
        id: 'tpl-minio',
        key: 'minio',
        name: 'MinIO',
        description: 'S3-compatible object storage on a persistent disk.',
        about: 'Installs MinIO with an S3 endpoint and a web console. Create buckets from the console, then point services at the endpoint with the access keys below.',
        kind: 'app',
        category: 'database',
        version: '2024.9.13',
        official: false,
        tags: ['s3', 'storage', 'stateful'],
        services: [{ ...app('minio', 'minio/minio:RELEASE.2024-09-13T20-26-02Z', 9000, 512, 0.5), storageGb: 50 }],
        variables: [
            {
                key: 'MINIO_ROOT_USER',
                label: 'Root user',
                description: 'The access key for the administrator.',
                kind: 'text',
                required: true,
                defaultValue: 'admin',
            },
            secret('MINIO_ROOT_PASSWORD', 'Root password', 'The secret key for the administrator.'),
        ],
        needs: ['50 GiB of disk on the node'],
        build: 'image',
        deploy: 'recreate',
    },
]

export function findTemplate(id: string): TemplateEntry | undefined {
    return TEMPLATES.find((template) => template.id === id)
}

export function isStateful(template: TemplateEntry): boolean {
    return template.services.some((service) => service.kind === 'database' || service.storageGb !== null)
}

export function estimate(template: TemplateEntry): { memoryMb: number; cpu: number; storageGb: number } {
    return template.services.reduce(
        (sum, service) => ({
            memoryMb: sum.memoryMb + service.memoryMb,
            cpu: sum.cpu + service.cpu,
            storageGb: sum.storageGb + (service.storageGb ?? 0),
        }),
        { memoryMb: 0, cpu: 0, storageGb: 0 }
    )
}

// ── compatibility ────────────────────────────────────────────────────────────

export type InstallEnvironment = 'development' | 'preview' | 'staging' | 'production'

export const ENVIRONMENTS: readonly { value: InstallEnvironment; label: string }[] = [
    { value: 'production', label: 'Production' },
    { value: 'staging', label: 'Staging' },
    { value: 'preview', label: 'Preview' },
    { value: 'development', label: 'Development' },
]

/** Same shape as `TemplateCompatibilityMatrixItem` in the contract. */
export interface MatrixItem {
    provider: string
    buildStrategy: string
    deployStrategy: string
    environments: InstallEnvironment[]
    supported: boolean
    reasons: string[]
}

const ALL: InstallEnvironment[] = ['development', 'preview', 'staging', 'production']

export const COMPATIBILITY_MATRIX: readonly MatrixItem[] = [
    { provider: 'docker', buildStrategy: 'image', deployStrategy: 'rolling', environments: ALL, supported: true, reasons: [] },
    { provider: 'docker', buildStrategy: 'image', deployStrategy: 'recreate', environments: ALL, supported: true, reasons: [] },
    { provider: 'docker', buildStrategy: 'dockerfile', deployStrategy: 'rolling', environments: ALL, supported: true, reasons: [] },
    { provider: 'docker', buildStrategy: 'nixpacks', deployStrategy: 'rolling', environments: ALL, supported: true, reasons: [] },
    {
        provider: 'docker',
        buildStrategy: 'nixpacks',
        deployStrategy: 'recreate',
        environments: ['development', 'staging', 'production'],
        supported: true,
        reasons: ['Recreate stops the old release first, so there is a short gap in service.'],
    },
]

export type CheckStatus = 'pass' | 'warn' | 'fail'

export interface CompatibilityCheck {
    id: string
    label: string
    status: CheckStatus
    detail: string
}

export interface CompatibilityResult {
    compatible: boolean
    checks: CompatibilityCheck[]
    evaluated: { provider: string; buildStrategy: string; deployStrategy: string; environment: InstallEnvironment }
}

const LARGEST_NODE_FREE_MB = 11.8 * 1024
const SMALLER_NODES_FREE_MB = 6.2 * 1024

/** Same idea as `templates.validateCompatibility`: what we can say about this template here. */
export function checkCompatibility(
    template: TemplateEntry,
    environment: InstallEnvironment
): CompatibilityResult {
    const need = estimate(template)
    const item = COMPATIBILITY_MATRIX.find(
        (entry) => entry.buildStrategy === template.build && entry.deployStrategy === template.deploy
    )
    const checks: CompatibilityCheck[] = []

    checks.push({
        id: 'runtime',
        label: 'Container runtime',
        status: 'pass',
        detail: 'Docker is available on every node in the fleet.',
    })

    checks.push(
        item?.supported
            ? {
                  id: 'build',
                  label: 'Build strategy',
                  status: 'pass',
                  detail:
                      template.build === 'image'
                          ? 'Runs a prebuilt image: no build step.'
                          : `Builds from your repository with ${template.build === 'nixpacks' ? 'Nixpacks' : 'its Dockerfile'}.`,
              }
            : {
                  id: 'build',
                  label: 'Build strategy',
                  status: 'fail',
                  detail: 'No supported pairing of build and deploy strategy for this template.',
              }
    )

    if (item && !item.environments.includes(environment)) {
        checks.push({
            id: 'deploy',
            label: 'Deploy strategy',
            status: 'fail',
            detail: `${template.deploy === 'rolling' ? 'Rolling' : 'Recreate'} deploys are not available in ${environment}.`,
        })
    } else {
        checks.push({
            id: 'deploy',
            label: 'Deploy strategy',
            status: template.deploy === 'recreate' && environment === 'production' ? 'warn' : 'pass',
            detail:
                template.deploy === 'rolling'
                    ? 'Rolls out with zero downtime and rolls back if the health check fails.'
                    : (item?.reasons[0] ?? 'Stops the old release before starting the new one.'),
        })
    }

    checks.push(
        isStateful(template) && environment === 'preview'
            ? {
                  id: 'data',
                  label: 'Data in this environment',
                  status: 'warn',
                  detail: 'Preview environments are removed with their pull request, and the data goes with them.',
              }
            : {
                  id: 'data',
                  label: 'Data in this environment',
                  status: 'pass',
                  detail: isStateful(template)
                      ? `Disks persist in ${environment}.`
                      : 'Nothing to persist: the template keeps no data.',
              }
    )

    checks.push(
        need.memoryMb > LARGEST_NODE_FREE_MB
            ? {
                  id: 'memory',
                  label: 'Node memory',
                  status: 'fail',
                  detail: `Needs ${formatGib(need.memoryMb)} of memory, more than any node has free.`,
              }
            : need.memoryMb > SMALLER_NODES_FREE_MB
              ? {
                    id: 'memory',
                    label: 'Node memory',
                    status: 'warn',
                    detail: `Needs ${formatGib(need.memoryMb)} of memory. Only ams-03 has that much free.`,
                }
              : {
                    id: 'memory',
                    label: 'Node memory',
                    status: 'pass',
                    detail: `Needs ${formatGib(need.memoryMb)} of memory. Every node has room.`,
                }
    )

    const ports = template.services.filter((service) => service.port !== null)
    checks.push({
        id: 'ports',
        label: 'Ports',
        status: 'pass',
        detail:
            ports.length === 0
                ? 'Takes no port.'
                : `${ports.map((service) => `${service.name} on ${String(service.port)}`).join(', ')}. Ports stay on the private network.`,
    })

    return {
        compatible: checks.every((check) => check.status !== 'fail'),
        checks,
        evaluated: {
            provider: 'docker',
            buildStrategy: template.build,
            deployStrategy: template.deploy,
            environment,
        },
    }
}

export function formatGib(memoryMb: number): string {
    const gib = memoryMb / 1024
    return gib >= 1 ? `${String(Math.round(gib * 10) / 10)} GiB` : `${String(memoryMb)} MiB`
}

// ── variables ────────────────────────────────────────────────────────────────

export function validateVariable(variable: TemplateVariable, raw: string): string | undefined {
    const value = raw.trim()
    if (value === '') {
        if (variable.required && variable.generated !== true) return `Enter ${variable.label.toLowerCase()}`
        return undefined
    }
    switch (variable.kind) {
        case 'url':
            return /^https?:\/\/[^\s/]+\.[^\s/]+/.test(value)
                ? undefined
                : 'Enter an address starting with https://, like https://example.com'
        case 'email':
            return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? undefined : 'Enter an email like you@example.com'
        case 'secret':
            return value.length >= 12 ? undefined : 'Use at least 12 characters, or leave it empty to generate one'
        default:
            return /\s/.test(value) && variable.key.toUpperCase() === variable.key
                ? 'Use no spaces in this value'
                : undefined
    }
}

// ── install plan and run ─────────────────────────────────────────────────────

export interface PlanItem {
    kind: 'service' | 'database' | 'domain' | 'variable'
    name: string
    detail: string
}

export function planInstall(
    template: TemplateEntry,
    options: {
        instance: string
        baseDomain: string
        environment: InstallEnvironment
        values: Record<string, string>
    }
): PlanItem[] {
    const items: PlanItem[] = []
    for (const service of template.services) {
        const name = service.name.startsWith(template.key)
            ? service.name.replace(template.key, options.instance)
            : `${options.instance}-${service.name}`
        items.push({
            kind: service.kind === 'database' ? 'database' : 'service',
            name,
            detail: [
                service.kind === 'worker' ? 'Worker' : service.kind === 'database' ? 'Database' : 'Application',
                service.image,
                `${formatGib(service.memoryMb)} memory`,
                service.storageGb === null ? null : `${String(service.storageGb)} GiB disk`,
            ]
                .filter((part) => part !== null)
                .join(', '),
        })
        if (service.exposed) {
            items.push({
                kind: 'domain',
                name: `${name}.${options.baseDomain}`,
                detail: `Public address with HTTPS, to port ${String(service.port ?? 80)}`,
            })
        }
    }
    for (const variable of template.variables) {
        const value = (options.values[variable.key] ?? '').trim()
        items.push({
            kind: 'variable',
            name: variable.key,
            detail:
                value !== ''
                    ? variable.kind === 'secret'
                        ? `Your value, stored as a secret in ${options.environment}`
                        : `Set to ${value}`
                    : variable.generated === true
                      ? `Generated, stored as a secret in ${options.environment}`
                      : variable.defaultValue
                        ? `Default: ${variable.defaultValue}`
                        : 'Left empty',
        })
    }
    return items
}

export type StepStatus = 'pending' | 'active' | 'done'

export interface InstallStep {
    id: 'validate' | 'services' | 'variables' | 'start'
    label: string
    doing: string
    status: StepStatus
    ms: number
}

export interface InstallRun {
    id: string
    templateId: string
    templateName: string
    projectId: string
    projectName: string
    environment: InstallEnvironment
    /** Variable values the person supplied at install time. */
    values: Record<string, string>
    steps: InstallStep[]
    status: 'running' | 'done'
    created: PlanItem[]
}

const INSTALL_KEY = 'deployer.templates.install'

function readInstallRun(): InstallRun | null {
    if (typeof window === 'undefined') return null
    try {
        const raw = window.localStorage.getItem(INSTALL_KEY)
        if (raw === null) return null
        const parsed: unknown = JSON.parse(raw)
        if (typeof parsed !== 'object' || parsed === null) return null
        const run = parsed as Partial<InstallRun>
        if (typeof run.id !== 'string' || typeof run.templateId !== 'string' || !Array.isArray(run.steps)) return null
        return {
            ...(run as InstallRun),
            values: typeof run.values === 'object' && run.values !== null ? run.values : {},
        }
    } catch {
        return null
    }
}

/** The last install in this browser: a reload keeps what was created here. */
export const installStore = createStore<InstallRun | null>(readInstallRun)

if (typeof window !== 'undefined') {
    installStore.subscribe(() => {
        try {
            const run = installStore.get()
            if (run === null) window.localStorage.removeItem(INSTALL_KEY)
            else window.localStorage.setItem(INSTALL_KEY, JSON.stringify(run))
        } catch {
            // A full or disabled storage keeps the run in memory only.
        }
    })
}

const STEPS: Omit<InstallStep, 'status'>[] = [
    { id: 'validate', label: 'Validated', doing: 'Validating', ms: 700 },
    { id: 'services', label: 'Services created', doing: 'Creating services', ms: 1300 },
    { id: 'variables', label: 'Variables wired', doing: 'Wiring variables', ms: 900 },
    { id: 'start', label: 'Started', doing: 'Starting', ms: 1600 },
]

/** The same template, project and environment always names the same preview install. */
function installIdOf(input: { template: TemplateEntry; projectId: string; environment: InstallEnvironment }): string {
    return ['install', input.template.key, input.projectId, input.environment].join('-').replace(/[^a-z0-9-]+/gi, '-')
}

export function startInstall(input: {
    template: TemplateEntry
    projectId: string
    projectName: string
    environment: InstallEnvironment
    plan: PlanItem[]
    values?: Record<string, string>
}): string {
    const id = installIdOf(input)
    installStore.set({
        id,
        templateId: input.template.id,
        templateName: input.template.name,
        projectId: input.projectId,
        projectName: input.projectName,
        environment: input.environment,
        values: input.values ?? {},
        steps: STEPS.map((step, index) => ({
            ...step,
            status: index === 0 ? ('active' as const) : ('pending' as const),
        })),
        status: 'running',
        created: input.plan,
    })

    const advance = (index: number) => {
        setTimeout(() => {
            const run = installStore.get()
            if (run?.id !== id) return
            const next = index + 1
            installStore.set({
                ...run,
                status: next >= STEPS.length ? 'done' : 'running',
                steps: run.steps.map((step, position) =>
                    position <= index
                        ? { ...step, status: 'done' as const }
                        : position === next
                          ? { ...step, status: 'active' as const }
                          : step
                ),
            })
            if (next < STEPS.length) advance(next)
        }, STEPS[index]?.ms ?? 800)
    }
    advance(0)
    return id
}

export function dismissInstall(): void {
    installStore.set(null)
}
