import { Agent as HttpAgent } from 'node:http'
import { Agent as HttpsAgent } from 'node:https'

import { Context } from 'effect'

import type { DockerEngineShape } from '@deployer/docker'
import type { BuildServerConfig } from '@deployer/runtime-contracts'

import {
    buildServerEngineKey,
    createRemoteBuildEngine,
    resolveBuildServerAddress,
} from './remote-build-engine'

/**
 * FEAT-044 — one long-lived transport per saved daemon.
 *
 * A build makes several Engine API calls (build, tag, push, inspect) and the
 * settings probe makes another. Constructing a new dockerode client for each
 * one would open a new TLS connection every time, throwing away the keep-alive
 * pool that makes the second call cheap. This cache keeps ONE engine, keyed by
 * a hash of the connection material, and destroys its agent when the saved
 * document changes.
 *
 * It is deliberately a single entry: the platform has one build target. The
 * agent is the only thing that owns sockets; the engine itself is stateless.
 */
export type RemoteBuildEngineCacheShape = {
    /** The cached engine for this exact connection material. */
    readonly get: (config: BuildServerConfig) => DockerEngineShape
    /** Close every pooled socket and forget the engine. */
    readonly invalidate: () => void
}

type Agent = HttpAgent | HttpsAgent

type Entry = {
    readonly key: string
    readonly engine: DockerEngineShape
    readonly agent: Agent
}

export class RemoteBuildEngineCache extends Context.Service<
    RemoteBuildEngineCache,
    RemoteBuildEngineCacheShape
>()('runtime/RemoteBuildEngineCache') {
    static readonly live = class RemoteBuildEngineCacheImpl implements RemoteBuildEngineCacheShape {
        private entry: Entry | null = null

        /** Optional factory is the unit-test seam; production constructs the real engine. */
        constructor(
            private readonly createEngine: typeof createRemoteBuildEngine = createRemoteBuildEngine
        ) {}

        get(config: BuildServerConfig): DockerEngineShape {
            const key = buildServerEngineKey(config)
            if (this.entry?.key === key) return this.entry.engine

            this.invalidate()

            const address = resolveBuildServerAddress(config)
            const Agent = address.protocol === 'https' ? HttpsAgent : HttpAgent
            // One socket for the build itself plus enough headroom for the
            // tag/push/inspect calls that run after it. The agent is the only
            // long-lived transport object and is destroyed on invalidation.
            const agent = new Agent({
                keepAlive: true,
                maxSockets: Math.max(2, config.concurrency + 1),
                maxFreeSockets: 2,
            })
            const engine = this.createEngine(config, { agent })
            this.entry = { key, engine, agent }
            return engine
        }

        invalidate(): void {
            this.entry?.agent.destroy()
            this.entry = null
        }
    }
}
