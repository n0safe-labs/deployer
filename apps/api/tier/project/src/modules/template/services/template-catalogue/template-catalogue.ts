import type {
    TemplateCreateInput,
    TemplateKind,
} from '@deployer/contracts-entities'

import { previewVersionMigration } from '../template-rules/template-rules'

/**
 * The built-in catalogue (FEAT-002).
 *
 * Every entry is a REAL install: `install` creates a project/environment/service
 * from this config, and a `database` entry creates a managed database on the
 * swarm runner with a persistent volume. Metadata is what `template.list`
 * renders (slogan, tags, logo, port); it is not decorative.
 *
 * ── ONE ROW PER VERSION ─────────────────────────────────────────────────────
 * `TEMPLATE_CATALOGUE` is the CURRENT (2.0.0) catalogue. `TEMPLATE_CATALOGUE_VERSIONS`
 * flattens the whole history: every app/database entry also publishes the two
 * versions the registered down-transforms reach, and every other kind publishes
 * its single row. The seeder stores each row separately so an install can name a
 * version, a migration can move provenance to a different row, and the old
 * config is never lost when the current one changes.
 */

export type CatalogueEntry = {
    readonly template: TemplateCreateInput
    readonly metadata: Record<string, unknown>
}

/** Versions the catalogue publishes for the kinds that have a version history. */
const APP_CURRENT_VERSION = '2.0.0'
const APP_TYPED_PORT_VERSION = '1.1.0'
const APP_LEGACY_VERSION = '1.0.0'
const DATABASE_CURRENT_VERSION = '2.0.0'
const DATABASE_HEALTHCHECK_VERSION = '1.1.0'

type AppOptions = {
    readonly env?: Record<string, string>
    readonly secrets?: Record<string, 'password' | 'hex32' | 'uuid'>
    /** Data directory kept on a named volume. */
    readonly data?: string
    readonly tags?: readonly string[]
    readonly slogan?: string
    readonly homepage?: string
    readonly docs?: string
    readonly command?: readonly string[]
    readonly args?: readonly string[]
}

const logo = (key: string) => `https://cdn.simpleicons.org/${key}`

function app(
    key: string,
    name: string,
    description: string,
    image: string,
    port: number,
    options: AppOptions = {}
): CatalogueEntry {
    return {
        template: {
            key,
            name,
            description,
            kind: 'app',
            scope: 'global',
            version: APP_CURRENT_VERSION,
            status: 'active',
            isSystem: true,
            metadata: { category: 'app', tags: options.tags ?? [] },
            config: {
                image,
                port,
                command: [...(options.command ?? [])],
                args: [...(options.args ?? [])],
                env: options.env ?? {},
                generatedSecrets: options.secrets ?? {},
                mounts:
                    options.data === undefined
                        ? []
                        : [
                              {
                                  volume: `${key}-data`,
                                  target: options.data,
                                  readOnly: false,
                              },
                          ],
                homepage: options.homepage,
                docsUrl: options.docs,
                // Docker Swarm is the platform's runner, and every catalogue image
                // is a Linux container. These are real requirements, not a claim
                // about the node: a target that did not report them stays unknown.
                requires: {
                    architectures: [],
                    engineVersions: ['>=20.10.0'],
                    images: [],
                    operatingSystems: ['linux'],
                },
            },
        },
        metadata: {
            category: 'app',
            tags: [...(options.tags ?? [])],
            logo: logo(key),
            slogan: options.slogan ?? description,
            port,
        },
    }
}

function database(
    key: string,
    name: string,
    engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis',
    image: string,
    port: number,
    volumePath: string,
    healthcheckTest: readonly string[],
    description: string
): CatalogueEntry {
    return {
        template: {
            key,
            name,
            description,
            kind: 'database',
            scope: 'global',
            version: DATABASE_CURRENT_VERSION,
            status: 'active',
            isSystem: true,
            metadata: { category: 'database', tags: ['database', engine] },
            config: {
                engine,
                image,
                port,
                volumePath,
                volumeSizeGb: 5,
                databaseName: 'app',
                username: 'app',
                healthcheckTest: [...healthcheckTest],
                requires: {
                    architectures: [],
                    engineVersions: ['>=20.10.0'],
                    images: [],
                    operatingSystems: ['linux'],
                },
            },
        },
        metadata: {
            category: 'database',
            tags: ['database', engine],
            logo: logo(key),
            slogan: description,
            port,
        },
    }
}

/** The catalogue, versioned as one unit: bumping it reconciles the stored rows. */
export const TEMPLATE_CATALOGUE_REVISION = 2

export const TEMPLATE_CATALOGUE: readonly CatalogueEntry[] = [
    // ── Databases first: every app below that needs one points at these ──────
    database(
        'postgres',
        'PostgreSQL',
        'postgres',
        'postgres:16-alpine',
        5432,
        '/var/lib/postgresql/data',
        ['CMD-SHELL', 'pg_isready -U app -d app'],
        'The default relational database'
    ),
    database(
        'mysql',
        'MySQL',
        'mysql',
        'mysql:8.4',
        3306,
        '/var/lib/mysql',
        [
            'CMD-SHELL',
            'mysqladmin ping -h 127.0.0.1 -u root -p$$MYSQL_ROOT_PASSWORD',
        ],
        'MySQL 8 with a persistent data volume'
    ),
    database(
        'mariadb',
        'MariaDB',
        'mariadb',
        'mariadb:11',
        3306,
        '/var/lib/mysql',
        ['CMD-SHELL', 'healthcheck.sh --connect --innodb_initialized'],
        'MariaDB 11, MySQL-compatible'
    ),
    database(
        'mongodb',
        'MongoDB',
        'mongodb',
        'mongo:7',
        27017,
        '/data/db',
        ['CMD-SHELL', 'mongosh --quiet --eval "db.adminCommand(\'ping\')"'],
        'Document database with a persistent data volume'
    ),
    database(
        'redis',
        'Redis',
        'redis',
        'redis:7-alpine',
        6379,
        '/data',
        ['CMD-SHELL', 'redis-cli ping'],
        'In-memory store with AOF persistence'
    ),

    // ── Analytics ────────────────────────────────────────────────────────────
    app(
        'plausible',
        'Plausible',
        'Privacy-friendly web analytics',
        'plausible/analytics:latest',
        8000,
        {
            env: { BASE_URL: 'http://localhost:8000' },
            secrets: { SECRET_KEY_BASE: 'hex32' },
            tags: ['analytics', 'privacy'],
        }
    ),
    app(
        'umami',
        'Umami',
        'Simple, fast web analytics',
        'ghcr.io/umami-software/umami:postgresql-latest',
        3000,
        { secrets: { APP_SECRET: 'hex32' }, tags: ['analytics'] }
    ),
    app(
        'metabase',
        'Metabase',
        'Ask questions about your data',
        'metabase/metabase:v0.50.21',
        3000,
        { tags: ['analytics', 'bi'] }
    ),
    app('matomo', 'Matomo', 'Open-source web analytics', 'matomo:5', 80, {
        data: '/var/www/html',
        tags: ['analytics'],
    }),

    // ── Automation / workflow ────────────────────────────────────────────────
    app(
        'n8n',
        'n8n',
        'Workflow automation with 400+ integrations',
        'docker.n8n.io/n8nio/n8n:1.62.6',
        5678,
        {
            data: '/home/node/.n8n',
            secrets: { N8N_ENCRYPTION_KEY: 'hex32' },
            env: { N8N_DIAGNOSTICS_ENABLED: 'false' },
            tags: ['automation', 'workflow'],
        }
    ),
    app(
        'flowise',
        'Flowise',
        'Drag-and-drop LLM flows',
        'flowiseai/flowise:2.0.1',
        3000,
        { data: '/root/.flowise', tags: ['ai', 'automation'] }
    ),
    app(
        'windmill',
        'Windmill',
        'Developer platform for scripts and flows',
        'ghcr.io/windmill-labs/windmill:1.390.0',
        8000,
        { tags: ['automation'] }
    ),

    // ── Monitoring / observability ───────────────────────────────────────────
    app(
        'uptime-kuma',
        'Uptime Kuma',
        'Self-hosted monitoring and status page',
        'louislam/uptime-kuma:1.23.16',
        3001,
        { data: '/app/data', tags: ['monitoring', 'status'] }
    ),
    app(
        'grafana',
        'Grafana',
        'Dashboards for every metric',
        'grafana/grafana:11.2.0',
        3000,
        { data: '/var/lib/grafana', tags: ['observability'] }
    ),
    app(
        'prometheus',
        'Prometheus',
        'Metrics collection and alerting',
        'prom/prometheus:v2.54.1',
        9090,
        { data: '/prometheus', tags: ['observability'] }
    ),
    app(
        'loki',
        'Loki',
        'Log aggregation for Grafana',
        'grafana/loki:3.1.1',
        3100,
        { data: '/loki', tags: ['observability', 'logs'] }
    ),
    app(
        'jaeger',
        'Jaeger',
        'Distributed tracing UI',
        'jaegertracing/all-in-one:1.60.0',
        16686,
        { env: { COLLECTOR_OTLP_ENABLED: 'true' }, tags: ['observability'] }
    ),
    app(
        'glitchtip',
        'GlitchTip',
        'Open-source error tracking',
        'glitchtip/glitchtip:4',
        8000,
        { tags: ['observability', 'errors'] }
    ),

    // ── Content / CMS ────────────────────────────────────────────────────────
    app(
        'ghost',
        'Ghost',
        'Publishing platform for creators',
        'ghost:5-alpine',
        2368,
        { data: '/var/lib/ghost/content', tags: ['cms', 'blog'] }
    ),
    app(
        'wordpress',
        'WordPress',
        'The classic publishing platform',
        'wordpress:6.6-php8.3-apache',
        80,
        { data: '/var/www/html', tags: ['cms', 'blog'] }
    ),
    app(
        'directus',
        'Directus',
        'Headless CMS over any SQL database',
        'directus/directus:11.1.1',
        8055,
        {
            data: '/directus/uploads',
            secrets: { SECRET: 'hex32' },
            tags: ['cms', 'headless'],
        }
    ),
    app(
        'strapi',
        'Strapi',
        'Open-source headless CMS',
        'strapi/strapi:4.25.12',
        1337,
        { data: '/opt/app/public/uploads', tags: ['cms', 'headless'] }
    ),
    app(
        'outline',
        'Outline',
        'Team knowledge base and wiki',
        'outlinewiki/outline:0.79.0',
        3000,
        { secrets: { SECRET_KEY: 'hex32' }, tags: ['docs', 'wiki'] }
    ),
    app(
        'docmost',
        'Docmost',
        'Collaborative documentation',
        'docmost/docmost:0.13.1',
        3000,
        { data: '/app/data/storage', tags: ['docs', 'wiki'] }
    ),

    // ── Data / databases UI ──────────────────────────────────────────────────
    app(
        'adminer',
        'Adminer',
        'One-file database admin',
        'adminer:4.8.1',
        8080,
        { tags: ['database', 'admin'] }
    ),
    app(
        'pgadmin',
        'pgAdmin',
        'PostgreSQL admin UI',
        'dpage/pgadmin4:8.12',
        80,
        { data: '/var/lib/pgadmin', tags: ['database', 'admin'] }
    ),
    app(
        'redis-commander',
        'Redis Commander',
        'Redis inspection UI',
        'rediscommander/redis-commander:latest',
        8081,
        { tags: ['database', 'admin'] }
    ),
    app(
        'nocodb',
        'NocoDB',
        'Airtable alternative over SQL',
        'nocodb/nocodb:0.255.2',
        8080,
        { data: '/usr/app/data', tags: ['database', 'spreadsheet'] }
    ),
    app(
        'baserow',
        'Baserow',
        'Open-source no-code database',
        'baserow/baserow:1.26.2',
        80,
        { data: '/baserow/data', tags: ['database'] }
    ),
    app(
        'appsmith',
        'Appsmith',
        'Internal tools builder',
        'appsmith/appsmith-ce:v1.51',
        80,
        { data: '/appsmith-stacks', tags: ['low-code'] }
    ),

    // ── Dev tools ────────────────────────────────────────────────────────────
    app(
        'gitea',
        'Gitea',
        'Lightweight self-hosted Git',
        'gitea/gitea:1.22.3',
        3000,
        { data: '/data', tags: ['git', 'dev'] }
    ),
    app(
        'code-server',
        'code-server',
        'VS Code in the browser',
        'codercom/code-server:4.92.0',
        8080,
        { data: '/home/coder', tags: ['dev', 'ide'] }
    ),
    app(
        'portainer',
        'Portainer',
        'Container management UI',
        'portainer/portainer-ce:2.21.2',
        9000,
        { data: '/data', tags: ['dev', 'docker'] }
    ),
    app(
        'minio',
        'MinIO',
        'S3-compatible object storage',
        'minio/minio:RELEASE.2024-09-13T20-26-02Z',
        9000,
        {
            data: '/data',
            command: ['server', '/data', '--console-address', ':9001'],
            secrets: { MINIO_ROOT_PASSWORD: 'password' },
            env: { MINIO_ROOT_USER: 'admin' },
            tags: ['storage', 's3'],
        }
    ),
    app(
        'mailhog',
        'MailHog',
        'Email testing for development',
        'mailhog/mailhog:v1.0.1',
        8025,
        { tags: ['dev', 'mail'] }
    ),
    app(
        'it-tools',
        'IT Tools',
        'Handy developer utilities',
        'corentinth/it-tools:2024.5.13-7c6d6d7',
        80,
        { tags: ['dev', 'tools'] }
    ),
    app(
        'stirling-pdf',
        'Stirling PDF',
        'Local PDF toolbox',
        'frooodle/s-pdf:0.28.3',
        8080,
        { data: '/configs', tags: ['tools', 'pdf'] }
    ),
    app(
        'excalidraw',
        'Excalidraw',
        'Virtual whiteboard',
        'excalidraw/excalidraw:latest',
        80,
        { tags: ['design', 'diagram'] }
    ),

    // ── Media / files ────────────────────────────────────────────────────────
    app(
        'nextcloud',
        'Nextcloud',
        'Self-hosted file sync and share',
        'nextcloud:29.0.6-apache',
        80,
        { data: '/var/www/html', tags: ['files', 'sync'] }
    ),
    app(
        'immich',
        'Immich',
        'Photo and video backup',
        'ghcr.io/immich-app/immich-server:v1.116.2',
        2283,
        { data: '/data', tags: ['photos', 'media'] }
    ),
    app(
        'jellyfin',
        'Jellyfin',
        'Media server',
        'jellyfin/jellyfin:10.9.11',
        8096,
        { data: '/config', tags: ['media'] }
    ),

    // ── Identity / messaging ─────────────────────────────────────────────────
    app(
        'keycloak',
        'Keycloak',
        'Identity and access management',
        'quay.io/keycloak/keycloak:25.0.6',
        8080,
        {
            args: ['start-dev'],
            env: { KC_HTTP_ENABLED: 'true' },
            secrets: { KEYCLOAK_ADMIN_PASSWORD: 'password' },
            tags: ['auth', 'sso'],
        }
    ),
    app(
        'rabbitmq',
        'RabbitMQ',
        'Message broker with management UI',
        'rabbitmq:3.13-management',
        15672,
        {
            data: '/var/lib/rabbitmq',
            secrets: { RABBITMQ_DEFAULT_PASS: 'password' },
            env: { RABBITMQ_DEFAULT_USER: 'app' },
            tags: ['queue', 'messaging'],
        }
    ),

    // ── Search / vector ──────────────────────────────────────────────────────
    app(
        'meilisearch',
        'Meilisearch',
        'Fast, typo-tolerant search',
        'getmeili/meilisearch:v1.9',
        7700,
        {
            data: '/meili_data',
            secrets: { MEILI_MASTER_KEY: 'hex32' },
            env: { MEILI_ENV: 'production' },
            tags: ['search'],
        }
    ),
    app(
        'typesense',
        'Typesense',
        'Search engine for developers',
        'typesense/typesense:27.0',
        8108,
        {
            data: '/data',
            args: ['--data-dir', '/data', '--api-key', 'change-me'],
            tags: ['search'],
        }
    ),
    app(
        'qdrant',
        'Qdrant',
        'Vector database for AI',
        'qdrant/qdrant:v1.12.1',
        6333,
        { data: '/qdrant/storage', tags: ['ai', 'vector'] }
    ),
    app(
        'chroma',
        'Chroma',
        'Embedding store for LLM apps',
        'chromadb/chroma:0.5.5',
        8000,
        { data: '/chroma/chroma', tags: ['ai', 'vector'] }
    ),

    // ── AI ──────────────────────────────────────────────────────────────────
    app(
        'ollama',
        'Ollama',
        'Run large language models locally',
        'ollama/ollama:0.3.12',
        11434,
        { data: '/root/.ollama', tags: ['ai', 'llm'] }
    ),
    app(
        'open-webui',
        'Open WebUI',
        'Chat UI over local models',
        'ghcr.io/open-webui/open-webui:0.3.35',
        8080,
        {
            data: '/app/backend/data',
            env: { OLLAMA_BASE_URL: 'http://ollama:11434' },
            tags: ['ai', 'llm'],
        }
    ),
    app(
        'langfuse',
        'Langfuse',
        'LLM observability and tracing',
        'langfuse/langfuse:2.54.0',
        3000,
        {
            secrets: { NEXTAUTH_SECRET: 'hex32', SALT: 'hex32' },
            tags: ['ai', 'observability'],
        }
    ),
]

export const TEMPLATE_CATALOGUE_BY_KEY = new Map(
    TEMPLATE_CATALOGUE.map((entry) => [entry.template.key, entry])
)

// ─── Version history ────────────────────────────────────────────────────────

type VersionInfo = {
    readonly releasedAt: string | null
    readonly changelog: string | null
    readonly breaking: boolean
    readonly deprecated: boolean
    readonly installable: boolean
}

const CURRENT_RELEASED_AT = '2026-11-01T00:00:00.000Z'
const TYPED_PORT_RELEASED_AT = '2026-04-01T00:00:00.000Z'
const LEGACY_RELEASED_AT = '2025-11-01T00:00:00.000Z'

/**
 * The published changelog per release line. The same wording is reused for every
 * app/database entry because the step is a shape change, not a per-image change;
 * the version info is metadata the version picker shows verbatim.
 */
function appVersionInfo(version: string): VersionInfo {
    if (version === APP_CURRENT_VERSION) {
        return {
            releasedAt: CURRENT_RELEASED_AT,
            changelog:
                'Typed port and mount settings: the container port and data directory are config fields, not env values.',
            breaking: false,
            deprecated: false,
            installable: true,
        }
    }
    if (version === APP_TYPED_PORT_VERSION) {
        return {
            releasedAt: TYPED_PORT_RELEASED_AT,
            changelog:
                'The container port is a typed config field; the data directory stays an env value.',
            breaking: false,
            deprecated: false,
            installable: true,
        }
    }
    return {
        releasedAt: LEGACY_RELEASED_AT,
        changelog:
            'Legacy shape: the container port and data directory are env values (env.PORT, env.DATA_DIR).',
        breaking: false,
        deprecated: true,
        installable: false,
    }
}

function databaseVersionInfo(version: string): VersionInfo {
    if (version === DATABASE_CURRENT_VERSION) {
        return {
            releasedAt: CURRENT_RELEASED_AT,
            changelog:
                'A 5 GB baseline volume with the engine healthcheck the installer relies on.',
            breaking: false,
            deprecated: false,
            installable: true,
        }
    }
    if (version === DATABASE_HEALTHCHECK_VERSION) {
        return {
            releasedAt: TYPED_PORT_RELEASED_AT,
            changelog:
                'The engine healthcheck is part of the config; the baseline volume is 1 GB.',
            breaking: false,
            deprecated: false,
            installable: true,
        }
    }
    return {
        releasedAt: LEGACY_RELEASED_AT,
        changelog:
            'Legacy shape: no declared healthcheck and a 1 GB baseline volume.',
        breaking: false,
        deprecated: true,
        installable: false,
    }
}

function versionInfoFor(kind: TemplateKind, version: string): VersionInfo {
    if (kind === 'app') return appVersionInfo(version)
    if (kind === 'database') return databaseVersionInfo(version)
    return {
        releasedAt: null,
        changelog: null,
        breaking: false,
        deprecated: false,
        installable: false,
    }
}

/**
 * Derive an older catalogue row through the registered down-transform. A missing
 * transform or an issue means the version is not published at all: the catalogue
 * never invents a config no migration can reach.
 */
function downgradeEntry(
    entry: CatalogueEntry,
    toVersion: string
): CatalogueEntry | null {
    const preview = previewVersionMigration({
        fromVersion: entry.template.version,
        toVersion,
        direction: 'down',
        config: entry.template.config,
        kind: entry.template.kind,
    })
    if (!preview.canMigrate || preview.migratedConfig === undefined) return null
    return {
        template: {
            ...entry.template,
            version: toVersion,
            config: preview.migratedConfig,
        } as unknown as TemplateCreateInput,
        metadata: {
            ...entry.metadata,
            versionInfo: versionInfoFor(entry.template.kind, toVersion),
        },
    }
}

function versionsOf(entry: CatalogueEntry): CatalogueEntry[] {
    const current: CatalogueEntry = {
        template: entry.template,
        metadata: {
            ...entry.metadata,
            versionInfo: versionInfoFor(
                entry.template.kind,
                entry.template.version
            ),
        },
    }
    if (entry.template.kind !== 'app' && entry.template.kind !== 'database') {
        // A non-installable kind is a configuration fragment, not a standalone
        // install; it keeps exactly one row at its existing version.
        return [current]
    }

    const typedPort = downgradeEntry(current, APP_TYPED_PORT_VERSION)
    if (typedPort === null) return [current]
    const legacy = downgradeEntry(typedPort, APP_LEGACY_VERSION)
    return legacy === null ? [current, typedPort] : [current, typedPort, legacy]
}

/**
 * Every published row, current version first. The seeder stores this list and
 * the version views read it back; the array order is only a stable publication
 * order (newest first within a key).
 */
export const TEMPLATE_CATALOGUE_VERSIONS: readonly CatalogueEntry[] =
    TEMPLATE_CATALOGUE.flatMap(versionsOf)
