import Docker from 'dockerode'

import { makeDockerEngine, type DockerEngineShape } from '@deployer/docker'
import {
    parseBuildServerUrl,
    type BuildServerAddress,
    type BuildServerConfig,
} from '@deployer/runtime-contracts'

/**
 * FEAT-044 — the remote Docker Engine API client.
 *
 * The SAME `makeDockerEngine` the local connection uses is built over a
 * dockerode client that dials the registered daemon. That matters for builds:
 * dockerode tars the local build context and POSTs it to the remote daemon, so
 * the checkout does not have to live on the build machine, and tag/push/inspect
 * all run there.
 *
 * The TLS material is passed to dockerode as strings and is never logged. The
 * options object is the only place a certificate or key could leak, so nothing
 * here stringifies it.
 */

export type RemoteDockerClientOptions = Docker.DockerOptions

export type RemoteDockerClientFactory = (
    options: RemoteDockerClientOptions
) => Docker

export type RemoteBuildEngineFactory = (
    config: BuildServerConfig
) => DockerEngineShape

/** The validated connection parts, or a thrown sentence naming the invalid URL. */
export function resolveBuildServerAddress(
    config: Pick<BuildServerConfig, 'url' | 'allowInsecure'>
): BuildServerAddress {
    const { address, problem } = parseBuildServerUrl(
        config.url,
        config.allowInsecure
    )
    if (address === null) {
        throw new Error(problem ?? 'The build server URL is not valid')
    }
    return address
}

/**
 * The dockerode options for the remote daemon.
 *
 * `protocol` is explicit so a `https://` URL can never silently downgrade to
 * plaintext, and the CA is only sent when one is stored (a daemon with a public
 * certificate still verifies against Node's roots).
 */
export function remoteDockerClientOptions(
    config: BuildServerConfig
): Docker.DockerOptions {
    const address = resolveBuildServerAddress(config)
    return {
        host: address.host,
        port: address.port,
        protocol: address.protocol,
        ...(config.caCertificate !== null ? { ca: config.caCertificate } : {}),
        ...(config.clientCertificate !== null
            ? { cert: config.clientCertificate }
            : {}),
        ...(config.clientKey !== null ? { key: config.clientKey } : {}),
    }
}

export function createRemoteDockerClient(
    config: BuildServerConfig,
    createClient: RemoteDockerClientFactory = (options) => new Docker(options)
): Docker {
    return createClient(remoteDockerClientOptions(config))
}

/**
 * Build the engine over the remote client. The factory seams exist so the
 * construction and its TLS options can be asserted without opening a socket;
 * the production path always uses `dockerode` and `makeDockerEngine`.
 */
export function createRemoteBuildEngine(
    config: BuildServerConfig,
    deps: {
        readonly createClient?: RemoteDockerClientFactory
        readonly makeEngine?: (client: Docker) => DockerEngineShape
    } = {}
): DockerEngineShape {
    const client = createRemoteDockerClient(
        config,
        deps.createClient ?? ((options) => new Docker(options))
    )
    return (deps.makeEngine ?? makeDockerEngine)(client)
}
