import { Context } from 'effect'

import {
    resolveDockerClient,
    type DockerConnectionConfig,
} from './docker-client'

import type { ScannerEngineAccess } from '../scanning/scanner-pool'
import type Docker from 'dockerode'

/**
 * The engine connection this process drives, and how a container it starts would reach that engine.
 *
 * ── WHY THE ENGINE IS NO LONGER BUILT HERE ──────────────────────────────────
 * The host used to construct the engine (and, from it, the provisioner and scanner pool) inside a
 * Nest `useFactory`. That is the assembly a package's Layer exists to own: the host decides the
 * CONNECTION and the scanner config, then registers `DockerLayer`, and the package builds its own
 * services over them. `client` is what a host supplies as `DockerClient`.
 */
export type DockerHostShape = {
    /** The raw dockerode client this host resolved: what a `DockerClient` provider supplies. */
    readonly client: Docker
    /** How the connection was chosen, for the startup log. */
    readonly mode: string
    /** The unix socket the engine is reached over; `null` over TCP. */
    readonly socketPath: string | null
    /** `HostConfig.Binds` entry that mounts the socket into a container, or `null` over TCP. */
    readonly socketBind: string | null
    /** What a scanner container needs to reach this engine: the bind-mounted socket, or the TCP endpoint. */
    readonly scannerAccess: ScannerEngineAccess
    /** Connection warnings the host logs once. */
    readonly warnings: readonly string[]
}

export class DockerHost extends Context.Service<DockerHost, DockerHostShape>()(
    'docker/DockerHost'
) {}

/** Resolves the connection from the app's configuration; the Layer builds the services over it. */
export const makeDockerHost = (
    config: DockerConnectionConfig
): DockerHostShape => {
    const { client, mode, socketPath, warnings } = resolveDockerClient(config)
    const socketBind =
        socketPath === null ? null : `${socketPath}:${socketPath}`
    const { host, port } = client as unknown as { host?: string; port?: number }
    return {
        client,
        mode,
        socketPath,
        socketBind,
        scannerAccess: {
            socketBind,
            ...(host && port ? { tcp: { host, port } } : {}),
        },
        warnings,
    }
}
