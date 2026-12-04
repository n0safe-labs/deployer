import type { ConfigImportNeedsValue, ConfigImportWarning } from './types'

/**
 * Accumulates warnings and needs-value entries in source traversal order.
 * Ordering is deliberately stable: top-level fields first, then applications /
 * databases / services in the order the source lists them, then their fields in
 * the order this package reads them. No sorting hides that relationship.
 */
export class ImportContext {
    readonly warnings: ConfigImportWarning[] = []
    readonly needsValue: ConfigImportNeedsValue[] = []

    warn(code: string, path: string, message: string): void {
        this.warnings.push({ code, path, message })
    }

    warnUnsupported(
        code: string,
        path: string,
        what: string,
        todo: string
    ): void {
        this.warn(
            code,
            path,
            `${what} is not represented by deployer.yaml; TODO: ${todo}`
        )
    }

    needValue(input: ConfigImportNeedsValue): void {
        this.needsValue.push(input)
    }
}

function numberOrString(left: string | number, right: string | number): number {
    if (typeof left === 'number' && typeof right === 'number') {
        return left - right
    }
    return String(left).localeCompare(String(right))
}

/**
 * Sort warnings by source path, then code, so two imports of the same bytes
 * produce the same table regardless of object key insertion order.
 *
 * This is exported for consumers that merge warnings from more than one
 * document; the importers themselves already emit deterministic order.
 */
export function sortImportWarnings(
    warnings: readonly ConfigImportWarning[]
): ConfigImportWarning[] {
    return [...warnings].sort((left, right) => {
        const pathOrder = left.path.localeCompare(right.path, 'en', {
            numeric: true,
        })
        if (pathOrder !== 0) return pathOrder
        const codeOrder = left.code.localeCompare(right.code)
        if (codeOrder !== 0) return codeOrder
        return numberOrString(left.message, right.message)
    })
}

/** A compact table the CLI and server-side callers can print as plain text. */
export function renderImportWarnings(
    warnings: readonly ConfigImportWarning[]
): string {
    if (warnings.length === 0) return 'No warnings.'
    const pathWidth = Math.max(
        4,
        ...warnings.map((warning) => warning.path.length)
    )
    const codeWidth = Math.max(
        4,
        ...warnings.map((warning) => warning.code.length)
    )
    const header = `${'PATH'.padEnd(pathWidth)}  ${'CODE'.padEnd(codeWidth)}  MESSAGE`
    const rows = warnings.map(
        (warning) =>
            `${warning.path.padEnd(pathWidth)}  ${warning.code.padEnd(codeWidth)}  ${warning.message}`
    )
    return [header, '-'.repeat(header.length), ...rows].join('\n')
}

export function renderNeedsValue(
    needsValue: readonly ConfigImportNeedsValue[]
): string {
    if (needsValue.length === 0) return 'No values need to be supplied.'
    return needsValue
        .map(
            (entry) =>
                `${entry.path} (${entry.service}.${entry.key}): ${entry.reason}`
        )
        .join('\n')
}
