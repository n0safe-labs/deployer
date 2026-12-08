import { randomBytes } from 'node:crypto'

import { Context, Effect, Option, Result } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type { DockerodeTaskSummary } from '@deployer/contracts-entities'
import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import type {
    EmbeddedRegistryConnectionResult,
    EmbeddedRegistryRotationResult,
    EmbeddedRegistryStatus,
} from '@deployer/runtime-contracts'
import { ApiEnvironment } from '@deployer/shared/config/env/env.module'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../core/database/runtime-db'
import { RuntimeInvalid } from '../../../core/runtime.errors'
import {
    EMBEDDED_REGISTRY_DEFAULT_USERNAME,
    EMBEDDED_REGISTRY_IMAGE_DEFAULT,
    EMBEDDED_REGISTRY_INTERNAL_PORT,
    EMBEDDED_REGISTRY_PUBLISHED_PORT,
    EMBEDDED_REGISTRY_ROW_NAME,
    EMBEDDED_REGISTRY_SECRET_PREFIX,
    EMBEDDED_REGISTRY_STORAGE_PATH,
    EMBEDDED_REGISTRY_VOLUME_NAME,
    buildEmbeddedRegistrySpec,
    embeddedRegistryHtpasswdSecretName,
    embeddedRegistryMeshHost,
    embeddedRegistryNetworkName,
    embeddedRegistryPullHost,
    embeddedRegistryServiceName,
    evaluateRegistryDaemonTrust,
} from '../embedded-registry.rules'
import {
    EmbeddedRegistryStore,
    type EmbeddedRegistryCredential,
} from '../repositories/embedded-registry.store'

/**
 * FEAT-043 — the optional embedded OCI registry.
 *
 * ── WHAT IT RUNS ────────────────────────────────────────────────────────────
 * `registry:2` as ONE replicated Swarm service with a dedicated named volume, a healthcheck, a
 * restart policy and a derived Swarm secret holding the htpasswd hash. The service publishes its
 * port through the routing mesh, so every node's daemon can pull from `127.0.0.1:<port>` while the
 * task lives wherever the scheduler put it. The platform API reaches the same task over the
 * platform overlay at `deployer-registry`.
 *
 * ── WHERE THE PASSWORD LIVES ────────────────────────────────────────────────
 * Exactly one place as a secret: the existing `registries.password` `encryptedText` column. The
 * htpasswd file the registry reads contains a bcrypt HASH, materialised as a Swarm secret whose
 * name is derived from the credential generation. Neither this service nor any procedure returns
 * the password; `RegistryCredentials` reads the same row when a deployment needs pull auth.
 *
 * ── WHY IT IS SWARM-ONLY ────────────────────────────────────────────────────
 * A registry needs an address every node can reach and a scheduler that can restart it. A plain
 * container on a compose host answers neither. A non-Swarm engine therefore reports `unsupported`
 * with a remediation; the platform never silently degrades to a host-local container.
 */
export type EmbeddedRegistryRequirements =
    | DockerEngine
    | EmbeddedRegistryStore
    | RuntimeDb
    | RuntimeDatabasePort
    | ApiEnvironment

export type EmbeddedRegistryShape = {
    /** Current truth. Never fails: an unreachable engine or database is a reported phase. */
    readonly status: () => Effect.Effect<
        EmbeddedRegistryStatus,
        never,
        EmbeddedRegistryRequirements
    >
    /** Idempotent converge: create the credential on first use, then deploy/scale the service. */
    readonly enable: () => Effect.Effect<
        EmbeddedRegistryStatus,
        RuntimeInvalid,
        EmbeddedRegistryRequirements
    >
    /** Keep the credential and volume; stop the task so nothing can pull from it. */
    readonly disable: () => Effect.Effect<
        EmbeddedRegistryStatus,
        RuntimeInvalid,
        EmbeddedRegistryRequirements
    >
    /** Seal a new password and roll the service onto its hash. Never returns the password. */
    readonly rotateCredentials: () => Effect.Effect<
        EmbeddedRegistryRotationResult,
        RuntimeInvalid,
        EmbeddedRegistryRequirements
    >
    /** Live authenticated `GET /v2/` over the mesh. Reports, never raises. */
    readonly testConnection: () => Effect.Effect<
        EmbeddedRegistryConnectionResult,
        never,
        EmbeddedRegistryRequirements
    >
}

type RegistrySettings = {
    readonly serviceName: string
    readonly network: string
    readonly pullHost: string
    readonly meshHost: string
    readonly image: string
}

type EngineSupport = {
    readonly supported: boolean
    readonly reason: string | null
}

type ServiceObservation = {
    readonly state: EmbeddedRegistryStatus['service']
    readonly running: boolean
    readonly taskError: string | null
    readonly runningTask: DockerodeTaskSummary | null
}

const CHECKED = () => new Date().toISOString()

const describeFailure = (cause: unknown): string =>
    cause instanceof Error ? cause.message : String(cause)

const asInvalid =
    (prefix: string) =>
    (cause: unknown): RuntimeInvalid =>
        new RuntimeInvalid({
            reason: `${prefix}: ${describeFailure(cause)}`,
        })

/** 32 random bytes: long enough that the sealed row is the only way to learn it. */
function generatePassword(): string {
    return randomBytes(32).toString('base64url')
}

function parseDuKilobytes(output: string): number | null {
    const match = /^\s*(\d+)/.exec(output)
    if (match === null) return null
    const value = Number(match[1])
    return Number.isFinite(value) && value >= 0 ? value : null
}

class EmbeddedRegistryImpl implements EmbeddedRegistryShape {
    constructor(private readonly fetchImpl: typeof fetch = globalThis.fetch) {}

    status(): ReturnType<EmbeddedRegistryShape['status']> {
        return Effect.gen({ self: this }, function* () {
            const settings = yield* this.settings()
            const store = yield* EmbeddedRegistryStore
            const docker = yield* DockerEngine
            const checkedAt = CHECKED()
            const warnings: string[] = []

            const support = yield* this.engineSupport(docker)

            const credentialRead = yield* store
                .findByHost(settings.pullHost)
                .pipe(Effect.result)
            if (Result.isFailure(credentialRead)) {
                // The row's error never carries the secret, but it is also not useful to a screen.
                warnings.push(
                    'The embedded registry credential could not be read from the database.'
                )
            }
            const credential: EmbeddedRegistryCredential | null =
                Result.isSuccess(credentialRead) ? credentialRead.success : null

            const observed = support.supported
                ? yield* this.observeService(docker, settings.serviceName)
                : {
                      state: null,
                      running: false,
                      taskError: null,
                      runningTask: null,
                  }

            const engineInfo = yield* docker.info().pipe(Effect.option)
            const daemonTrust = Option.isSome(engineInfo)
                ? evaluateRegistryDaemonTrust(
                      engineInfo.value,
                      settings.pullHost
                  )
                : {
                      trusted: null,
                      host: settings.pullHost,
                      reason: `The Docker engine did not report its registry configuration, so the platform cannot confirm that ${settings.pullHost} is trusted. Add 127.0.0.0/8 (or ${settings.pullHost}) to the daemon's insecure-registries on every node.`,
                  }

            const storage = observed.running
                ? yield* this.measureStorage(docker, observed.runningTask)
                : {
                      usedBytes: null,
                      reason: credential?.isActive
                          ? 'The registry has no running task, so its volume could not be measured.'
                          : 'The registry is disabled; its volume was not measured.',
                  }

            if (daemonTrust.trusted === false && daemonTrust.reason !== null) {
                warnings.push(daemonTrust.reason)
            }
            if (daemonTrust.trusted === null && daemonTrust.reason !== null) {
                warnings.push(daemonTrust.reason)
            }
            if (storage.reason !== null && observed.running) {
                warnings.push(storage.reason)
            }

            const configured = credential !== null
            const enabled = credential?.isActive ?? false
            const running = observed.running
            const phase: EmbeddedRegistryStatus['phase'] = !support.supported
                ? 'unsupported'
                : !configured || !enabled
                  ? 'disabled'
                  : !running
                    ? 'enabled'
                    : daemonTrust.trusted === false
                      ? 'degraded'
                      : 'running'

            const reason = this.phaseReason({
                phase,
                support,
                configured,
                enabled,
                running,
                taskError: observed.taskError,
                daemonTrustReason: daemonTrust.reason,
            })

            return {
                phase,
                supported: support.supported,
                configured,
                enabled,
                running,
                healthy: phase === 'running',
                url:
                    configured && support.supported
                        ? `http://${settings.meshHost}`
                        : null,
                pullUrl:
                    configured && support.supported ? settings.pullHost : null,
                volumeName: EMBEDDED_REGISTRY_VOLUME_NAME,
                image: settings.image,
                username: credential?.username ?? null,
                service: observed.state,
                storage,
                daemonTrust,
                reason,
                warnings,
                checkedAt,
            }
        })
    }

    enable(): ReturnType<EmbeddedRegistryShape['enable']> {
        return Effect.gen({ self: this }, function* () {
            const settings = yield* this.settings()
            const store = yield* EmbeddedRegistryStore
            const docker = yield* DockerEngine

            yield* this.requireSwarm(docker)

            const existing = yield* store.findByHost(settings.pullHost)
            const username =
                existing?.username ?? EMBEDDED_REGISTRY_DEFAULT_USERNAME
            const password =
                existing !== null && existing.password.length > 0
                    ? existing.password
                    : generatePassword()

            const credential =
                existing === null
                    ? yield* store.insert({
                          name: EMBEDDED_REGISTRY_ROW_NAME,
                          host: settings.pullHost,
                          username,
                          password,
                          isActive: true,
                      })
                    : yield* store.update(existing.id, {
                          username,
                          password,
                          isActive: true,
                      })

            const secretName = yield* this.ensureHtpasswdSecret(
                docker,
                credential.username,
                credential.password
            )
            yield* this.converge(docker, settings, secretName)
            yield* this.removeStaleSecrets(docker, secretName)
            return yield* this.status()
        })
    }

    disable(): ReturnType<EmbeddedRegistryShape['disable']> {
        return Effect.gen({ self: this }, function* () {
            const settings = yield* this.settings()
            const store = yield* EmbeddedRegistryStore
            const docker = yield* DockerEngine

            const existing = yield* store.findByHost(settings.pullHost)
            if (existing?.isActive) {
                yield* store.update(existing.id, { isActive: false })
            }

            const support = yield* this.engineSupport(docker)
            if (support.supported) {
                yield* docker.swarmServices.scale(settings.serviceName, 0).pipe(
                    Effect.catchTag('DockerNotFound', () => Effect.void),
                    Effect.mapError(
                        asInvalid(
                            'The embedded registry service could not be stopped'
                        )
                    )
                )
            }
            return yield* this.status()
        })
    }

    rotateCredentials(): ReturnType<
        EmbeddedRegistryShape['rotateCredentials']
    > {
        return Effect.gen({ self: this }, function* () {
            const settings = yield* this.settings()
            const store = yield* EmbeddedRegistryStore
            const docker = yield* DockerEngine

            const existing = yield* store.findByHost(settings.pullHost)
            if (existing === null) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'Enable the embedded registry before rotating its credential.',
                    })
                )
            }

            const previousPassword = existing.password
            const nextPassword = generatePassword()
            const updated = yield* store.update(existing.id, {
                password: nextPassword,
            })
            const secretName = yield* this.ensureHtpasswdSecret(
                docker,
                updated.username,
                nextPassword
            )

            const support = yield* this.engineSupport(docker)
            if (existing.isActive && support.supported) {
                const converged = yield* this.converge(
                    docker,
                    settings,
                    secretName
                ).pipe(Effect.result)
                if (Result.isFailure(converged)) {
                    // The row is the source of truth for the next pull, so restore it before
                    // reporting the failure: leaving the new password in place would make a
                    // later pull authenticate against the old registry hash.
                    yield* store
                        .update(existing.id, { password: previousPassword })
                        .pipe(Effect.ignore)
                    yield* docker.swarmSecrets
                        .remove(secretName)
                        .pipe(Effect.ignore)
                    return yield* Effect.fail(converged.failure)
                }
            }

            yield* this.removeStaleSecrets(docker, secretName)
            const status = yield* this.status()
            return {
                username: updated.username,
                rotatedAt: CHECKED(),
                status,
            }
        })
    }

    testConnection(): ReturnType<EmbeddedRegistryShape['testConnection']> {
        return Effect.gen({ self: this }, function* () {
            const settings = yield* this.settings()
            const store = yield* EmbeddedRegistryStore
            const docker = yield* DockerEngine
            const checkedAt = CHECKED()

            const read = yield* store
                .findByHost(settings.pullHost)
                .pipe(Effect.result)
            if (Result.isFailure(read)) {
                return {
                    reachable: false,
                    status: null,
                    detail: 'The embedded registry credential could not be read.',
                    checkedAt,
                }
            }
            const credential = read.success
            if (credential === null) {
                return {
                    reachable: false,
                    status: null,
                    detail: 'The embedded registry is not configured. Enable it first.',
                    checkedAt,
                }
            }
            if (!credential.isActive) {
                return {
                    reachable: false,
                    status: null,
                    detail: 'The embedded registry is disabled.',
                    checkedAt,
                }
            }
            if (credential.password.length === 0) {
                return {
                    reachable: false,
                    status: null,
                    detail: 'The embedded registry has no stored password. Rotate its credential.',
                    checkedAt,
                }
            }

            const support = yield* this.engineSupport(docker)
            if (!support.supported) {
                return {
                    reachable: false,
                    status: null,
                    detail:
                        support.reason ??
                        'The embedded registry requires an active Swarm manager.',
                    checkedAt,
                }
            }

            const observed = yield* this.observeService(
                docker,
                settings.serviceName
            )
            if (!observed.running) {
                return {
                    reachable: false,
                    status: null,
                    detail: observed.taskError
                        ? `The embedded registry has no running task: ${observed.taskError}`
                        : 'The embedded registry has no running task yet.',
                    checkedAt,
                }
            }

            const authorization = `Basic ${Buffer.from(
                `${credential.username}:${credential.password}`
            ).toString('base64')}`
            const response = yield* Effect.tryPromise({
                try: () =>
                    this.fetchImpl(`http://${settings.meshHost}/v2/`, {
                        headers: { authorization },
                        signal: AbortSignal.timeout(5_000),
                    }),
                catch: (cause) => cause,
            }).pipe(Effect.result)

            if (Result.isFailure(response)) {
                return {
                    reachable: false,
                    status: null,
                    detail: `The embedded registry could not be reached: ${describeFailure(response.failure)}`,
                    checkedAt,
                }
            }
            if (response.success.ok) {
                return {
                    reachable: true,
                    status: response.success.status,
                    detail: null,
                    checkedAt,
                }
            }
            if (response.success.status === 401) {
                return {
                    reachable: false,
                    status: 401,
                    detail: 'The embedded registry rejected the stored credential.',
                    checkedAt,
                }
            }
            return {
                reachable: false,
                status: response.success.status,
                detail: `The embedded registry answered ${String(response.success.status)}.`,
                checkedAt,
            }
        })
    }

    /** The environment-derived names. Nothing here is secret. */
    private settings(): Effect.Effect<RegistrySettings, never, ApiEnvironment> {
        return Effect.gen(function* () {
            const env = yield* ApiEnvironment
            const prefix = env.get('DEPLOYER_PREFIX')
            return {
                serviceName: embeddedRegistryServiceName(prefix),
                network: embeddedRegistryNetworkName(prefix),
                pullHost: embeddedRegistryPullHost(
                    EMBEDDED_REGISTRY_PUBLISHED_PORT
                ),
                meshHost: embeddedRegistryMeshHost(
                    EMBEDDED_REGISTRY_INTERNAL_PORT
                ),
                image: EMBEDDED_REGISTRY_IMAGE_DEFAULT,
            }
        })
    }

    /** `LocalNodeState === 'active'` is not enough: a worker cannot create a service. */
    private engineSupport(
        docker: DockerEngineShape
    ): Effect.Effect<EngineSupport> {
        return docker.swarmCluster.info().pipe(
            Effect.map((info): EngineSupport => {
                if (info.LocalNodeState !== 'active') {
                    return {
                        supported: false,
                        reason: 'The embedded registry needs a Swarm; this engine is not a swarm member.',
                    }
                }
                if (!info.ControlAvailable) {
                    return {
                        supported: false,
                        reason: 'This engine is a Swarm member but not a manager, so it cannot deploy the embedded registry.',
                    }
                }
                return { supported: true, reason: null }
            }),
            Effect.catch(() =>
                Effect.succeed({
                    supported: false,
                    reason: 'The Docker engine did not answer, so the embedded registry could not be evaluated.',
                })
            )
        )
    }

    private requireSwarm(
        docker: DockerEngineShape
    ): Effect.Effect<void, RuntimeInvalid> {
        return Effect.gen({ self: this }, function* () {
            const support = yield* this.engineSupport(docker)
            if (!support.supported) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason:
                            support.reason ??
                            'The embedded registry requires an active Swarm manager.',
                    })
                )
            }
        })
    }

    private observeService(
        docker: DockerEngineShape,
        serviceName: string
    ): Effect.Effect<ServiceObservation> {
        return Effect.gen(function* () {
            const inspected = yield* docker.swarmServices
                .inspect(serviceName)
                .pipe(Effect.option)
            const tasks = yield* docker.swarmServices
                .listTasks(serviceName)
                .pipe(Effect.orElseSucceed(() => [] as DockerodeTaskSummary[]))
            const runningTasks = tasks.filter(
                (task) => task.Status.State === 'running'
            )
            const failed = tasks.find(
                (task) =>
                    task.Status.State === 'rejected' ||
                    task.Status.State === 'failed'
            )
            const desiredFromSpec = Option.isSome(inspected)
                ? (inspected.value.Spec.Mode?.Replicated?.Replicas ?? 1)
                : 1
            return {
                state: Option.isSome(inspected)
                    ? {
                          name:
                              inspected.value.Spec.Name.length > 0
                                  ? inspected.value.Spec.Name
                                  : serviceName,
                          id: inspected.value.ID ?? null,
                          runningTasks: runningTasks.length,
                          desiredTasks: desiredFromSpec,
                      }
                    : null,
                running: runningTasks.length > 0,
                taskError: failed?.Status.Err ?? failed?.Status.Message ?? null,
                runningTask: runningTasks[0] ?? null,
            }
        })
    }

    private measureStorage(
        docker: DockerEngineShape,
        task: DockerodeTaskSummary | null
    ): Effect.Effect<EmbeddedRegistryStatus['storage']> {
        const containerId = task?.Status.ContainerStatus?.ContainerID
        if (containerId === undefined || containerId.length === 0) {
            return Effect.succeed({
                usedBytes: null,
                reason: 'The registry task has no container id to measure.',
            })
        }
        return docker.exec
            .capture(containerId, ['du', '-sk', EMBEDDED_REGISTRY_STORAGE_PATH])
            .pipe(
                Effect.map((result) => {
                    if (result.exitCode !== 0) {
                        return {
                            usedBytes: null,
                            reason: `The registry volume could not be measured: ${result.output.trim().slice(0, 200)}`,
                        }
                    }
                    const kilobytes = parseDuKilobytes(result.output)
                    return kilobytes === null
                        ? {
                              usedBytes: null,
                              reason: 'The registry volume size was not reported by du.',
                          }
                        : { usedBytes: kilobytes * 1024, reason: null }
                })
            )
    }

    /** Hash the password once and create the immutable swarm secret named for this generation. */
    private ensureHtpasswdSecret(
        docker: DockerEngineShape,
        username: string,
        password: string
    ): Effect.Effect<string, RuntimeInvalid> {
        return Effect.gen({ self: this }, function* () {
            const name = embeddedRegistryHtpasswdSecretName(username, password)
            const existing = yield* docker.swarmSecrets
                .inspect(name)
                .pipe(Effect.option)
            if (Option.isSome(existing)) return name

            const data = yield* this.htpasswdLine(username, password)
            yield* docker.swarmSecrets
                .create({ name, data })
                .pipe(
                    Effect.mapError(
                        asInvalid(
                            'The embedded registry credential secret could not be created'
                        )
                    )
                )
            return name
        })
    }

    private htpasswdLine(
        username: string,
        password: string
    ): Effect.Effect<string, RuntimeInvalid> {
        return fromAbortable(
            async (signal) => {
                // The hash runs in a worker thread with no AbortSignal. The
                // guards stop an interrupted fiber from using the result; cost
                // 10 bounds the work.
                signal.throwIfAborted()
                const hash = await Bun.password.hash(password, {
                    algorithm: 'bcrypt',
                    cost: 10,
                })
                signal.throwIfAborted()
                return `${username}:${hash}\n`
            },
            () =>
                new RuntimeInvalid({
                    reason: 'The embedded registry credential could not be hashed.',
                })
        )
    }

    /** Best-effort cleanup: Docker refuses to remove a secret an old task still references. */
    private removeStaleSecrets(
        docker: DockerEngineShape,
        keep: string
    ): Effect.Effect<void> {
        return Effect.gen(function* () {
            const listed = yield* docker.swarmSecrets.list().pipe(Effect.option)
            if (Option.isNone(listed)) return
            for (const secret of listed.value) {
                const name = secret.Spec.Name
                if (
                    !name.startsWith(EMBEDDED_REGISTRY_SECRET_PREFIX) ||
                    name === keep
                ) {
                    continue
                }
                yield* docker.swarmSecrets.remove(name).pipe(Effect.ignore)
            }
        })
    }

    private converge(
        docker: DockerEngineShape,
        settings: RegistrySettings,
        htpasswdSecretName: string
    ): Effect.Effect<void, RuntimeInvalid> {
        return Effect.gen(function* () {
            yield* docker.networks
                .ensureOverlay({
                    name: settings.network,
                    driver: 'overlay',
                    attachable: true,
                    ingress: false,
                    enableIpv6: false,
                    labels: {
                        'deployer.managed': 'true',
                        'deployer.platform': 'true',
                    },
                })
                .pipe(
                    Effect.mapError(
                        asInvalid(
                            'The platform overlay for the embedded registry could not be created'
                        )
                    )
                )
            yield* docker.volumes
                .ensure(EMBEDDED_REGISTRY_VOLUME_NAME)
                .pipe(
                    Effect.mapError(
                        asInvalid(
                            'The embedded registry volume could not be created'
                        )
                    )
                )
            const spec = buildEmbeddedRegistrySpec({
                serviceName: settings.serviceName,
                image: settings.image,
                volumeName: EMBEDDED_REGISTRY_VOLUME_NAME,
                network: settings.network,
                htpasswdSecretName,
                publishedPort: EMBEDDED_REGISTRY_PUBLISHED_PORT,
            })
            yield* docker.swarmServices
                .reconcile(spec)
                .pipe(
                    Effect.mapError(
                        asInvalid(
                            'The embedded registry service could not be scheduled'
                        )
                    )
                )
        })
    }

    private phaseReason(input: {
        readonly phase: EmbeddedRegistryStatus['phase']
        readonly support: EngineSupport
        readonly configured: boolean
        readonly enabled: boolean
        readonly running: boolean
        readonly taskError: string | null
        readonly daemonTrustReason: string | null
    }): string | null {
        if (input.phase === 'unsupported') {
            return input.support.reason
        }
        if (!input.configured) {
            return 'The embedded registry is not configured. Enable it to generate credentials and deploy the registry service.'
        }
        if (!input.enabled) {
            return 'The embedded registry is disabled. Enable it to deploy the registry service.'
        }
        if (!input.running) {
            return input.taskError === null
                ? 'The registry service is deployed but has no running task yet.'
                : `The registry service has no running task: ${input.taskError}`
        }
        if (input.phase === 'degraded') {
            return input.daemonTrustReason
        }
        return null
    }
}

/**
 * The service is a constant its module provides; methods yield the engine, the store and the
 * environment when they run. `live` takes only a test seam (the fetch implementation), never a
 * constructed collaborator.
 */
export class EmbeddedRegistry extends Context.Service<
    EmbeddedRegistry,
    EmbeddedRegistryShape
>()('runtime/EmbeddedRegistry') {
    static readonly live = EmbeddedRegistryImpl
}
