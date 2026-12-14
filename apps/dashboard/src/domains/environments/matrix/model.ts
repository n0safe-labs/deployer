import type {
    EnvironmentMatrixCell,
    EnvironmentMatrixReplicaBounds,
    EnvironmentMatrixRow,
    EnvironmentMatrixView,
} from '@deployer/bff-contracts/modules/environments-matrix'

export type {
    EnvironmentMatrixCell,
    EnvironmentMatrixClearOverrideInput,
    EnvironmentMatrixEnvironment,
    EnvironmentMatrixKind,
    EnvironmentMatrixReplicaBounds,
    EnvironmentMatrixRow,
    EnvironmentMatrixSetDefaultInput,
    EnvironmentMatrixSetOverrideInput,
    EnvironmentMatrixValue,
    EnvironmentMatrixView,
} from '@deployer/bff-contracts/modules/environments-matrix'

/** What a secret cell shows instead of its value — the wire mask itself. */
export const MATRIX_SECRET_MASK = '***'

/** Empty effective/default displays, as the dashboard renders absence. */
export const MATRIX_EMPTY_DISPLAY = '—'

/** The row key replica bounds are addressed by in every write body. */
export const MATRIX_REPLICAS_KEY = 'replicas'

/** A cell is masked when the server withheld its value behind the mask. */
export function isMaskedCell(cell: EnvironmentMatrixCell): boolean {
    return cell.value === null && cell.effectiveDisplay === MATRIX_SECRET_MASK
}

/** The explicit inheritance statement every cell carries. */
export function inheritLabel(
    cell: EnvironmentMatrixCell
): 'Inherit' | 'Override' {
    return cell.inherited ? 'Inherit' : 'Override'
}

/**
 * What a cell displays: the server's effective value, the mask for a
 * secret, or the empty placeholder when neither default nor override
 * exists. The display is the server's own computation — this only
 * substitutes the placeholder and never re-derives an effective value.
 */
export function cellDisplay(cell: EnvironmentMatrixCell): string {
    if (cell.effectiveDisplay === '') return MATRIX_EMPTY_DISPLAY
    return cell.effectiveDisplay
}

/** What the default column displays for one row. */
export function defaultDisplay(row: EnvironmentMatrixRow): string {
    return row.defaultDisplay === '' ? MATRIX_EMPTY_DISPLAY : row.defaultDisplay
}

export interface MatrixRowGroup {
    kind: EnvironmentMatrixRow['kind']
    heading: string
    rows: EnvironmentMatrixRow[]
}

/**
 * Rows grouped for rendering: variables first (sorted by key), then the
 * single replicas row. The server already sorts; grouping here fixes only
 * the axis order so the table never reshuffles within a group.
 */
export function groupMatrixRows(view: EnvironmentMatrixView): MatrixRowGroup[] {
    const variables = view.rows
        .filter((row) => row.kind === 'variable')
        .sort((a, b) => a.key.localeCompare(b.key))
    const replicas = view.rows.filter((row) => row.kind === 'replicas')
    const groups: MatrixRowGroup[] = []
    if (variables.length > 0) {
        groups.push({ kind: 'variable', heading: 'Variables', rows: variables })
    }
    if (replicas.length > 0) {
        groups.push({
            kind: 'replicas',
            heading: 'Replica bounds',
            rows: replicas,
        })
    }
    return groups
}

/** `"min..max"`, the display grammar the server uses for replica bounds. */
export function formatReplicaBounds(
    bounds: EnvironmentMatrixReplicaBounds
): string {
    return `${String(bounds.min)}..${String(bounds.max)}`
}

/**
 * Parse a `"min..max"` (or single `"n"`) bounds draft, or null when the
 * text is not that grammar. Range validity is {@link isValidReplicaBounds}.
 */
export function parseReplicaBounds(
    text: string
): EnvironmentMatrixReplicaBounds | null {
    const trimmed = text.trim()
    const range = /^(\d+)\s*\.\.\s*(\d+)$/.exec(trimmed)
    if (range) {
        return { min: Number(range[1]), max: Number(range[2]) }
    }
    if (/^\d+$/.test(trimmed)) {
        const count = Number(trimmed)
        return { min: count, max: count }
    }
    return null
}

/** The service's replica rule, mirrored for the form: `0 <= min <= max <= 100`. */
export function isValidReplicaBounds(
    bounds: EnvironmentMatrixReplicaBounds
): boolean {
    return (
        Number.isInteger(bounds.min) &&
        Number.isInteger(bounds.max) &&
        bounds.min >= 0 &&
        bounds.max >= 0 &&
        bounds.min <= 100 &&
        bounds.max <= 100 &&
        bounds.max >= bounds.min
    )
}

/** The POSIX-style environment-variable key grammar the service enforces. */
export function isValidVariableKey(key: string): boolean {
    return (
        key.length >= 1 &&
        key.length <= 256 &&
        /^[A-Za-z_][A-Za-z0-9_]*$/.test(key)
    )
}

export interface MatrixCellLookup {
    row: EnvironmentMatrixRow
    cell: EnvironmentMatrixCell
}

/** One row's cell for one environment, or null when the view omits it. */
export function findCell(
    view: EnvironmentMatrixView,
    key: string,
    environmentId: string
): MatrixCellLookup | null {
    const row = view.rows.find((candidate) => candidate.key === key)
    const cell = row?.cells.find(
        (candidate) => candidate.environmentId === environmentId
    )
    return row && cell ? { row, cell } : null
}
