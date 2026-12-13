import { formatConfigPath, type ConfigIssue } from '../parse'

import type z from 'zod/v4'

/**
 * A typed diagnostic on the declarative CLI surface.
 *
 * It mirrors the server contract's shape (`path`, `code`, `message`,
 * `severity`) without importing `@deployer/project-contracts`: this package has
 * no dependency on the contract packages, and the CLI must keep working if the
 * server moves.
 */
export type DeclarativeDiagnosticSeverity = 'error' | 'warning' | 'info'

export type DeclarativeDiagnostic = {
    /** Dotted/bracketed path into the document. `$` is the document itself. */
    readonly path: string
    /** Stable, machine-readable, e.g. `yaml_syntax` or `invalid_type`. */
    readonly code: string
    readonly message: string
    readonly severity: DeclarativeDiagnosticSeverity
}

/** Map the parser's path/message issues onto diagnostics. */
export function fromConfigIssues(
    issues: readonly ConfigIssue[]
): DeclarativeDiagnostic[] {
    return issues.map((issue) => ({
        path: issue.path,
        code: 'config_invalid',
        message: issue.message,
        severity: 'error',
    }))
}

/**
 * Map a Zod v4 error onto diagnostics.
 *
 * `issue.code` is used verbatim (`invalid_type`, `unrecognized_keys`, `custom`,
 * …) so a CLI can group failures without parsing the message.
 */
export function fromZodError(error: z.ZodError): DeclarativeDiagnostic[] {
    return error.issues.map((issue) => ({
        path: formatConfigPath(issue.path),
        code: issue.code,
        message: issue.message,
        severity: 'error',
    }))
}

/** One line for a terminal: path, message, and the stable code. */
export function formatDeclarativeDiagnostic(
    diagnostic: DeclarativeDiagnostic
): string {
    return `${diagnostic.path}: ${diagnostic.message} [${diagnostic.code}]`
}
