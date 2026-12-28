import { Effect } from 'effect'

import { UnixAuthError } from '@deployer/effect-unix'
import type {
    UnixAuthInput,
    UnixAuthProviderShape,
    WorkloadPrincipal,
} from '@deployer/effect-unix'

/** The scopes the default fixture workload carries: every example surface. */
export const EXAMPLE_FULL_SCOPES = [
    'identity',
    'discovery',
    'config.read',
    'flags.read',
    'logs.read',
    'metrics.read',
    'jobs.read',
    'jobs.run',
] as const

/** The scopes the limited fixture workload carries: everything except logs. */
export const EXAMPLE_NO_LOGS_SCOPES = [
    'identity',
    'discovery',
    'metrics.read',
] as const

/** Default bearer token for the full-scope fixture workload. */
export const EXAMPLE_TOKEN = 'example-token'

/** Default bearer token for the limited, no-logs fixture workload. */
export const EXAMPLE_NO_LOGS_TOKEN = 'example-token-no-logs'

/**
 * The full-scope workload this example vouches for.
 *
 * A fixture, not a directory lookup: the transport spec imports it to assert
 * `whoami` answers with exactly this principal. `expiresAt` is stamped at
 * module load; `verify` re-stamps it per call (see below).
 */
export const EXAMPLE_PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'wl_example',
    serviceId: 'svc_example',
    deploymentId: 'dep_example',
    projectId: 'prj_example',
    environment: 'example',
    node: 'node_example',
    scopes: [...EXAMPLE_FULL_SCOPES],
    expiresAt: Date.now() + 60 * 60 * 1000,
}

/**
 * The same fixture workload without `logs.read`, used to exercise the
 * controller's scope gate over a real socket.
 */
export const EXAMPLE_NO_LOGS_PRINCIPAL: WorkloadPrincipal = {
    ...EXAMPLE_PRINCIPAL,
    scopes: [...EXAMPLE_NO_LOGS_SCOPES],
}

/**
 * Demo bearer-token auth for the example socket.
 *
 * Example only, not production auth: production workload tokens are
 * HS256-signed, while this example compares the bearer token to two plain
 * configured fixture tokens — `RUNTIME_EXAMPLE_TOKEN` (default
 * `example-token`, full scopes) and `RUNTIME_EXAMPLE_TOKEN_NO_LOGS` (default
 * `example-token-no-logs`, everything except `logs.read`). Both are read at
 * instantiation so a spec can set the environment before Nest compiles the
 * module. There is no workload registry behind it.
 */
function fullTokenFromEnv(): string {
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime example credential, not a build variable
    return process.env.RUNTIME_EXAMPLE_TOKEN ?? EXAMPLE_TOKEN
}

function noLogsTokenFromEnv(): string {
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime example credential, not a build variable
    return process.env.RUNTIME_EXAMPLE_TOKEN_NO_LOGS ?? EXAMPLE_NO_LOGS_TOKEN
}

export class TokenVerifier implements UnixAuthProviderShape {
    constructor(
        private readonly fullToken: string = fullTokenFromEnv(),
        private readonly noLogsToken: string = noLogsTokenFromEnv()
    ) {}

    verify(
        input: UnixAuthInput
    ): Effect.Effect<WorkloadPrincipal, UnixAuthError> {
        const unauthenticated = (): UnixAuthError =>
            new UnixAuthError({
                status: 401,
                code: 'UNAUTHENTICATED',
                message: 'A valid workload token is required.',
            })

        // The transport already 401s a missing/malformed Bearer header before
        // `verify` (the token arrives here as `undefined`); guard anyway so
        // this provider fails closed if it is ever wired without it.
        if (
            input.token === undefined ||
            (input.token !== this.fullToken && input.token !== this.noLogsToken)
        ) {
            return Effect.fail(unauthenticated())
        }

        const fixture =
            input.token === this.fullToken
                ? EXAMPLE_PRINCIPAL
                : EXAMPLE_NO_LOGS_PRINCIPAL
        const principal: WorkloadPrincipal = {
            ...fixture,
            scopes: [...fixture.scopes],
            expiresAt: Date.now() + 3_600_000,
        }
        // Expiry is the provider's job: the transport trusts `expiresAt` and
        // never enforces it, so a provider that mints a stale principal must
        // reject here rather than vouch for it.
        if (principal.expiresAt <= Date.now()) {
            return Effect.fail(unauthenticated())
        }
        return Effect.succeed(principal)
    }
}
