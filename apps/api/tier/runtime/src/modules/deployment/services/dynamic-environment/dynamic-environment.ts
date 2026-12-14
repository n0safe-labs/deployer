import { RuntimeInvalid } from '../../../../core/runtime.errors'

/** One `environment_variables` row, narrowed to what the runtime needs. */
export type DynamicEnvironmentRow = {
    key: string
    value: string
    serviceId: string | null
    isDynamic: boolean
    template: string | null
    resolutionStatus: 'pending' | 'resolved' | 'failed' | null
    resolvedValue: string | null
    resolutionError: string | null
}

/**
 * Turn stored rows into the map a workload starts with.
 *
 * The project tier OWNS resolution: it expands a dynamic row's template against the
 * same (service, environment) scope, persists the outcome (`resolution_status`,
 * `resolved_value`, `resolution_error`), and leaves deploy-time builtins such as
 * `${deployer.PUBLIC_URL}` for the runtime's existing builtin pass. The runtime only
 * CONSUMES that decision — re-interpreting a template here would resolve it against a
 * different scope than the one the operator saw, with different values.
 *
 * So a dynamic row that is not resolved refuses the deployment. Substituting the
 * blank `value` would start a workload with a missing credential, and passing the
 * unexpanded template would hand a token to a container that cannot resolve it; both
 * failures are silent until runtime, far from the Variables tab that caused them. The
 * refusal names the variable and the stored cause so the screen can point at the row
 * to fix. A resolved value is passed through verbatim: it may legitimately still hold
 * a deploy-time builtin, which `resolveBuiltinVariables` completes and fails closed on.
 *
 * Rows arrive ordered by key. A later row wins a duplicate key, which is how a
 * service's own row shadows the environment layer (the query orders the environment
 * layer first). The result is a plain, insertion-ordered object.
 */
export function dynamicEnvironmentValues(
    rows: readonly DynamicEnvironmentRow[]
): Record<string, string> {
    const values: Record<string, string> = {}
    for (const row of rows) {
        values[row.key] = row.isDynamic ? resolvedDynamicValue(row) : row.value
    }
    return values
}

/**
 * The persisted value of a dynamic row, or a typed refusal naming the row.
 * A non-dynamic row never reaches here: its stored `value` is already the value.
 */
function resolvedDynamicValue(row: DynamicEnvironmentRow): string {
    const resolvedValue = row.resolvedValue
    if (row.resolutionStatus !== 'resolved' || resolvedValue === null) {
        throw new RuntimeInvalid({ reason: unresolvedReason(row) })
    }
    return resolvedValue
}

/** The operator-facing sentence for a dynamic row that has no usable value. */
function unresolvedReason(row: DynamicEnvironmentRow): string {
    // `pending` is the editor-side state: the row was saved and its references are
    // legal, but the deploy graph has not resolved them yet. It has its own sentence
    // so the screen can say why this deployment refused instead of implying the user
    // saved something broken.
    if (row.resolutionStatus === 'pending') {
        return `Environment variable '${row.key}' is dynamic and its references were not resolved for this deployment (a dependency reference is resolved by the deploy graph); open the service's Variables tab to see its status`
    }
    const error = row.resolutionError
    if (error !== null && error.trim() !== '') {
        return `Environment variable '${row.key}' is dynamic and could not be resolved: ${error}`
    }
    return `Environment variable '${row.key}' is dynamic and has not been resolved yet; open the service's Variables tab and fix its references`
}
