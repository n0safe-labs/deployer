import {
    DEPLOYER_CONFIG_API_VERSION,
    DEPLOYER_CONFIG_KIND,
    type ConfigEnvironmentVariable,
    type ConfigResources,
    type ConfigService,
    type DeployerConfig,
} from '../schema'

import { appendVariable, importVariable } from './env'
import {
    ConfigImportError,
    type ConfigImportDraft,
    type ConfigImportIssue,
    type ConfigImportOptions,
} from './types'
import { asTrimmedString, importedName, isRecord, joinPath } from './util'
import { ImportContext } from './warnings'

const PREFIX = 'vercel'

/** Frameworks whose output is a static bundle and can use the static builder. */
const STATIC_FRAMEWORKS = new Set([
    'vite',
    'create-react-app',
    'vue',
    'svelte',
    'angular',
    'ember',
    'gatsby',
    'docusaurus',
    'preact',
    'hugo',
    'jekyll',
    'eleventy',
    'hexo',
    'astro',
])

const KNOWN_FRAMEWORKS = new Set([
    ...STATIC_FRAMEWORKS,
    'nextjs',
    'nuxt',
    'nuxtjs',
    'remix',
    'sveltekit',
    'solidstart',
    'qwik',
    'other',
])

const ROOT_KNOWN = new Set([
    '$schema',
    'version',
    'name',
    'description',
    'repository',
    'link',
    'framework',
    'env',
    'buildCommand',
    'outputDirectory',
    'installCommand',
    'devCommand',
    'regions',
    'functions',
    'builds',
    'routes',
    'rewrites',
    'redirects',
    'headers',
    'cleanUrls',
    'trailingSlash',
    'crons',
    'images',
])

function sourceError(issues: ConfigImportIssue[]): never {
    throw new ConfigImportError('vercel', issues)
}

function readJson(text: string): unknown {
    try {
        return JSON.parse(text) as unknown
    } catch (error: unknown) {
        sourceError([
            {
                path: '$',
                message:
                    error instanceof Error
                        ? error.message
                        : 'the file is not valid JSON',
            },
        ])
    }
}

function linkRepository(link: unknown): string | null {
    if (!isRecord(link)) return null
    const direct = asTrimmedString(link.repo) ?? asTrimmedString(link.url)
    if (direct !== null) {
        if (/^(?:https?:\/\/|git@)/.test(direct)) return direct
        if (direct.includes('/')) return `https://github.com/${direct}`
        const org = asTrimmedString(link.org)
        if (org !== null) return `https://github.com/${org}/${direct}`
    }
    return null
}

function mapEnvironment(
    ctx: ImportContext,
    raw: unknown,
    serviceName: string
): ConfigEnvironmentVariable[] | undefined {
    if (raw === undefined) return undefined
    if (!isRecord(raw)) {
        ctx.warn(
            `${PREFIX}/env-type`,
            '$.env',
            '`env` must be a mapping; it was ignored'
        )
        return undefined
    }
    const variables: ConfigEnvironmentVariable[] = []
    const byKey = new Map<string, number>()
    for (const [key, value] of Object.entries(raw)) {
        const path = joinPath('$.env', key)
        const variable = importVariable(ctx, {
            key,
            rawValue: value,
            secret: false,
            service: serviceName,
            path,
            codePrefix: PREFIX,
        })
        if (variable !== null) {
            appendVariable(ctx, variables, byKey, variable, path, PREFIX)
        }
    }
    return variables
}

function mapFunctionsResources(
    ctx: ImportContext,
    functions: unknown
): ConfigResources | undefined {
    if (functions === undefined) return undefined
    if (!isRecord(functions)) {
        ctx.warn(
            `${PREFIX}/functions-type`,
            '$.functions',
            '`functions` must be a mapping; it was ignored'
        )
        return undefined
    }
    const entries = Object.entries(functions).filter(
        (entry): entry is [string, Record<string, unknown>] =>
            isRecord(entry[1])
    )
    if (entries.length !== 1) {
        ctx.warn(
            `${PREFIX}/functions`,
            '$.functions',
            'per-function settings are not represented; no service-level resources were imported'
        )
        return undefined
    }
    const [route, settings] = entries[0] ?? []
    if (route === undefined || settings === undefined) return undefined
    const memoryMb =
        typeof settings.memory === 'number' ? settings.memory : Number.NaN
    if (!Number.isInteger(memoryMb) || memoryMb <= 0) {
        ctx.warn(
            `${PREFIX}/functions`,
            joinPath('$.functions', route),
            'the function memory is not a positive integer; it was omitted'
        )
        return undefined
    }
    return { memory: `${String(memoryMb)}m` }
}

function warnRootField(ctx: ImportContext, key: string, value: unknown): void {
    switch (key) {
        case 'buildCommand':
        case 'installCommand':
        case 'devCommand':
        case 'outputDirectory':
            ctx.warnUnsupported(
                `${PREFIX}/build-setting`,
                joinPath('$', key),
                `the build setting "${key}" ${JSON.stringify(value)}`,
                'add build commands and output paths to the service schema'
            )
            return
        case 'regions':
            ctx.warnUnsupported(
                `${PREFIX}/region`,
                joinPath('$', key),
                'the deployment regions',
                'add regions to deployer.yaml'
            )
            return
        case 'builds':
            ctx.warnUnsupported(
                `${PREFIX}/builds`,
                joinPath('$', key),
                'the legacy `builds` list',
                'use a single builder in deployer.yaml; builds are not converted'
            )
            return
        case 'routes':
        case 'rewrites':
        case 'redirects':
        case 'headers':
            ctx.warnUnsupported(
                `${PREFIX}/route`,
                joinPath('$', key),
                `the \`${key}\` rules`,
                'add routes/headers to the ingress config; they are not part of deployer.yaml today'
            )
            return
        case 'crons':
            ctx.warnUnsupported(
                `${PREFIX}/cron`,
                joinPath('$', key),
                'the cron jobs',
                'add schedules to deployer.yaml'
            )
            return
        case 'cleanUrls':
        case 'trailingSlash':
            ctx.warnUnsupported(
                `${PREFIX}/routing`,
                joinPath('$', key),
                `the routing setting "${key}"`,
                'add routing settings to the ingress config'
            )
            return
        case 'images':
            ctx.warnUnsupported(
                `${PREFIX}/images`,
                joinPath('$', key),
                'the image optimisation settings',
                'add image settings to the service schema'
            )
            return
        case 'version':
        case '$schema':
        case 'name':
        case 'description':
        case 'repository':
        case 'link':
        case 'framework':
        case 'env':
        case 'functions':
            return
        default:
            ctx.warn(
                `${PREFIX}/unknown-root-field`,
                joinPath('$', key),
                `the root field "${key}" was not imported; TODO: add support or remove it`
            )
    }
}

/**
 * Map a parsed `vercel.json`. Exported so the live Vercel client can reuse the
 * same mapping with a project model fetched from the API.
 */
export function mapVercelConfig(
    config: Record<string, unknown>,
    options: ConfigImportOptions = {}
): ConfigImportDraft {
    const ctx = new ImportContext()
    for (const key of Object.keys(config)) {
        if (!ROOT_KNOWN.has(key)) {
            warnRootField(ctx, key, config[key])
            continue
        }
        warnRootField(ctx, key, config[key])
    }

    const projectName = importedName(
        ctx,
        asTrimmedString(options.projectName) ??
            asTrimmedString(config.name) ??
            'Vercel import',
        'Vercel import',
        options.projectName === undefined ? '$.name' : '$.projectName',
        `${PREFIX}/project-name`
    )
    const groupName = importedName(
        ctx,
        asTrimmedString(options.groupName) ??
            asTrimmedString(config.name) ??
            'default',
        'default',
        options.groupName === undefined ? '$.name' : '$.groupName',
        `${PREFIX}/group-name`
    )
    const serviceName = importedName(
        ctx,
        asTrimmedString(config.name) ?? projectName,
        'web',
        '$.name',
        `${PREFIX}/service-name`
    )
    const repository =
        asTrimmedString(config.repository) ??
        linkRepository(config.link) ??
        asTrimmedString(options.repository)
    if (repository === null) {
        ctx.warn(
            `${PREFIX}/repository`,
            '$.repository',
            'vercel.json does not name a git repository; the service was not created because deployer.yaml needs an image or a git source; TODO: add the repository'
        )
    }

    const framework = asTrimmedString(config.framework)?.toLowerCase()
    let builder: ConfigService['builder'] = 'auto'
    if (framework !== undefined) {
        if (!KNOWN_FRAMEWORKS.has(framework)) {
            ctx.warn(
                `${PREFIX}/framework`,
                '$.framework',
                `unknown framework "${framework}"; the builder is auto`
            )
        } else if (STATIC_FRAMEWORKS.has(framework)) {
            builder = 'static'
        }
    }

    const environment = mapEnvironment(ctx, config.env, serviceName)
    const resources = mapFunctionsResources(ctx, config.functions)
    const services: ConfigService[] =
        repository === null
            ? []
            : [
                  {
                      name: serviceName,
                      kind: 'application',
                      source: { type: 'git', repository },
                      builder,
                      ...(environment === undefined
                          ? {}
                          : { environmentVariables: environment }),
                      ...(resources === undefined ? {} : { resources }),
                  },
              ]

    const configOut: DeployerConfig = {
        apiVersion: DEPLOYER_CONFIG_API_VERSION,
        kind: DEPLOYER_CONFIG_KIND,
        metadata: { name: projectName },
        projects: [
            {
                name: projectName,
                groups: [{ name: groupName, services }],
            },
        ],
    }
    return {
        config: configOut,
        warnings: ctx.warnings,
        needsValue: ctx.needsValue,
    }
}

/**
 * Import a Vercel `vercel.json`.
 *
 * The file carries build and routing directives, not a repository, so a
 * service is emitted only when a repository is supplied (file field or
 * `options.repository`). Every unsupported directive is a warning with its path.
 */
export function importVercelConfig(
    text: string,
    options: ConfigImportOptions = {}
): ConfigImportDraft {
    const parsed = readJson(text)
    if (!isRecord(parsed)) {
        sourceError([
            {
                path: '$',
                message: 'a vercel.json must be a JSON object',
            },
        ])
    }
    return mapVercelConfig(parsed, options)
}
