/**
 * `.env` export (AUDIT P0-8 D5).
 *
 * Never derives the set itself: the caller passes exactly the rows it means to
 * export (the visible, search-filtered set). Secrets are decided by the caller's
 * policy predicate and always render as an empty value behind a comment, so an
 * export can never become a second way around the mask.
 */

import { serializeEnvFile } from '@/app/dashboard/projects/_utils/env-file'

import { exportFilename, exportHeader, type ExportFilters } from './csv'

export interface EnvExportRow {
    key: string
    value: string
}

export interface EnvExportOptions {
    /** Which keys must never carry a value. */
    isSecret: (key: string) => boolean
    /** Route or surface the rows came from. */
    route: string
    /** Filename base without date or extension, e.g. `service-env-<project>-<env>`. */
    filename: string
    filters?: ExportFilters
    notes?: readonly string[]
    generated?: Date
}

export interface EnvExport {
    text: string
    filename: string
    /** Variables written. */
    rows: number
    /** Variables written with an omitted value. */
    secrets: number
}

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

export function exportEnvRows(
    rows: readonly EnvExportRow[],
    options: EnvExportOptions
): EnvExport {
    const generated = options.generated ?? new Date()
    // Keys come from an editable form: an invalid or empty key is not writable
    // to a `.env` file, so it is left out instead of emitted malformed.
    const written = rows.filter((row) => KEY_RE.test(row.key.trim()))
    const secretKeys = written
        .filter((row) => options.isSecret(row.key))
        .map((row) => row.key)

    const body = written.map(({ key, value }) =>
        options.isSecret(key)
            ? `# ${key} is secret; its value is omitted from this export\n${key}=`
            : serializeEnvFile([{ key, value }])
    )

    const text = [
        exportHeader({
            route: options.route,
            filters: options.filters,
            rows: written.length,
            generated,
            notes: [
                ...(secretKeys.length > 0
                    ? [
                          `${String(secretKeys.length)} secret value(s) omitted: ${secretKeys.join(', ')}`,
                      ]
                    : []),
                ...(options.notes ?? []),
            ],
        }),
        ...body,
    ].join('\n')

    return {
        text: `${text}\n`,
        filename: exportFilename(options.filename, {
            filters: options.filters,
            generated,
            extension: 'env',
        }),
        rows: written.length,
        secrets: secretKeys.length,
    }
}
