import { Context, Effect } from 'effect'

import type { DbError } from '@deployer/effect-infra'
import type {
    BuildServerConfigView,
    BuildServerStatus,
    BuildServerTestResult,
    BuildServerUpdate,
} from '@deployer/runtime-contracts'

import { RuntimeInvalid } from '../../core/runtime.errors'
import { registryPushConfig } from '../deployment/builders/registry-config'

import {
    buildServerView,
    buildServerProblem,
    mergeBuildServerUpdate,
    type BuildServerConfigRead,
} from './build-server.model'
import { BuildServerProbe } from './build-server.probe'
import { BuildServerSelector } from './build-server.selector'
import { BuildServerConfigStore } from './build-server.store'
import { RemoteBuildEngineCache } from './remote-build-engine-cache'

import type {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../core/database/runtime-db'

type DbRequirements = RuntimeDb | RuntimeDatabasePort

export type BuildServersRequirements =
    | BuildServerConfigStore
    | BuildServerProbe
    | BuildServerSelector
    | RemoteBuildEngineCache
    | DbRequirements

export type BuildServersShape = {
    readonly get: () => Effect.Effect<
        BuildServerConfigView,
        never,
        BuildServerConfigStore | DbRequirements
    >
    readonly update: (
        input: BuildServerUpdate,
        actorId: string | null
    ) => Effect.Effect<
        BuildServerConfigView,
        RuntimeInvalid | DbError,
        BuildServerConfigStore | RemoteBuildEngineCache | DbRequirements
    >
    readonly test: () => Effect.Effect<
        BuildServerTestResult,
        RuntimeInvalid,
        | BuildServerConfigStore
        | BuildServerProbe
        | RemoteBuildEngineCache
        | DbRequirements
    >
    readonly status: () => Effect.Effect<
        BuildServerStatus,
        never,
        BuildServersRequirements
    >
}

const NO_CONFIGURATION =
    'Configure and save a remote build server before testing it.'

function statusFromRead(
    read: BuildServerConfigRead,
    inUse: number
): BuildServerStatus {
    const config = read.state === 'ready' ? read.config : null
    const registry = registryPushConfig()
    const concurrency = config?.concurrency ?? 0
    return {
        configured: read.state !== 'absent',
        enabled: config?.enabled ?? false,
        name: config?.name ?? null,
        label: config?.label ?? null,
        url: config?.url ?? null,
        allowInsecure: config?.allowInsecure ?? false,
        reachable: false,
        serverVersion: null,
        os: null,
        arch: null,
        containers: null,
        images: null,
        capacity: {
            concurrency,
            inUse,
            available: Math.max(0, concurrency - inUse),
        },
        fallbackPolicy: config?.fallbackPolicy ?? 'fail',
        registryConfigured: registry !== null,
        registryPrefix: registry?.prefix ?? null,
        lastError: read.state === 'invalid' ? read.reason : null,
        checkedAt: null,
    }
}

/**
 * FEAT-044 — the console-facing build-server operations.
 *
 * Reads are cheap and redacted; the live probe is a separate call so a settings
 * page render cannot fail because a remote host is down. `test` always tests
 * the SAVED configuration, never a URL supplied by the request.
 */
export class BuildServers extends Context.Service<
    BuildServers,
    BuildServersShape
>()('runtime/BuildServers') {
    static readonly live = class BuildServersImpl implements BuildServersShape {
        get(): ReturnType<BuildServersShape['get']> {
            return Effect.gen(function* () {
                const store = yield* BuildServerConfigStore
                const read = yield* store.readStored()
                return buildServerView(read)
            })
        }

        update(
            input: BuildServerUpdate,
            actorId: string | null
        ): ReturnType<BuildServersShape['update']> {
            return Effect.gen(function* () {
                const store = yield* BuildServerConfigStore
                const read = yield* store.read()
                // A malformed stored document (including unreadable TLS material)
                // is replaced by this save: the console shows `configError`, and
                // the operator must re-enter whatever is no longer readable. This
                // is the recovery path; refusing here would leave the screen with
                // no way to repair the row.
                const merged = yield* Effect.try({
                    try: () =>
                        mergeBuildServerUpdate(
                            read.state === 'ready' ? read.config : null,
                            input
                        ),
                    catch: (cause) =>
                        new RuntimeInvalid({
                            reason: buildServerProblem(cause),
                        }),
                })
                yield* store.save(merged, actorId)
                // A save may have changed the URL or any TLS value: the next
                // build/probe must open a new transport, never reuse sockets
                // authenticated with the old material.
                const cache = yield* RemoteBuildEngineCache
                cache.invalidate()
                const saved = yield* store.readStored()
                return buildServerView(saved)
            })
        }

        test(): ReturnType<BuildServersShape['test']> {
            return Effect.gen(function* () {
                const store = yield* BuildServerConfigStore
                const read = yield* store.read()
                if (read.state !== 'ready') {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason:
                                read.state === 'invalid'
                                    ? `The stored build-server configuration is unreadable: ${read.reason}`
                                    : NO_CONFIGURATION,
                        })
                    )
                }
                const probe = yield* BuildServerProbe
                const result = yield* probe.probe(read.config, {
                    fresh: true,
                })
                return {
                    ...result,
                    url: read.config.url,
                    testedAt: new Date().toISOString(),
                }
            })
        }

        status(): ReturnType<BuildServersShape['status']> {
            return Effect.gen(function* () {
                const store = yield* BuildServerConfigStore
                const selector = yield* BuildServerSelector
                const read = yield* store.read()
                const base = statusFromRead(read, selector.inUse())
                if (read.state !== 'ready') return base
                const probe = yield* BuildServerProbe
                const { error, ...facts } = yield* probe.probe(read.config)
                return {
                    ...base,
                    ...facts,
                    lastError: error,
                    checkedAt: new Date().toISOString(),
                }
            })
        }
    }
}
