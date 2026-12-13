import { Effect } from 'effect'

import type {
    UnixTransportError,
    UnixTransportShape,
    UnixTransportState,
} from '@deployer/effect-unix'

import { resolveRuntimeSocketPath } from '../../../config/node-agent.env'

/**
 * The socket path from the environment, read at instantiation (the example
 * `socketPathFromEnv` precedent), so a spec may set
 * `NODE_AGENT_RUNTIME_SOCKET` before the module compiles or pass the path to
 * the constructor explicitly.
 */
function socketPathFromEnv(): string {
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime socket path, not a build variable
    const socket = process.env.NODE_AGENT_RUNTIME_SOCKET
    return resolveRuntimeSocketPath({ NODE_AGENT_RUNTIME_SOCKET: socket })
}

/**
 * The workload runtime door, disabled.
 *
 * The door is disabled by default (`NODE_AGENT_RUNTIME_ENABLED` unset or not
 * `true`/`1`): enabling it is a deployment decision stated explicitly, never
 * inherited from a typo. This stand-in keeps the `UnixTransport` token
 * resolvable whatever the deployment chose, and its lifecycle members are
 * no-ops so Nest boot — `serviceLifecycle(UnixTransport)` included — proceeds
 * without binding any socket. Remove or replace it when enabling changes.
 */
export class DisabledRuntimeTransport implements UnixTransportShape {
    constructor(readonly socketPath: string = socketPathFromEnv()) {}

    state(): UnixTransportState {
        return 'closed'
    }

    isListening(): boolean {
        return false
    }

    inFlight(): number {
        return 0
    }

    bind(): Effect.Effect<void, UnixTransportError> {
        return Effect.void
    }

    onApplicationBootstrap(): Effect.Effect<void, unknown> {
        return Effect.void
    }

    close(): Effect.Effect<void> {
        return Effect.void
    }

    onModuleDestroy(): Effect.Effect<void, unknown> {
        return Effect.void
    }
}
