/**
 * Publishes the generated ingress configuration into the shared file volume for the
 * DEPLOYMENT-MANAGED Traefik (compose/operator owns the process).
 *
 * Swarm Traefik polls `/internal/ingress/traefik-config`; a compose/operator-owned Traefik
 * has no HTTP provider here, only `--providers.file.directory`. The setup handover files
 * cover `web`/`api`/`setup` on the local lane alone, so WITHOUT this writer every route the
 * database knows about — deployments, per-service and custom domains, the public console —
 * has no router in a compose stack.
 *
 * The generated config is the same object the HTTP endpoint serves, so the two shapes cannot
 * drift. Only the process that mounts the volume writes: the base path is absent elsewhere and
 * a missing directory means "somebody else owns the ingress", so the write is skipped rather
 * than dropped into a file no Traefik reads.
 *
 * The file is replaced through `dynamic-ingress-writer` (directory lock, unique temp name,
 * rename): Traefik's watcher must never read a half-serialized dynamic configuration.
 * Nothing is written when the persisted content is unchanged, so the watcher is not woken
 * every pass and a process restart over the same volume does not rewrite the file.
 */

import { stat } from 'node:fs/promises'

import { Context, Effect } from 'effect'
import { stringify } from 'yaml'

import { type ServiceLifecycleShape } from '@deployer/nest-effect'

import { EnvService } from '../../../../../config/env/env.module'
import { writeDynamicIngressConfig } from '../dynamic-ingress-writer/dynamic-ingress-writer'

import type { TraefikIngressConfigServiceShape } from '../traefik-ingress-config/traefik-ingress-config.service'

/** The file the file provider picks up. YAML: the one format every Traefik build parses. */
export const MANAGED_CONFIG_FILE = 'dynamic-lanes.yml'

/** Log owner tag for this writer. */
const PUBLISHER_OWNER = 'managed-ingress-config-publisher'

/** How often the generated config is re-derived; routes change on operator actions and deploy. */
const PUBLISH_INTERVAL_MS = 10_000

/** The services the generated config needs; the app runtime provides them at fork time. */
export type ManagedIngressConfigRequirements = Effect.Services<
    ReturnType<TraefikIngressConfigServiceShape['buildDynamicConfig']>
>

export type ManagedIngressConfigPublisherShape =
    ServiceLifecycleShape<ManagedIngressConfigRequirements> & {
        /** Build and write once. `false` when this process does not own the file volume. */
        readonly publish: () => Effect.Effect<
            boolean,
            never,
            ManagedIngressConfigRequirements
        >
    }

/** The path inside the watched directory, or null when the volume is not mounted here. */
const writableBase = (base: string) =>
    Effect.tryPromise(() => stat(base)).pipe(
        Effect.map((info) => (info.isDirectory() ? base : null)),
        Effect.catch(() => Effect.succeed(null))
    )

/**
 * Tag and implementation together. The constructor takes the two values `live` cannot yield
 * (the environment accessor and the config builder); everything else is yielded per call.
 */
export class ManagedIngressConfigPublisher extends Context.Service<
    ManagedIngressConfigPublisher,
    ManagedIngressConfigPublisherShape
>()('shared/ManagedIngressConfigPublisher') {
    static readonly live = class ManagedIngressConfigPublisherImpl implements ManagedIngressConfigPublisherShape {
        constructor(
            private readonly env: EnvService,
            private readonly config: TraefikIngressConfigServiceShape
        ) {}

        publish(): ReturnType<ManagedIngressConfigPublisherShape['publish']> {
            return Effect.gen({ self: this }, function* () {
                const base = this.env.get('TRAEFIK_CONFIG_BASE_PATH').trim()
                if (base === '') return false
                const directory = yield* writableBase(base)
                if (directory === null) return false

                const built = yield* this.config.buildDynamicConfig()
                const next = stringify(built)
                const result = yield* Effect.tryPromise({
                    try: () =>
                        writeDynamicIngressConfig({
                            directory,
                            file: MANAGED_CONFIG_FILE,
                            contents: next,
                            owner: PUBLISHER_OWNER,
                        }),
                    catch: (error) => error,
                })

                if (result.changed) {
                    const routers = Object.keys(built.http.routers).length
                    const services = Object.keys(built.http.services).length
                    yield* Effect.logInfo(
                        `Ingress routes published by ${PUBLISHER_OWNER} (changed: ${String(routers)} routers, ${String(services)} services): ${result.file}`
                    )
                } else {
                    yield* Effect.logDebug(
                        `Ingress routes unchanged for ${PUBLISHER_OWNER}: ${result.file}`
                    )
                }
                return true
            }).pipe(
                Effect.catch((error) =>
                    Effect.logWarning(
                        `Ingress routes not published: ${error instanceof Error ? error.message : String(error)}`
                    ).pipe(Effect.as(false))
                )
            )
        }

        run(): Effect.Effect<void, unknown, ManagedIngressConfigRequirements> {
            return Effect.forever(
                this.publish().pipe(
                    Effect.andThen(Effect.sleep(PUBLISH_INTERVAL_MS))
                )
            )
        }
    }
}

/**
 * The platform/swarm shape: Traefik polls the HTTP endpoint, so there is no
 * file volume to write and no process to keep alive.
 *
 * A no-op instead of a runtime `if` inside the publisher: the module selects
 * this class with `selectManaged` when the deployment does not own the ingress.
 */
export class NoopIngressConfigPublisher implements ManagedIngressConfigPublisherShape {
    publish(): ReturnType<ManagedIngressConfigPublisherShape['publish']> {
        return Effect.succeed(false)
    }

    run(): Effect.Effect<void, unknown, ManagedIngressConfigRequirements> {
        return Effect.void
    }
}
