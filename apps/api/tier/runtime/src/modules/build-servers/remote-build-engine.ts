import { createHash } from 'node:crypto'
import { Agent as HttpAgent } from 'node:http'
import { Agent as HttpsAgent } from 'node:https'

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

export type RemoteDockerClientOptions = Docker.DockerOptions & {
    /** dockerode forwards this to node:http(s); its typings omit it. */
    readonly agent?: HttpAgent
}

export type RemoteDockerClientFactory = (
    options: RemoteDockerClientOptions
) => Docker

/**
 * A stable, non-reversible identity for the transport. It includes the TLS
 * material so a rotated certificate cannot reuse a socket opened for the old
 * one; the hash is never logged and the raw material is never stored in the
 * cache key.
 */
export function buildServerEngineKey(config: BuildServerConfig): string {
    return createHash('sha256')
        .update(
            JSON.stringify({
                url: config.url,
                allowInsecure: config.allowInsecure,
                concurrency: config.concurrency,
                ca: config.caCertificate,
                cert: config.clientCertificate,
                key: config.clientKey,
            })
        )
        .digest('hex')
}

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
    config: BuildServerConfig,
    agent?: HttpAgent
): RemoteDockerClientOptions {
    const address = resolveBuildServerAddress(config)
    return {
        host: address.host,
        port: address.port,
        protocol: address.protocol,
        ...(agent === undefined ? {} : { agent }),
        ...(config.caCertificate !== null ? { ca: config.caCertificate } : {}),
        ...(config.clientCertificate !== null
            ? { cert: config.clientCertificate }
            : {}),
        ...(config.clientKey !== null ? { key: config.clientKey } : {}),
    }
}

export function createRemoteDockerClient(
    config: BuildServerConfig,
    createClient: RemoteDockerClientFactory = (options) => new Docker(options),
    agent?: HttpAgent
): Docker {
    return createClient(remoteDockerClientOptions(config, agent))
}

/**
 * Build the engine over the remote client. The factory seams exist so the
 * construction and its TLS options can be asserted without opening a socket;
 * the production path always uses `dockerode` and `makeDockerEngine`.
 */
export type DisposableRemoteBuildEngine = {
    readonly engine: DockerEngineShape
    /** Close the build's keep-alive sockets after the build (and its push) finishes. */
    readonly dispose: () => void
}

/**
 * One transport per build. The build, tag, push and inspect calls share the
 * connection; disposal happens after the build's outer acquire/release, so a
 * settings save cannot destroy sockets an in-flight build is still using.
 */
export function createDisposableRemoteBuildEngine(
    config: BuildServerConfig
): DisposableRemoteBuildEngine {
    const address = resolveBuildServerAddress(config)
    const Agent = address.protocol === 'https' ? HttpsAgent : HttpAgent
    const agent = new Agent({
        keepAlive: true,
        maxSockets: Math.max(2, config.concurrency + 1),
        maxFreeSockets: 2,
    })
    return {
        engine: createRemoteBuildEngine(config, { agent }),
        dispose: () => {
            agent.destroy()
        },
    }
}

export function createRemoteBuildEngine(
    config: BuildServerConfig,
    deps: {
        readonly createClient?: RemoteDockerClientFactory
        readonly makeEngine?: (client: Docker) => DockerEngineShape
        readonly agent?: HttpAgent
    } = {}
): DockerEngineShape {
    const client = createRemoteDockerClient(
        config,
        deps.createClient ?? ((options) => new Docker(options)),
        deps.agent
    )
    return (deps.makeEngine ?? makeDockerEngine)(client)
}
