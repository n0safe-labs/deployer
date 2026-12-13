import { Effect } from 'effect'

import { UnixAuthError } from '@deployer/effect-unix'
import type {
    UnixAuthInput,
    UnixAuthProviderShape,
    WorkloadPrincipal,
} from '@deployer/effect-unix'

/**
 * The one workload this example vouches for.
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
    scopes: ['identity', 'discovery'],
    expiresAt: Date.now() + 60 * 60 * 1000,
}

/**
 * Demo bearer-token auth for the example socket.
 *
 * Example only, not production auth: the expected token is env-overridable
 * (`RUNTIME_EXAMPLE_TOKEN`, default `example-token`) so a spec can set the
 * environment before Nest compiles the module and the class reads it at
 * instantiation. There is no workload registry behind it.
 */
function exampleTokenFromEnv(): string {
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime example credential, not a build variable
    return process.env.RUNTIME_EXAMPLE_TOKEN ?? 'example-token'
}

export class TokenVerifier implements UnixAuthProviderShape {
    constructor(
        private readonly expectedToken: string = exampleTokenFromEnv()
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
        if (input.token === undefined || input.token !== this.expectedToken) {
            return Effect.fail(unauthenticated())
        }

        const principal: WorkloadPrincipal = {
            ...EXAMPLE_PRINCIPAL,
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
