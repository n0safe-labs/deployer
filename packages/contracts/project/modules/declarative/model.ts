import { createHash } from 'node:crypto'

import type { DeclarativeDiagnostic } from './diagnostics'
import type { MatrixScope, MatrixValueType } from './schemas'

/**
 * Pure declarative helpers.
 *
 * Nothing here touches a database, a clock or randomness: the server and the
 * CLI call the same functions, so a plan shown by one matches the plan the
 * other would enforce. Secret values enter only through `hashSecretValue` /
 * `matrixDiff`, and only a SHA-256 leaves.
 */

const SECRET_PREFIX = 'secret://'
/**
 * The manifest reference grammar: ONE lowercase segment. `secret://provider/key`
 * is deliberately not a match — multi-segment refs belong to external secret
 * providers, not to the project registry.
 */
const SECRET_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/

export type ParsedSecretReference = { name: string }

export function parseSecretReference(
    value: unknown
): ParsedSecretReference | null {
    if (typeof value !== 'string' || !value.startsWith(SECRET_PREFIX)) {
        return null
    }
    const name = value.slice(SECRET_PREFIX.length)
    if (!SECRET_NAME.test(name)) return null
    return { name }
}

export type CollectedSecretReference = { name: string; usedBy: string[] }

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function compareText(left: string, right: string): number {
    if (left < right) return -1
    if (left > right) return 1
    return 0
}

/**
 * Scan `services[].env` for `secret://<name>` string values.
 *
 * Only a plain string is a reference: `{ ref: ... }` and `{ sync: false }` are
 * resolved elsewhere. The result is sorted by name and `usedBy` is deduplicated
 * in service order, so two runs over the same document produce the same list.
 */
export function collectSecretReferences(
    document: unknown
): CollectedSecretReference[] {
    if (!isRecord(document) || !Array.isArray(document.services)) return []

    const byName = new Map<string, string[]>()
    for (const [index, service] of document.services.entries()) {
        if (!isRecord(service)) continue
        const serviceName =
            typeof service.name === 'string' && service.name !== ''
                ? service.name
                : `services[${String(index)}]`
        if (!isRecord(service.env)) continue
        for (const entry of Object.values(service.env)) {
            if (typeof entry !== 'string') continue
            const parsed = parseSecretReference(entry)
            if (parsed === null) continue
            const usedBy = byName.get(parsed.name) ?? []
            if (!usedBy.includes(serviceName)) usedBy.push(serviceName)
            byName.set(parsed.name, usedBy)
        }
    }

    return [...byName.entries()]
        .sort(([left], [right]) => compareText(left, right))
        .map(([name, usedBy]) => ({ name, usedBy }))
}

/** SHA-256 of a value, hex. One-way: the value cannot be recovered from it. */
export function hashSecretValue(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex')
}

/** The facts `validateMatrixRows` needs from an existing cell. */
export type MatrixValidationCell = {
    readonly key: string
    readonly present: boolean
    readonly hasValue: boolean
    /** The current plaintext value; never passed for a secret cell. */
    readonly value?: string | null
}

export type MatrixRowShape = {
    readonly key: string
    readonly scope?: MatrixScope
    readonly required?: boolean
    readonly valueType?: MatrixValueType
    readonly allowedValues?: readonly string[]
    readonly secretRef?: string | null
    readonly value?: string | null
    readonly isSecret?: boolean
    readonly description?: string | null
}

function diagnostic(
    path: string,
    code: string,
    message: string
): DeclarativeDiagnostic {
    return { path, code, message, severity: 'error' }
}

function isUrl(value: string): boolean {
    try {
        const url = new URL(value)
        return url.protocol === 'http:' || url.protocol === 'https:'
    } catch {
        return false
    }
}

function isValidValueType(value: string, type: MatrixValueType): boolean {
    if (type === 'number') return value.trim() !== '' && Number.isFinite(Number(value))
    if (type === 'boolean') return value === 'true' || value === 'false'
    if (type === 'url') return isUrl(value)
    return true
}

/**
 * Diagnostics for a set of desired matrix rows.
 *
 * `cells` (optional) are the CURRENT cells for one environment. When supplied,
 * a required row whose cell is absent/empty is reported, and the current value
 * is type-checked too. A secret reference suppresses type/allowed-value checks:
 * the value is not visible to this function.
 */
export function validateMatrixRows(
    rows: readonly MatrixRowShape[],
    cells: readonly MatrixValidationCell[] = []
): DeclarativeDiagnostic[] {
    const diagnostics: DeclarativeDiagnostic[] = []
    const seen = new Set<string>()

    for (const [index, row] of rows.entries()) {
        const path = `rows[${String(index)}]`
        if (seen.has(row.key)) {
            diagnostics.push(
                diagnostic(
                    `${path}.key`,
                    'matrix_duplicate_key',
                    `Duplicate key "${row.key}".`
                )
            )
        }
        seen.add(row.key)

        const cell = cells.find((candidate) => candidate.key === row.key)
        const secret = parseSecretReference(row.secretRef)
        const inlineValue =
            typeof row.value === 'string' && row.value !== '' ? row.value : null
        const storedValue =
            cell?.hasValue === true && typeof cell.value === 'string'
                ? cell.value
                : null
        const effectiveValue = secret === null ? (inlineValue ?? storedValue) : null

        if (
            row.required === true &&
            inlineValue === null &&
            cell?.hasValue !== true &&
            secret === null
        ) {
            diagnostics.push(
                diagnostic(
                    `${path}.required`,
                    'matrix_required_missing',
                    `"${row.key}" is required but this environment has no value.`
                )
            )
        }

        if (effectiveValue !== null) {
            if (!isValidValueType(effectiveValue, row.valueType ?? 'string')) {
                diagnostics.push(
                    diagnostic(
                        `${path}.value`,
                        'matrix_type_invalid',
                        `"${row.key}" must be a valid ${row.valueType ?? 'string'} value.`
                    )
                )
            }
            const allowed = row.allowedValues ?? []
            if (allowed.length > 0 && !allowed.includes(effectiveValue)) {
                diagnostics.push(
                    diagnostic(
                        `${path}.value`,
                        'matrix_allowed_value',
                        `"${row.key}" must be one of: ${allowed.join(', ')}.`
                    )
                )
            }
        }

        if (row.secretRef !== undefined && row.secretRef !== null) {
            if (parseSecretReference(row.secretRef) === null) {
                diagnostics.push(
                    diagnostic(
                        `${path}.secretRef`,
                        'secret_reference_invalid',
                        'A secret reference must be exactly secret://<name> (one lowercase segment).'
                    )
                )
            }
        } else if (row.isSecret === true && inlineValue === null) {
            diagnostics.push(
                diagnostic(
                    `${path}.secretRef`,
                    'secret_reference_missing',
                    `"${row.key}" is secret but has neither a secret:// reference nor a value.`
                )
            )
        }
    }

    return diagnostics
}

export type MatrixDiffAction =
    | 'create'
    | 'update'
    | 'no-op'
    | 'delete-candidate'

export type MatrixDiffEntry = {
    readonly key: string
    readonly action: MatrixDiffAction
    /** Field NAMES only; never a value. */
    readonly fields: string[]
}

export type MatrixCurrentRow = {
    readonly key: string
    readonly scope?: MatrixScope
    readonly required?: boolean
    readonly valueType?: MatrixValueType
    readonly allowedValues?: readonly string[]
    readonly secretRef?: string | null
    readonly description?: string | null
    /** SHA-256 of the current plaintext value, when the caller read it. */
    readonly valueHash?: string | null
    readonly present?: boolean
    readonly hasValue?: boolean
}

function sameStringSet(
    left: readonly string[],
    right: readonly string[]
): boolean {
    if (left.length !== right.length) return false
    const a = [...left].sort(compareText)
    const b = [...right].sort(compareText)
    return a.every((value, index) => value === b[index])
}

const BASE_FIELDS = [
    'scope',
    'required',
    'valueType',
    'allowedValues',
] as const

function declaredFieldNames(row: MatrixRowShape): string[] {
    return [
        ...BASE_FIELDS,
        ...(row.secretRef === undefined || row.secretRef === null
            ? []
            : ['secretRef']),
        ...(row.description === undefined || row.description === null
            ? []
            : ['description']),
        ...(row.value === undefined || row.value === null || row.value === ''
            ? []
            : ['value']),
    ]
}

/**
 * Field-name diff between the desired rows and the stored ones.
 *
 * Keys absent from the desired set are DELETE CANDIDATES: apply never deletes a
 * matrix row, exactly like the manifest planner. A plaintext `value` is compared
 * by hash when the caller provides `valueHash`; the value never enters the
 * result.
 */
export function matrixDiff(
    desiredRows: readonly MatrixRowShape[],
    currentRows: readonly MatrixCurrentRow[]
): MatrixDiffEntry[] {
    const currentByKey = new Map(
        currentRows.map((row) => [row.key, row] as const)
    )
    const entries: MatrixDiffEntry[] = []
    const desiredKeys = new Set<string>()

    for (const row of desiredRows) {
        desiredKeys.add(row.key)
        const current = currentByKey.get(row.key)
        if (current === undefined) {
            entries.push({
                key: row.key,
                action: 'create',
                fields: declaredFieldNames(row),
            })
            continue
        }

        const fields: string[] = []
        if ((row.scope ?? 'runtime') !== (current.scope ?? 'runtime')) {
            fields.push('scope')
        }
        if ((row.required ?? false) !== (current.required ?? false)) {
            fields.push('required')
        }
        if ((row.valueType ?? 'string') !== (current.valueType ?? 'string')) {
            fields.push('valueType')
        }
        if (
            !sameStringSet(
                row.allowedValues ?? [],
                current.allowedValues ?? []
            )
        ) {
            fields.push('allowedValues')
        }
        if ((row.secretRef ?? null) !== (current.secretRef ?? null)) {
            fields.push('secretRef')
        }
        if (
            row.description !== undefined &&
            row.description !== (current.description ?? null)
        ) {
            fields.push('description')
        }
        if (
            typeof row.value === 'string' &&
            row.value !== '' &&
            current.valueHash !== undefined &&
            (current.valueHash === null ||
                hashSecretValue(row.value) !== current.valueHash)
        ) {
            fields.push('value')
        }

        entries.push({
            key: row.key,
            action: fields.length === 0 ? 'no-op' : 'update',
            fields,
        })
    }

    for (const current of [...currentRows].sort((left, right) =>
        compareText(left.key, right.key)
    )) {
        if (desiredKeys.has(current.key)) continue
        entries.push({ key: current.key, action: 'delete-candidate', fields: [] })
    }

    return entries
}

export type MatrixHashCell = {
    readonly environmentId: string
    readonly present: boolean
    readonly hasValue: boolean
    readonly hash?: string | null
    readonly scope: MatrixScope
    readonly required: boolean
    readonly valueType: MatrixValueType
    readonly allowedValues?: readonly string[]
    readonly secretRef?: string | null
}

export type MatrixHashRow = {
    readonly key: string
    readonly cells: readonly MatrixHashCell[]
}

/**
 * Stable hash of the matrix's SHAPE.
 *
 * Sorted by key and then by environment id; includes presence, value hash,
 * scope, required, value type, allowed values and the secret reference. It
 * never includes a plaintext `value` — a hidden write cannot be detected from
 * this hash, which is why a save also carries the preview's `expectedHash`.
 */
export function matrixHash(viewRows: readonly MatrixHashRow[]): string {
    const canonical = [...viewRows]
        .sort((left, right) => compareText(left.key, right.key))
        .map((row) => ({
            key: row.key,
            cells: [...row.cells]
                .sort((left, right) =>
                    compareText(left.environmentId, right.environmentId)
                )
                .map((cell) => ({
                    environmentId: cell.environmentId,
                    present: cell.present,
                    hasValue: cell.hasValue,
                    hash: cell.hash ?? null,
                    scope: cell.scope,
                    required: cell.required,
                    valueType: cell.valueType,
                    allowedValues: [...(cell.allowedValues ?? [])].sort(
                        compareText
                    ),
                    secretRef: cell.secretRef ?? null,
                })),
        }))

    return createHash('sha256')
        .update(JSON.stringify(canonical), 'utf8')
        .digest('hex')
}
