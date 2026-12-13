import { parse as parseYaml, YAMLParseError } from 'yaml'

import type { DeclarativeDiagnostic } from './diagnostics'

export type DeclarativeYamlResult = {
    /**
     * The parsed document, or null when parsing failed or the file was empty.
     * `null` is deliberate: a caller must branch on `diagnostics` before using
     * the value, not on a thrown error.
     */
    readonly value: unknown
    readonly diagnostics: DeclarativeDiagnostic[]
}

function emptyDocumentDiagnostic(): DeclarativeDiagnostic {
    return {
        path: '$',
        code: 'empty_document',
        message: 'the file is empty; expected a deployer.yaml document',
        severity: 'error',
    }
}

/**
 * Parse a declarative YAML document without ever throwing.
 *
 * A syntax failure returns one `yaml_syntax` diagnostic at `$`; an empty (or
 * comments-only) file returns one `empty_document` diagnostic. Validation is
 * the caller's next step, so schema problems keep their own precise paths.
 */
export function parseDeclarativeYaml(
    source: string
): DeclarativeYamlResult {
    if (source.trim() === '') {
        return { value: null, diagnostics: [emptyDocumentDiagnostic()] }
    }

    let value: unknown
    try {
        value = parseYaml(source, { prettyErrors: true, strict: true })
    } catch (error: unknown) {
        if (error instanceof YAMLParseError) {
            return {
                value: null,
                diagnostics: [
                    {
                        path: '$',
                        code: 'yaml_syntax',
                        message: error.message,
                        severity: 'error',
                    },
                ],
            }
        }
        return {
            value: null,
            diagnostics: [
                {
                    path: '$',
                    code: 'yaml_syntax',
                    message:
                        error instanceof Error
                            ? error.message
                            : 'the file is not valid YAML',
                    severity: 'error',
                },
            ],
        }
    }

    if (value === null || value === undefined) {
        return { value: null, diagnostics: [emptyDocumentDiagnostic()] }
    }

    return { value, diagnostics: [] }
}
