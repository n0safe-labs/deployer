import type { DeployerConfig } from '../schema'

/** The bounded set of external sources this package can read today. */
export const CONFIG_IMPORT_SOURCES = [
    'compose',
    'coolify',
    'dokploy',
    'heroku',
    'render',
    'vercel',
    'fly',
] as const
export type ConfigImportSource = (typeof CONFIG_IMPORT_SOURCES)[number]

/**
 * A source path (not a path in the generated file) and what the importer did
 * with it. `path` uses the same dotted/indexed notation as the declarative
 * config errors: `services.web.ports[0]`, `applications[2].env`, `$`.
 */
export type ConfigImportWarning = {
    readonly code: string
    readonly path: string
    readonly message: string
}

/**
 * An environment variable whose value could not be imported safely. The
 * generated file contains {@link IMPORT_VALUE_PLACEHOLDER} instead; a human
 * must provide the value in the platform (or in a later config format that can
 * reference secrets).
 */
export type ConfigImportNeedsValue = {
    readonly service: string
    /** The environment variable key the value belongs to. */
    readonly key: string
    /** Source path of the value that was replaced. */
    readonly path: string
    readonly secret: boolean
    readonly reason: string
}

/** One issue that made the whole source unreadable or structurally invalid. */
export type ConfigImportIssue = {
    readonly path: string
    readonly message: string
    readonly line?: number
    readonly column?: number
}

/**
 * Invalid input (bad YAML/JSON, wrong document shape). Unsupported *fields*
 * are warnings, not errors; this class is reserved for input that cannot be
 * interpreted at all.
 */
export class ConfigImportError extends Error {
    readonly source: ConfigImportSource
    readonly issues: readonly ConfigImportIssue[]

    constructor(
        source: ConfigImportSource,
        issues: readonly ConfigImportIssue[]
    ) {
        super(
            issues.length === 1
                ? `cannot import ${source}: ${issues[0]?.path ?? '$'}: ${issues[0]?.message ?? 'invalid input'}`
                : `cannot import ${source}: ${String(issues.length)} problems (${issues
                      .map((issue) => `${issue.path}: ${issue.message}`)
                      .join('; ')})`
        )
        this.name = 'ConfigImportError'
        this.source = source
        this.issues = issues
    }
}

export type ConfigImportOptions = {
    /** Project that receives the imported services. Defaults to the source name. */
    readonly projectName?: string
    /** Group that receives the imported services. Defaults to the compose project name. */
    readonly groupName?: string
    /**
     * A git repository for formats that do not carry one (`vercel.json`, a
     * Render blueprint without `repo`, a Fly file without a build image). The
     * importer never invents a repository; without this it warns and skips.
     */
    readonly repository?: string
}

/** The importer output before the YAML rendering step. */
export type ConfigImportDraft = {
    readonly config: DeployerConfig
    readonly warnings: ConfigImportWarning[]
    readonly needsValue: ConfigImportNeedsValue[]
}

export type ConfigImportResult = ConfigImportDraft & {
    readonly source: ConfigImportSource
    /** Canonical YAML for the generated config, validated by `parseDeployerConfig`. */
    readonly yaml: string
}
