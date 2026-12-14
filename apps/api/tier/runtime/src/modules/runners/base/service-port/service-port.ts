import type { RuntimeExecutionInput } from '../../runtime-runner.interface'

/**
 * The container port a non-Docker runner publishes as its Service/route port.
 *
 * The saved service port reaches the runner as the probe port (the resolver uses
 * "dedicated probe port, else service port"), with port mappings as the fallback.
 * Null means the service never declared one: a URL route target would have no
 * backend port, so the caller fails with an actionable message instead of
 * inventing one.
 */
export function resolveServicePort(
    input: Pick<
        RuntimeExecutionInput,
        'healthCheck' | 'deployment' | 'runtimeRunnerOptions'
    >
): number | null {
    const candidates = [
        // The saved service port wins: a dedicated probe port is not the port
        // Traefik should dial.
        input.deployment.servicePort ?? null,
        input.deployment.portMappings?.[0]?.containerPort ?? null,
        input.runtimeRunnerOptions?.portMappings?.[0]?.containerPort ?? null,
        // Last resort for callers that did not carry the saved port (the probe
        // port falls back to the service port when no dedicated one is saved).
        input.healthCheck?.port ?? null,
    ]
    for (const candidate of candidates) {
        if (
            typeof candidate === 'number' &&
            Number.isInteger(candidate) &&
            candidate > 0 &&
            candidate <= 65_535
        ) {
            return candidate
        }
    }
    return null
}
