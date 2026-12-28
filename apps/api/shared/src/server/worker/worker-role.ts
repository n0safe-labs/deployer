export const WORKER_SCOPES = [
    'execution',
    'delivery',
    'maintenance',
    'reconciliation',
] as const

export type WorkerScope = (typeof WORKER_SCOPES)[number]

export type WorkerProcessRole = 'api' | 'worker'

/** Whether a string names one of the worker scopes a tier process can serve. */
export function isWorkerScope(value: unknown): value is WorkerScope {
    return (
        typeof value === 'string' &&
        (WORKER_SCOPES as readonly string[]).includes(value)
    )
}

/**
 * Whether the process holds the worker role for `scope`, regardless of run mode.
 *
 * `WORKER_RUN_ONCE=1` turns the process into a one-shot queue drain: it still
 * registers the worker runtime for its job definitions, but domain background
 * loops must NOT start. `isWorkerProcess` therefore returns false in that mode;
 * provider registration uses this lower-level role check directly.
 */
export function isWorkerRole(
    scope: WorkerScope,
    env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
    return (
        env.DEPLOYER_PROCESS_ROLE === 'worker' &&
        env.DEPLOYER_WORKER_SCOPE === scope
    )
}

/**
 * Whether this process should run the long-lived worker loops for `scope`.
 *
 * A process is either the API or a worker: the role must be exactly `worker`, the scope must match,
 * and one-shot mode (`WORKER_RUN_ONCE=1`) must be off. Any other value — including unset — keeps
 * the process in API mode.
 */
export function isWorkerProcess(
    scope: WorkerScope,
    env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
    return isWorkerRole(scope, env) && env.WORKER_RUN_ONCE !== '1'
}

/** The process role and, for a valid worker configuration, the scope it serves. */
export function workerRole(
    env: Readonly<Record<string, string | undefined>> = process.env
): { readonly role: WorkerProcessRole; readonly scope: WorkerScope | null } {
    if (env.DEPLOYER_PROCESS_ROLE !== 'worker') {
        return { role: 'api', scope: null }
    }
    const scope = env.DEPLOYER_WORKER_SCOPE
    return { role: 'worker', scope: isWorkerScope(scope) ? scope : null }
}
