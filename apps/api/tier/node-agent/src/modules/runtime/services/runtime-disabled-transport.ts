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
    const socket = process.env.NODE_AGENT_RUNTIME_SOCKET
    return resolveRuntimeSocketPath({ NODE_AGENT_RUNTIME_SOCKET: socket })
}

/**
 * The workload runtime door, disabled.
 *
 * The door is enabled by default; only an explicit
 * `NODE_AGENT_RUNTIME_ENABLED=false`/`0` (or an unknown value) disables it.
 * This stand-in keeps the `UnixTransport` token resolvable whatever the
 * deployment chose, and its lifecycle members are no-ops so Nest boot —
 * `serviceLifecycle(UnixTransport)` included — proceeds without binding any
 * socket.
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
