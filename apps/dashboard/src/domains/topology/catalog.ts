import type { PortProtocol, ToolDecl } from './types'

/**
 * What the platform knows without being told: the ports well-known images listen on, the ports
 * frameworks default to, and the tools it can attach to a service.
 *
 * It is data, not logic, so adding "Valkey" or "Astro" is one line.
 */

export interface KnownPort {
    name: string
    number: number
    protocol: PortProtocol
}

/** First matching entry wins; `pattern` is a glob on the image repository (tag removed). */
export const IMAGE_PORTS: readonly {
    pattern: string
    kind: 'database' | 'tool' | 'proxy' | 'app'
    ports: KnownPort[]
}[] = [
    {
        pattern: '*postgres*',
        kind: 'database',
        ports: [{ name: 'postgres', number: 5432, protocol: 'tcp' }],
    },
    {
        pattern: '*mariadb*',
        kind: 'database',
        ports: [{ name: 'mysql', number: 3306, protocol: 'tcp' }],
    },
    {
        pattern: '*mysql*',
        kind: 'database',
        ports: [{ name: 'mysql', number: 3306, protocol: 'tcp' }],
    },
    {
        pattern: '*redis*',
        kind: 'database',
        ports: [{ name: 'redis', number: 6379, protocol: 'tcp' }],
    },
    {
        pattern: '*valkey*',
        kind: 'database',
        ports: [{ name: 'redis', number: 6379, protocol: 'tcp' }],
    },
    {
        pattern: '*mongo*',
        kind: 'database',
        ports: [{ name: 'mongo', number: 27017, protocol: 'tcp' }],
    },
    {
        pattern: '*memcached*',
        kind: 'database',
        ports: [{ name: 'memcached', number: 11211, protocol: 'tcp' }],
    },
    {
        pattern: '*clickhouse*',
        kind: 'database',
        ports: [
            { name: 'http', number: 8123, protocol: 'http' },
            { name: 'native', number: 9000, protocol: 'tcp' },
        ],
    },
    {
        pattern: '*elasticsearch*',
        kind: 'database',
        ports: [{ name: 'http', number: 9200, protocol: 'http' }],
    },
    {
        pattern: '*rabbitmq*',
        kind: 'database',
        ports: [
            { name: 'amqp', number: 5672, protocol: 'tcp' },
            { name: 'management', number: 15672, protocol: 'http' },
        ],
    },
    {
        pattern: '*kafka*',
        kind: 'database',
        ports: [{ name: 'kafka', number: 9092, protocol: 'tcp' }],
    },
    {
        pattern: '*nats*',
        kind: 'database',
        ports: [{ name: 'nats', number: 4222, protocol: 'tcp' }],
    },
    {
        pattern: '*minio*',
        kind: 'tool',
        ports: [
            { name: 's3', number: 9000, protocol: 'http' },
            { name: 'console', number: 9001, protocol: 'http' },
        ],
    },
    {
        pattern: '*mailpit*',
        kind: 'tool',
        ports: [
            { name: 'smtp', number: 1025, protocol: 'tcp' },
            { name: 'ui', number: 8025, protocol: 'http' },
        ],
    },
    {
        pattern: '*mailhog*',
        kind: 'tool',
        ports: [
            { name: 'smtp', number: 1025, protocol: 'tcp' },
            { name: 'ui', number: 8025, protocol: 'http' },
        ],
    },
    {
        pattern: '*grafana*',
        kind: 'tool',
        ports: [{ name: 'http', number: 3000, protocol: 'http' }],
    },
    {
        pattern: '*prometheus*',
        kind: 'tool',
        ports: [{ name: 'http', number: 9090, protocol: 'http' }],
    },
    {
        pattern: '*adminer*',
        kind: 'tool',
        ports: [{ name: 'http', number: 8080, protocol: 'http' }],
    },
    {
        pattern: '*pgadmin*',
        kind: 'tool',
        ports: [{ name: 'http', number: 80, protocol: 'http' }],
    },
    {
        pattern: '*vault*',
        kind: 'tool',
        ports: [{ name: 'api', number: 8200, protocol: 'http' }],
    },
    {
        pattern: '*traefik*',
        kind: 'proxy',
        ports: [
            { name: 'web', number: 80, protocol: 'http' },
            { name: 'dashboard', number: 8080, protocol: 'http' },
        ],
    },
    {
        pattern: '*caddy*',
        kind: 'proxy',
        ports: [
            { name: 'web', number: 80, protocol: 'http' },
            { name: 'websecure', number: 443, protocol: 'https' },
        ],
    },
    {
        pattern: '*haproxy*',
        kind: 'proxy',
        ports: [{ name: 'web', number: 80, protocol: 'http' }],
    },
    {
        pattern: '*nginx*',
        kind: 'proxy',
        ports: [{ name: 'web', number: 80, protocol: 'http' }],
    },
    {
        pattern: '*httpd*',
        kind: 'app',
        ports: [{ name: 'web', number: 80, protocol: 'http' }],
    },
]

/** Package names that identify a Node framework, and the port it defaults to. */
export const NODE_FRAMEWORKS: readonly {
    dependency: string
    framework: string
    port: number
}[] = [
    { dependency: 'next', framework: 'Next.js', port: 3000 },
    { dependency: 'nuxt', framework: 'Nuxt', port: 3000 },
    { dependency: '@remix-run/node', framework: 'Remix', port: 3000 },
    { dependency: '@nestjs/core', framework: 'NestJS', port: 3000 },
    { dependency: 'express', framework: 'Express', port: 3000 },
    { dependency: 'fastify', framework: 'Fastify', port: 3000 },
    { dependency: 'koa', framework: 'Koa', port: 3000 },
    { dependency: 'hono', framework: 'Hono', port: 3000 },
    { dependency: 'astro', framework: 'Astro', port: 4321 },
    { dependency: '@sveltejs/kit', framework: 'SvelteKit', port: 5173 },
    { dependency: 'vite', framework: 'Vite', port: 5173 },
    { dependency: '@angular/core', framework: 'Angular', port: 4200 },
]

/** Words in a Dockerfile (base image, command) that identify a runtime. */
export const RUNTIME_HINTS: readonly {
    match: RegExp
    framework: string
    port: number
}[] = [
    { match: /\buvicorn\b|\bfastapi\b/i, framework: 'FastAPI', port: 8000 },
    { match: /\bgunicorn\b|\bdjango\b/i, framework: 'Django', port: 8000 },
    { match: /\bflask\b/i, framework: 'Flask', port: 5000 },
    { match: /\bartisan\b|\blaravel\b/i, framework: 'Laravel', port: 8000 },
    { match: /\brails\b|\bpuma\b/i, framework: 'Rails', port: 3000 },
    { match: /\bspring\b|\.jar\b/i, framework: 'Java (Spring)', port: 8080 },
    { match: /\bgolang\b|\bgo run\b/i, framework: 'Go', port: 8080 },
    { match: /\bapache2?\b/i, framework: 'PHP (Apache)', port: 80 },
    { match: /\bdotnet\b|\baspnet\b/i, framework: '.NET', port: 8080 },
]

/** Tools the platform can attach. Everything here is attachable from the tools catalog. */
export const TOOL_CATALOG: readonly ToolDecl[] = [
    {
        id: 'tool-adminer',
        name: 'Adminer',
        description: 'A web console for any SQL database you attach it to.',
        category: 'database-console',
        image: 'adminer:latest',
        mode: 'shared',
        scope: 'project',
        runsOn: {
            kinds: ['database'],
            imagePatterns: ['*postgres*', '*mysql*', '*mariadb*'],
        },
        detect: ['image', 'listening'],
        ports: [
            { name: 'ui', number: 8080, protocol: 'http', exposure: 'project' },
        ],
        env: { ADMINER_DEFAULT_SERVER: '${target.host}' },
    },
    {
        id: 'tool-redis-commander',
        name: 'Redis Commander',
        description: 'Browse and edit keys of a Redis or Valkey instance.',
        category: 'database-console',
        image: 'rediscommander/redis-commander:latest',
        mode: 'shared',
        scope: 'project',
        runsOn: {
            kinds: ['database'],
            imagePatterns: ['*redis*', '*valkey*'],
            portNumbers: [6379],
        },
        detect: ['image', 'listening'],
        ports: [
            { name: 'ui', number: 8081, protocol: 'http', exposure: 'project' },
        ],
        env: { REDIS_HOSTS: 'local:${target.host}:${target.port}' },
    },
    {
        id: 'tool-postgres-exporter',
        name: 'Postgres exporter',
        description:
            'Exposes Postgres metrics for Prometheus, next to the database.',
        category: 'observability',
        image: 'prometheuscommunity/postgres-exporter:latest',
        mode: 'sidecar',
        scope: 'project',
        runsOn: { imagePatterns: ['*postgres*'], portNumbers: [5432] },
        detect: ['image', 'listening'],
        ports: [
            {
                name: 'metrics',
                number: 9187,
                protocol: 'http',
                exposure: 'project',
            },
        ],
        env: {
            DATA_SOURCE_NAME:
                'postgresql://${target.host}:${target.port}/postgres?sslmode=disable',
        },
    },
    {
        id: 'tool-http-probe',
        name: 'HTTP probe',
        description:
            'Checks any HTTP service from outside and reports availability.',
        category: 'observability',
        image: 'prom/blackbox-exporter:latest',
        mode: 'sidecar',
        scope: 'project',
        runsOn: { kinds: ['app', 'worker'], protocols: ['http'] },
        detect: ['listening', 'probe'],
        ports: [
            {
                name: 'metrics',
                number: 9115,
                protocol: 'http',
                exposure: 'project',
            },
        ],
        env: { TARGET: '${target.host}:${target.port}' },
    },
    {
        id: 'tool-mailpit',
        name: 'Mailpit',
        description:
            'Catches outgoing email in staging so nothing reaches real inboxes.',
        category: 'mail',
        image: 'axllent/mailpit:latest',
        mode: 'shared',
        scope: 'global',
        runsOn: { kinds: ['app', 'worker'] },
        detect: ['env'],
        ports: [
            { name: 'smtp', number: 1025, protocol: 'tcp', exposure: 'global' },
            { name: 'ui', number: 8025, protocol: 'http', exposure: 'project' },
        ],
        env: {},
    },
    {
        id: 'tool-minio',
        name: 'Object storage',
        description:
            'An S3-compatible store every service in the project can use.',
        category: 'storage',
        image: 'minio/minio:latest',
        mode: 'shared',
        scope: 'project',
        runsOn: { kinds: ['app', 'worker'] },
        detect: ['env'],
        ports: [
            { name: 's3', number: 9000, protocol: 'http', exposure: 'project' },
            {
                name: 'console',
                number: 9001,
                protocol: 'http',
                exposure: 'project',
            },
        ],
        env: {},
    },
    {
        id: 'tool-pgbouncer',
        name: 'PgBouncer',
        description:
            'Pools connections to Postgres so many replicas do not exhaust it.',
        category: 'database-console',
        image: 'edoburu/pgbouncer:latest',
        mode: 'sidecar',
        scope: 'project',
        runsOn: { imagePatterns: ['*postgres*'], portNumbers: [5432] },
        detect: ['image'],
        ports: [
            {
                name: 'pool',
                number: 6432,
                protocol: 'tcp',
                exposure: 'project',
            },
        ],
        env: { DB_HOST: '${target.host}', DB_PORT: '${target.port}' },
    },
    {
        id: 'tool-vault-agent',
        name: 'Secrets agent',
        description:
            'Fetches secrets for a service from a shared vault at start.',
        category: 'security',
        image: 'hashicorp/vault:latest',
        mode: 'sidecar',
        scope: 'global',
        runsOn: { kinds: ['app', 'worker', 'job'] },
        detect: ['label'],
        ports: [
            {
                name: 'agent',
                number: 8100,
                protocol: 'http',
                exposure: 'service',
            },
        ],
        env: {},
    },
]
