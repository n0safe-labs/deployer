import { parse as parseYaml, YAMLParseError } from 'yaml'

import {
    DEPLOYER_CONFIG_API_VERSION,
    DEPLOYER_CONFIG_KIND,
    deployerConfigSchema,
    type DeployerConfig,
} from './schema'

import type z from 'zod/v4'

export type ConfigIssue = {
    /** Dotted/bracketed path into the YAML document. `$` is the document. */
    readonly path: string
    readonly message: string
    readonly line?: number
    readonly column?: number
}

/**
 * A YAML or schema failure with every problem and its path. CLI commands print
 * these as-is; no error is reduced to a bare "invalid config".
 */
export class ConfigValidationError extends Error {
    readonly issues: readonly ConfigIssue[]

    constructor(issues: readonly ConfigIssue[]) {
        super(
            issues.length === 0
                ? 'invalid deployer configuration'
                : `invalid deployer configuration: ${issues
                      .map((issue) => `${issue.path}: ${issue.message}`)
                      .join('; ')}`
        )
        this.name = 'ConfigValidationError'
        this.issues = issues
    }
}

export function formatConfigPath(path: readonly PropertyKey[]): string {
    let out = ''
    for (const part of path) {
        if (typeof part === 'number') {
            out += `[${String(part)}]`
            continue
        }
        out = out === '' ? String(part) : `${out}.${String(part)}`
    }
    return out === '' ? '$' : out
}

function zodIssues(error: z.ZodError): ConfigIssue[] {
    return error.issues.map((issue) => ({
        path: formatConfigPath(issue.path),
        message: issue.message,
    }))
}

/** Validate an already-parsed value. Throws {@link ConfigValidationError}. */
export function validateDeployerConfig(value: unknown): DeployerConfig {
    const parsed = deployerConfigSchema.safeParse(value)
    if (!parsed.success)
        throw new ConfigValidationError(zodIssues(parsed.error))
    return parsed.data
}

/**
 * Parse `deployer.yaml`.
 *
 * Syntax failures carry the YAML line/column; schema failures carry the field
 * path. Unknown fields are failures because every object in the schema is
 * strict, so adding a field the platform cannot apply is never silent.
 */
export function parseDeployerConfig(source: string): DeployerConfig {
    let value: unknown
    try {
        value = parseYaml(source, {
            prettyErrors: true,
            strict: true,
        })
    } catch (error: unknown) {
        if (error instanceof YAMLParseError) {
            const start = error.linePos?.[0]
            throw new ConfigValidationError([
                {
                    path: '$',
                    message: error.message,
                    ...(start === undefined
                        ? {}
                        : { line: start.line, column: start.col }),
                },
            ])
        }
        throw new ConfigValidationError([
            {
                path: '$',
                message:
                    error instanceof Error
                        ? error.message
                        : 'the file is not valid YAML',
            },
        ])
    }

    if (value === null || value === undefined) {
        throw new ConfigValidationError([
            {
                path: '$',
                message: `the file is empty; expected apiVersion ${DEPLOYER_CONFIG_API_VERSION} and kind ${DEPLOYER_CONFIG_KIND}`,
            },
        ])
    }

    return validateDeployerConfig(value)
}

export function formatConfigIssues(issues: readonly ConfigIssue[]): string {
    return issues
        .map((issue) => {
            const location =
                issue.line === undefined
                    ? issue.path
                    : `${issue.path} (line ${String(issue.line)}, column ${String(issue.column ?? 1)})`
            return `${location}: ${issue.message}`
        })
        .join('\n')
}
