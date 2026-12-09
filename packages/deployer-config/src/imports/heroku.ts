import {
    DEPLOYER_CONFIG_API_VERSION,
    DEPLOYER_CONFIG_KIND,
    type ConfigEnvironmentVariable,
    type ConfigHealthCheck,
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
import {
    asTrimmedString,
    importedDescription,
    importedName,
    isRecord,
    joinPath,
    normalizeInteger,
} from './util'
import { ImportContext } from './warnings'

const PREFIX = 'heroku'

const ROOT_KNOWN = new Set([
    'name',
    'description',
    'repository',
    'keywords',
    'stack',
    'buildpacks',
    'formation',
    'env',
    'addons',
    'scripts',
    'environments',
    'healthchecks',
])

/** Heroku dyno sizes with a known memory limit. Unknown sizes are warnings. */
const DYNO_MEMORY: Record<string, string> = {
    'standard-1x': '512m',
    'standard-2x': '1g',
    'performance-m': '2560m',
    'performance-l': '14336m',
}

function sourceError(issues: ConfigImportIssue[]): never {
    throw new ConfigImportError('heroku', issues)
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

function buildpackName(value: unknown): string | null {
    if (typeof value === 'string') return asTrimmedString(value)
    if (isRecord(value)) return asTrimmedString(value.url)
    return null
}

type FormationEntry = {
    readonly process: string
    readonly quantity: number | null
    readonly size: string | null
    readonly path: string
}

function readFormation(ctx: ImportContext, value: unknown): FormationEntry[] {
    if (value === undefined) return []
    const path = '$.formation'
    if (isRecord(value)) {
        return Object.entries(value).map(([process, raw]) => {
            const entryPath = joinPath(path, process)
            if (!isRecord(raw)) {
                ctx.warn(
                    `${PREFIX}/formation-type`,
                    entryPath,
                    'the formation entry must be a mapping; it was ignored'
                )
                return {
                    process,
                    quantity: null,
                    size: null,
                    path: entryPath,
                }
            }
            for (const key of Object.keys(raw)) {
                if (key !== 'quantity' && key !== 'size') {
                    ctx.warn(
                        `${PREFIX}/formation-field`,
                        joinPath(entryPath, key),
                        `the formation field "${key}" was not imported; TODO: add support or remove it`
                    )
                }
            }
            const quantity = normalizeInteger(raw.quantity, 0, 100)
            if (raw.quantity !== undefined && quantity === null) {
                ctx.warn(
                    `${PREFIX}/formation-quantity`,
                    joinPath(entryPath, 'quantity'),
                    'the quantity must be an integer between 0 and 100; it was omitted'
                )
            }
            return {
                process,
                quantity,
                size: asTrimmedString(raw.size),
                path: entryPath,
            }
        })
    }
    if (Array.isArray(value)) {
        return value.flatMap((raw, index) => {
            const entryPath = joinPath(path, index)
            if (!isRecord(raw)) {
                ctx.warn(
                    `${PREFIX}/formation-type`,
                    entryPath,
                    'the formation entry must be a mapping; it was ignored'
                )
                return []
            }
            const process = asTrimmedString(raw.process) ?? 'web'
            const quantity = normalizeInteger(raw.quantity, 0, 100)
            if (raw.quantity !== undefined && quantity === null) {
                ctx.warn(
                    `${PREFIX}/formation-quantity`,
                    joinPath(entryPath, 'quantity'),
                    'the quantity must be an integer between 0 and 100; it was omitted'
                )
            }
            return [
                {
                    process,
                    quantity,
                    size: asTrimmedString(raw.size),
                    path: entryPath,
                },
            ]
        })
    }
    ctx.warn(
        `${PREFIX}/formation-type`,
        path,
        '`formation` must be a mapping or a list; it was ignored'
    )
    return []
}

function mapResources(
    ctx: ImportContext,
    formation: FormationEntry
): ConfigResources | undefined {
    if (formation.size === null) return undefined
    const memory = DYNO_MEMORY[formation.size.toLowerCase()]
    if (memory === undefined) {
        ctx.warn(
            `${PREFIX}/formation-size`,
            joinPath(formation.path, 'size'),
            `the dyno size "${formation.size}" has no known memory limit; resources were omitted`
        )
        return undefined
    }
    return { memory }
}

function mapEnvironment(
    ctx: ImportContext,
    env: unknown,
    serviceName: string,
    path: string
): {
    variables: ConfigEnvironmentVariable[] | undefined
    port: number | undefined
} {
    if (env === undefined) return { variables: undefined, port: undefined }
    if (!isRecord(env)) {
        ctx.warn(
            `${PREFIX}/env-type`,
            path,
            '`env` must be a mapping; it was ignored'
        )
        return { variables: undefined, port: undefined }
    }
    const variables: ConfigEnvironmentVariable[] = []
    const byKey = new Map<string, number>()
    let port: number | undefined

    for (const [key, raw] of Object.entries(env)) {
        const itemPath = joinPath(path, key)
        let rawValue: unknown = raw
        let secret = false
        if (isRecord(raw)) {
            for (const field of Object.keys(raw)) {
                if (
                    field !== 'value' &&
                    field !== 'description' &&
                    field !== 'required' &&
                    field !== 'generator'
                ) {
                    ctx.warn(
                        `${PREFIX}/env-field`,
                        joinPath(itemPath, field),
                        `the env field "${field}" was not imported; TODO: add support or remove it`
                    )
                }
            }
            const generator = asTrimmedString(raw.generator)
            if (generator !== null) {
                secret = true
                ctx.warn(
                    `${PREFIX}/env-generated`,
                    joinPath(itemPath, 'generator'),
                    `"${key}" is generated by Heroku (${generator}); its value was not imported and must be supplied`
                )
            }
            if (raw.required === true && raw.value === undefined) {
                ctx.warn(
                    `${PREFIX}/env-required`,
                    itemPath,
                    `"${key}" is required by Heroku but has no value in app.json; a placeholder was emitted`
                )
            }
            rawValue = raw.value
        }

        if (key.toUpperCase() === 'PORT') {
            const parsedPort = normalizeInteger(rawValue, 1, 65_535)
            if (parsedPort !== null) {
                port = parsedPort
                ctx.warn(
                    `${PREFIX}/port`,
                    itemPath,
                    'Heroku supplies PORT at runtime; the numeric value was mapped to the service port and the variable was not imported'
                )
            } else {
                ctx.warnUnsupported(
                    `${PREFIX}/port`,
                    itemPath,
                    'the PORT variable',
                    'set a numeric service port in deployer.yaml; Heroku sets PORT itself'
                )
            }
            continue
        }

        const variable = importVariable(ctx, {
            key,
            rawValue,
            secret,
            service: serviceName,
            path: itemPath,
            codePrefix: PREFIX,
        })
        if (variable !== null) {
            appendVariable(ctx, variables, byKey, variable, itemPath, PREFIX)
        }
    }
    return { variables, port }
}

function warnUnsupportedField(
    ctx: ImportContext,
    key: string,
    path: string,
    value: unknown
): void {
    switch (key) {
        case 'keywords':
            ctx.warnUnsupported(
                `${PREFIX}/keywords`,
                path,
                'the app keywords',
                'add keywords to the project metadata'
            )
            return
        case 'addons':
            if (Array.isArray(value)) {
                for (const [index, addon] of value.entries()) {
                    const name =
                        typeof addon === 'string'
                            ? addon
                            : isRecord(addon)
                              ? (asTrimmedString(addon.plan) ??
                                asTrimmedString(addon.name) ??
                                JSON.stringify(addon))
                              : JSON.stringify(addon)
                    ctx.warnUnsupported(
                        `${PREFIX}/addon`,
                        joinPath(path, index),
                        `the add-on "${name}"`,
                        'provision an equivalent service in deployer.yaml; Heroku add-ons are not converted'
                    )
                }
                return
            }
            ctx.warn(
                `${PREFIX}/addon-type`,
                path,
                '`addons` must be a list; it was ignored'
            )
            return
        case 'scripts':
            if (isRecord(value)) {
                for (const [name, command] of Object.entries(value)) {
                    ctx.warnUnsupported(
                        `${PREFIX}/script`,
                        joinPath(path, name),
                        `the release script "${name}" ${JSON.stringify(command)}`,
                        'add release hooks to deployer.yaml; app.json scripts have no equivalent'
                    )
                }
                return
            }
            ctx.warn(
                `${PREFIX}/script`,
                path,
                '`scripts` must be a mapping; it was ignored'
            )
            return
        case 'environments':
            if (isRecord(value)) {
                for (const name of Object.keys(value)) {
                    ctx.warnUnsupported(
                        `${PREFIX}/environment`,
                        joinPath(path, name),
                        `the per-environment override "${name}"`,
                        'add per-environment variables to deployer.yaml'
                    )
                }
                return
            }
            ctx.warn(
                `${PREFIX}/environment`,
                path,
                '`environments` must be a mapping; it was ignored'
            )
            return
        case 'stack': {
            const stack = asTrimmedString(value)
            if (stack === null) return
            ctx.warnUnsupported(
                `${PREFIX}/stack`,
                path,
                `the Heroku stack "${stack}"`,
                'the builder is imported separately; keep the stack in Heroku or add it to the source metadata'
            )
            return
        }
        default:
            ctx.warn(
                `${PREFIX}/unknown-field`,
                joinPath('$', key),
                `the field "${key}" was not imported; TODO: add support or remove it`
            )
    }
}

function healthCheckPath(
    ctx: ImportContext,
    path: string,
    value: unknown
): ConfigHealthCheck | undefined {
    const text = asTrimmedString(value)
    if (text === null) return undefined
    if (text.length > 300) {
        ctx.warn(
            `${PREFIX}/healthcheck-path`,
            path,
            'the healthcheck path is longer than 300 characters; the healthcheck was omitted'
        )
        return undefined
    }
    return { path: text }
}

function mapHealthChecks(
    ctx: ImportContext,
    value: unknown
): ConfigHealthCheck | undefined {
    if (value === undefined) return undefined
    const path = '$.healthchecks'
    if (typeof value === 'string') {
        return healthCheckPath(ctx, path, value)
    }
    if (isRecord(value)) {
        for (const key of Object.keys(value)) {
            if (key === 'web') continue
            ctx.warnUnsupported(
                `${PREFIX}/healthcheck-process`,
                joinPath(path, key),
                `the healthcheck for the "${key}" process`,
                'add per-process healthchecks to deployer.yaml'
            )
        }
        return healthCheckPath(ctx, joinPath(path, 'web'), value.web)
    }
    ctx.warn(
        `${PREFIX}/healthcheck-type`,
        path,
        '`healthchecks` must be a path string or a process-to-path mapping; it was ignored'
    )
    return undefined
}

/**
 * Map a parsed `app.json` object. Exported so the live Heroku client can reuse
 * the exact same bounded mapping with a model assembled from the API.
 */
export function mapHerokuAppJson(
    app: Record<string, unknown>,
    options: ConfigImportOptions = {}
): ConfigImportDraft {
    const ctx = new ImportContext()
    for (const key of Object.keys(app)) {
        if (ROOT_KNOWN.has(key)) continue
        warnUnsupportedField(ctx, key, joinPath('$', key), app[key])
    }

    const rawName =
        asTrimmedString(options.projectName) ??
        asTrimmedString(app.name) ??
        'Heroku import'
    const rawGroup =
        asTrimmedString(options.groupName) ??
        asTrimmedString(app.name) ??
        'default'
    const projectName = importedName(
        ctx,
        rawName,
        'Heroku import',
        options.projectName === undefined ? '$.name' : '$.projectName',
        `${PREFIX}/project-name`
    )
    const groupName = importedName(
        ctx,
        rawGroup,
        'default',
        options.groupName === undefined ? '$.name' : '$.groupName',
        `${PREFIX}/group-name`
    )

    for (const key of [
        'keywords',
        'addons',
        'scripts',
        'environments',
        'stack',
    ]) {
        if (app[key] !== undefined) {
            warnUnsupportedField(ctx, key, joinPath('$', key), app[key])
        }
    }

    let builder: ConfigService['builder']
    const buildpacks = app.buildpacks
    if (buildpacks !== undefined) {
        if (!Array.isArray(buildpacks)) {
            ctx.warn(
                `${PREFIX}/buildpacks-type`,
                '$.buildpacks',
                '`buildpacks` must be a list; it was ignored'
            )
        } else {
            const names = buildpacks
                .map((entry) => buildpackName(entry))
                .filter((name): name is string => name !== null)
            if (names.length > 0) {
                builder = 'buildpack'
            }
            for (const [index, name] of names.entries()) {
                if (index === 0) continue
                ctx.warn(
                    `${PREFIX}/buildpacks-extra`,
                    joinPath('$.buildpacks', index),
                    `the extra buildpack "${name}" is not represented separately; the service uses the buildpack builder`
                )
            }
        }
    }
    if (asTrimmedString(app.stack)?.toLowerCase() === 'container') {
        builder = 'dockerfile'
    }

    const serviceName = importedName(
        ctx,
        app.name,
        projectName,
        '$.name',
        `${PREFIX}/service-name`
    )
    const repository =
        asTrimmedString(app.repository) ?? asTrimmedString(options.repository)
    const description = importedDescription(
        ctx,
        app.description,
        '$.description',
        `${PREFIX}/description`
    )
    const formation = readFormation(ctx, app.formation)
    const web = formation.find((entry) => entry.process === 'web')
    const worker = formation.find((entry) => entry.process === 'worker')
    for (const entry of formation) {
        if (entry.process !== 'web' && entry.process !== 'worker') {
            ctx.warnUnsupported(
                `${PREFIX}/formation-process`,
                entry.path,
                `the formation for the "${entry.process}" process`,
                'add additional process types to deployer.yaml'
            )
        }
    }
    if (web !== undefined && worker !== undefined) {
        ctx.warnUnsupported(
            `${PREFIX}/formation-worker`,
            worker.path,
            'the separate worker formation',
            'split the worker into its own service in deployer.yaml'
        )
    }

    const used = web ?? worker
    const kind: ConfigService['kind'] =
        web === undefined ? 'worker' : 'application'
    const environment = mapEnvironment(ctx, app.env, serviceName, '$.env')
    const healthCheck = mapHealthChecks(ctx, app.healthchecks)
    const resources = used === undefined ? undefined : mapResources(ctx, used)

    const services: ConfigService[] = []
    if (repository === null) {
        ctx.warn(
            `${PREFIX}/repository`,
            '$.repository',
            'app.json has no `repository`; the service was not created because deployer.yaml needs an image or a git source; TODO: add the repository'
        )
    } else {
        services.push({
            name: serviceName,
            ...(description === undefined ? {} : { description }),
            kind,
            source: {
                type: 'git',
                repository,
            },
            ...(builder === undefined ? {} : { builder }),
            ...(environment.port === undefined
                ? {}
                : { port: environment.port }),
            ...(used?.quantity === null || used?.quantity === undefined
                ? {}
                : { replicas: used.quantity }),
            ...(environment.variables === undefined
                ? {}
                : { environmentVariables: environment.variables }),
            ...(resources === undefined ? {} : { resources }),
            ...(healthCheck === undefined ? {} : { healthCheck }),
        })
    }

    const config: DeployerConfig = {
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
    return { config, warnings: ctx.warnings, needsValue: ctx.needsValue }
}

/**
 * Import a Heroku `app.json`.
 *
 * `formation` becomes replica count and dyno memory; `buildpacks` selects the
 * buildpack builder. Add-ons, release scripts, per-environment overrides and
 * custom keywords are reported, never dropped silently. Values that look like
 * credentials are replaced by a placeholder (see `importVariable`).
 */
export function importHerokuAppJson(
    text: string,
    options: ConfigImportOptions = {}
): ConfigImportDraft {
    const parsed = readJson(text)
    if (!isRecord(parsed)) {
        sourceError([
            {
                path: '$',
                message: 'a Heroku app.json must be a JSON object',
            },
        ])
    }
    return mapHerokuAppJson(parsed, options)
}
