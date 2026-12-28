import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { Context, Effect } from 'effect'

import type { ReleaseResolution } from '@deployer/release'

import { DeploymentMode } from '../../runtime/config/deployment-mode'
import { CliError } from '../../runtime/output-errors/errors'
import { OrchestratorClient } from '../clients/orchestrator-client'

import { BackupGate } from './backup-gate'
import { ComposeStack } from './compose-stack'
import { ReleaseService } from './release.service'

import type { CommandResult } from '../../runtime/output-errors/cli-output'
import type { OrchestratorStatus } from '../clients/orchestrator-client'

export type LifecycleStartInput = {
    readonly build?: boolean
}

export type LifecycleStopInput = {
    readonly purge: boolean
}

export type LifecycleUpgradeInput = {
    readonly targetVersion?: string
    readonly imageSource?: 'registry' | 'local-build'
}

export type LifecycleServiceShape = {
    readonly start: (
        input?: LifecycleStartInput
    ) => Effect.Effect<
        CommandResult<OrchestratorStatus>,
        CliError,
        ComposeStack | OrchestratorClient | DeploymentMode
    >
    readonly stop: (
        input: LifecycleStopInput
    ) => Effect.Effect<
        CommandResult<{ stopped: boolean; purged: boolean }>,
        CliError,
        ComposeStack | OrchestratorClient | DeploymentMode
    >
    /** Resolve the target release and report the path without mutating anything. */
    readonly check: (
        input: LifecycleUpgradeInput
    ) => Effect.Effect<
        CommandResult<{ status: string; detail?: string }>,
        CliError,
        DeploymentMode | ReleaseService | OrchestratorClient
    >
    readonly upgrade: (
        input: LifecycleUpgradeInput
    ) => Effect.Effect<
        CommandResult<{ status: string; detail?: string }>,
        CliError,
        | ComposeStack
        | OrchestratorClient
        | DeploymentMode
        | BackupGate
        | ReleaseService
    >
}

/** The subset of `docker compose config --format json` the upgrade path reads. */
type ComposeConfigDocument = {
    readonly services?: Readonly<
        Record<
            string,
            {
                readonly image?: string | null
                readonly environment?: Readonly<
                    Record<string, string | null>
                > | null
            }
        >
    >
}

const COMPOSE_TIER_KEYS = [
    'DEPLOYER_RELEASE_VERSION',
    'DEPLOYER_VERSION',
    'DEPLOYER_BFF_IMAGE',
    'DEPLOYER_SVC_HEALTH_IMAGE',
    'DEPLOYER_SVC_IDENTITY_IMAGE',
    'DEPLOYER_SVC_PROJECT_IMAGE',
    'DEPLOYER_SVC_FLEET_IMAGE',
    'DEPLOYER_SVC_RUNTIME_IMAGE',
    'DEPLOYER_SVC_JOBS_IMAGE',
    'DEPLOYER_SVC_AGENT_IMAGE',
    'DEPLOYER_WORKER_EXECUTION_IMAGE',
    'DEPLOYER_WORKER_DELIVERY_IMAGE',
    'DEPLOYER_WORKER_MAINTENANCE_IMAGE',
    'DEPLOYER_WORKER_RECONCILIATION_IMAGE',
    'MANAGED_WEB_APP_IMAGE',
    'DEPLOYER_WEB_IMAGE',
    'DEPLOYER_DOC_IMAGE',
    'NODE_AGENT_IMAGE',
    'DEPLOYER_SETUP_IMAGE',
    'DEPLOYER_SCANNER_RUNNER_IMAGE',
    'DEPLOYER_SVC_ORCHESTRATOR_VERSION',
    'DEPLOYER_BFF_VERSION',
    'DEPLOYER_SVC_HEALTH_VERSION',
    'DEPLOYER_SVC_IDENTITY_VERSION',
    'DEPLOYER_SVC_PROJECT_VERSION',
    'DEPLOYER_SVC_FLEET_VERSION',
    'DEPLOYER_SVC_RUNTIME_VERSION',
    'DEPLOYER_SVC_JOBS_VERSION',
    'DEPLOYER_SVC_AGENT_VERSION',
    'DEPLOYER_WORKER_EXECUTION_VERSION',
    'DEPLOYER_WORKER_DELIVERY_VERSION',
    'DEPLOYER_WORKER_MAINTENANCE_VERSION',
    'DEPLOYER_WORKER_RECONCILIATION_VERSION',
] as const

const ORCHESTRATOR_SERVICE = 'svc-orchestrator'
const RELEASE_STATE_FILE = 'release.json'
const COMPOSE_TIER_SERVICES = [
    'svc-bff',
    'svc-health',
    'svc-identity',
    'svc-project',
    'svc-runtime',
    'svc-fleet',
    'svc-jobs',
    'svc-agent',
    'svc-execution-worker',
    'svc-delivery-worker',
    'svc-maintenance-worker',
    'svc-reconciliation-worker',
] as const
const ORCHESTRATOR_READY_MS = 180_000
const POLL_MS = 2_000

/**
 * Every image reference the release resolved, in a stable order, tagged with
 * the version that image runs. An image without its own version inherits the
 * release version.
 */
function releaseImages(
    resolution: ReleaseResolution
): readonly { key: string; ref: string; version: string }[] {
    return Object.entries(resolution.images).map(([key, image]) => ({
        key,
        ref: image.ref,
        version: image.version ?? resolution.manifest.release.version,
    }))
}

/**
 * The image values the currently running stack uses, so a failed upgrade can
 * be put back without guessing tags. The orchestrator's own service image is
 * its expanded `image:`, not the env variable (Compose already expanded it).
 */
function previousReleaseEnv(
    document: ComposeConfigDocument
): Record<string, string> {
    const services = document.services ?? {}
    const orchestrator = services[ORCHESTRATOR_SERVICE]
    const environment = orchestrator?.environment ?? {}
    const env: Record<string, string> = {}

    for (const key of COMPOSE_TIER_KEYS) {
        const value = environment[key]
        if (typeof value === 'string' && value.length > 0) env[key] = value
    }
    if (
        typeof orchestrator?.image === 'string' &&
        orchestrator.image.length > 0
    ) {
        env.DEPLOYER_SVC_ORCHESTRATOR_IMAGE = orchestrator.image
    }
    return env
}

type PersistedRelease = {
    readonly version: string | null
    readonly source: string | null
    readonly env: Readonly<Record<string, string>>
}

/** The release a CLI-managed stack last converged to, so `start` reuses it. */
function readReleaseState(dataPath: string): PersistedRelease | null {
    const path = join(dataPath, RELEASE_STATE_FILE)
    if (!existsSync(path)) return null
    try {
        const parsed = JSON.parse(
            readFileSync(path, 'utf8')
        ) as Partial<PersistedRelease>
        return {
            version: parsed.version ?? null,
            source: parsed.source ?? null,
            env: parsed.env ?? {},
        }
    } catch {
        return null
    }
}

function writeReleaseState(dataPath: string, state: PersistedRelease): void {
    try {
        const path = join(dataPath, RELEASE_STATE_FILE)
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
        writeFileSync(path, JSON.stringify(state), { mode: 0o600 })
    } catch {
        // The upgrade succeeded; a cache write failure must not reverse it.
    }
}

class LifecycleServiceImpl implements LifecycleServiceShape {
    start(
        input: LifecycleStartInput = {}
    ): ReturnType<LifecycleServiceShape['start']> {
        return Effect.gen(function* () {
            const compose = yield* ComposeStack
            const orchestrator = yield* OrchestratorClient
            const mode = yield* DeploymentMode

            if (compose.managed) {
                const persisted = readReleaseState(mode.dataPath)
                yield* compose.up({
                    services: [ORCHESTRATOR_SERVICE],
                    build: input.build === true,
                    ...(persisted === null ||
                    Object.keys(persisted.env).length === 0
                        ? {}
                        : { env: persisted.env }),
                })
            }

            const status = yield* orchestrator.boot()
            return {
                data: status,
                human:
                    status.phase === 'ready' || status.phase === 'running'
                        ? `Deployer is ${status.phase} (${mode.environment}).`
                        : `Deployer booted in phase ${status.phase} (${mode.environment}).`,
            }
        }).pipe(Effect.withSpan('cli.lifecycle.start'))
    }

    stop(input: LifecycleStopInput): ReturnType<LifecycleServiceShape['stop']> {
        return Effect.gen(function* () {
            const compose = yield* ComposeStack
            const orchestrator = yield* OrchestratorClient

            yield* orchestrator.quiesce({})
            if (compose.managed) {
                yield* compose.down({ volumes: input.purge })
            }
            return {
                data: { stopped: true, purged: input.purge },
                human: input.purge
                    ? 'Deployer stopped and platform volumes purged.'
                    : 'Deployer stopped; configuration and volumes preserved.',
            }
        }).pipe(Effect.withSpan('cli.lifecycle.stop'))
    }

    check(
        input: LifecycleUpgradeInput
    ): ReturnType<LifecycleServiceShape['check']> {
        return Effect.gen(function* () {
            const release = yield* ReleaseService
            const orchestrator = yield* OrchestratorClient
            const resolution = yield* release.resolve({
                ...(input.targetVersion === undefined
                    ? {}
                    : { version: input.targetVersion }),
                ...(input.imageSource === undefined
                    ? {}
                    : { imageSource: input.imageSource }),
            })
            const current = yield* orchestrator
                .upgradeStatus()
                .pipe(Effect.catch(() => Effect.succeed(null)))
            const targetVersion = resolution.manifest.release.version
            const images = releaseImages(resolution)
            return {
                data: {
                    status:
                        current?.currentVersion === targetVersion
                            ? 'up-to-date'
                            : 'upgrade-available',
                    detail: `${String(images.length)} image(s) from ${resolution.source} (${resolution.manifestOrigin}); ${current?.currentVersion ?? 'unknown'} → ${targetVersion}`,
                },
                human: `Release ${targetVersion}: ${String(images.length)} image(s) from ${resolution.source}.\n${images.map((image) => `  ${image.key}: ${image.ref}`).join('\n')}`,
            }
        }).pipe(Effect.withSpan('cli.lifecycle.check'))
    }

    upgrade(
        input: LifecycleUpgradeInput
    ): ReturnType<LifecycleServiceShape['upgrade']> {
        return Effect.gen({ self: this }, function* () {
            const compose = yield* ComposeStack
            const orchestrator = yield* OrchestratorClient
            const backup = yield* BackupGate
            const release = yield* ReleaseService
            const mode = yield* DeploymentMode

            // A Compose-owned tier is started by the operator's own compose
            // command, not by this CLI. Refuse before resolving or backing up.
            const initial = yield* orchestrator.status()
            if (initial?.mode === 'compose') {
                return yield* new CliError({
                    code: 'UPGRADE_COMPOSE_OWNED',
                    exitCode: 1,
                    reason: 'This stack is Compose-owned; upgrade it with its Compose command instead of `deployer upgrade`.',
                    hint: 'Production/local release stacks run the tier in Swarm and support `deployer upgrade`.',
                })
            }

            // 1. Resolve the target release BEFORE touching anything. Production
            //    fails closed here when no signed manifest/digest is available.
            const resolution = yield* release.resolve({
                ...(input.targetVersion === undefined
                    ? {}
                    : { version: input.targetVersion }),
                ...(input.imageSource === undefined
                    ? {}
                    : { imageSource: input.imageSource }),
            })
            const targetVersion = resolution.manifest.release.version
            const images = releaseImages(resolution)

            // 2. Remember exactly what is running, for rollback.
            const before = yield* compose.config()
            const previousEnv = previousReleaseEnv(
                JSON.parse(before) as ComposeConfigDocument
            )

            // 3. A verified backup is a precondition, not a postscript.
            const snapshot = yield* backup.run({ label: 'pre-upgrade' })

            // 4. Record the plan (persisted in the node's SQLite, so the
            //    replaced orchestrator reads the same operation).
            const current = yield* orchestrator.upgradeStatus()
            const plan = yield* orchestrator.upgradePlan({
                targetVersion,
                imageSource: resolution.source,
                images,
                ...(current.currentVersion === null
                    ? {}
                    : { currentVersion: current.currentVersion }),
            })
            const begun = yield* orchestrator.upgradeBegin({
                planId: plan.planId,
                backupVerified: true,
            })
            if (begun.operationId === null) {
                return {
                    data: {
                        status: begun.status,
                        ...(begun.detail === null || begun.detail === undefined
                            ? {}
                            : { detail: begun.detail }),
                    },
                    human: `Upgrade did not start: ${begun.detail ?? begun.status}. Snapshot: ${snapshot.path}`,
                    exitCode: 4 as const,
                }
            }

            // 5. Make every target image present. Registry: pull the exact
            //    references (Compose's producer services are not the runtime
            //    tags). Local: build the same production Dockerfiles.
            if (resolution.compose.action === 'pull') {
                yield* compose.pullImages(images.map((image) => image.ref))
            } else {
                yield* compose.build({
                    services: resolution.compose.services,
                    env: resolution.compose.env,
                })
                // The scanner has no Compose producer: its production
                // Dockerfile is the only source for the local tag.
                yield* compose.buildImage({
                    dockerfile: 'infra/docker/scanner-runner/Dockerfile',
                    ref: resolution.images.scannerRunner.ref,
                })
                yield* this.realignSetupImage(compose, resolution)
            }
            if (resolution.compose.action === 'pull') {
                yield* this.retagSetupImage(compose, resolution)
            }

            // 6. Replace the orchestrator under a hold, with the target env.
            const targetEnv = {
                ...resolution.compose.env,
                DEPLOYER_RELEASE_VERSION: targetVersion,
                DEPLOYER_ENV: resolution.environment,
            }
            yield* compose.up({
                services: [ORCHESTRATOR_SERVICE],
                env: targetEnv,
            })
            const ready = yield* this.waitForOrchestrator(orchestrator)
            if (!ready.ok) {
                yield* this.restore(
                    compose,
                    orchestrator,
                    previousEnv,
                    begun.operationId
                )
                writeReleaseState(mode.dataPath, {
                    version: previousEnv.DEPLOYER_RELEASE_VERSION ?? null,
                    source: previousEnv.DEPLOYER_IMAGE_SOURCE ?? null,
                    env: previousEnv,
                })
                return {
                    data: { status: 'failed', detail: ready.reason },
                    human: `Upgrade failed: the new orchestrator did not become ready. ${ready.reason} Snapshot: ${snapshot.path}`,
                    exitCode: 4 as const,
                }
            }

            // 7. In a Compose-owned tier the orchestrator cannot schedule it;
            //    the CLI recreates the service containers with the same env.
            if (ready.mode === 'compose') {
                yield* compose.up({
                    services: [...COMPOSE_TIER_SERVICES],
                    env: targetEnv,
                })
            }

            // 8. The new orchestrator converges the tier, health-gates it and
            //    stamps node_config.
            const applied = yield* orchestrator.upgradeApply({
                operationId: begun.operationId,
            })
            if (
                applied.status === 'failed' ||
                applied.status === 'rolled_back'
            ) {
                yield* this.restore(
                    compose,
                    orchestrator,
                    previousEnv,
                    begun.operationId
                )
                writeReleaseState(mode.dataPath, {
                    version: previousEnv.DEPLOYER_RELEASE_VERSION ?? null,
                    source: previousEnv.DEPLOYER_IMAGE_SOURCE ?? null,
                    env: previousEnv,
                })
                return {
                    data: {
                        status: applied.status,
                        ...(applied.detail === null ||
                        applied.detail === undefined
                            ? {}
                            : { detail: applied.detail }),
                    },
                    human: `Upgrade failed and the previous release was restored: ${applied.detail ?? applied.status}. Snapshot: ${snapshot.path}`,
                    exitCode: 4 as const,
                }
            }

            writeReleaseState(mode.dataPath, {
                version: targetVersion,
                source: resolution.source,
                env: targetEnv,
            })

            return {
                data: {
                    status: applied.status,
                    ...(applied.detail === null || applied.detail === undefined
                        ? {}
                        : { detail: applied.detail }),
                },
                human: `Upgrade ${applied.status}: ${applied.currentVersion ?? 'previous'} → ${targetVersion}. Snapshot: ${snapshot.path}`,
            }
        }).pipe(Effect.withSpan('cli.lifecycle.upgrade'))
    }

    /**
     * Setup is a build-only Compose service, so its runtime tag is the name
     * Compose generated. Registry releases pull `DEPLOYER_SETUP_IMAGE`; that
     * reference is retagged to the generated name Compose already has in its
     * config.
     */
    private retagSetupImage(
        compose: ComposeStack['Service'],
        resolution: ReleaseResolution
    ): Effect.Effect<void, CliError> {
        return Effect.gen({ self: this }, function* () {
            const setup = resolution.images.setup
            const target = `${compose.projectName}-setup-prod:latest`
            yield* compose.tagImage(setup.ref, target)
        })
    }

    /** Local builds tag the generated name; the release manifest reports the stable ref. */
    private realignSetupImage(
        compose: ComposeStack['Service'],
        resolution: ReleaseResolution
    ): Effect.Effect<void, CliError> {
        return Effect.gen({ self: this }, function* () {
            const setup = resolution.images.setup
            const generated = `${compose.projectName}-setup-prod:latest`
            yield* compose.tagImage(generated, setup.ref)
        })
    }

    /** Wait for the replaced orchestrator to answer and not report a failed boot. */
    private waitForOrchestrator(
        orchestrator: OrchestratorClient['Service']
    ): Effect.Effect<
        | { readonly ok: true; readonly mode: 'compose' | 'swarm' }
        | { readonly ok: false; readonly reason: string }
    > {
        return Effect.gen({ self: this }, function* () {
            const deadline = Date.now() + ORCHESTRATOR_READY_MS
            const lastReason = 'The orchestrator did not answer.'
            while (Date.now() < deadline) {
                const status = yield* orchestrator.status()
                if (status !== null) {
                    if (status.phase === 'failed') {
                        return {
                            ok: false as const,
                            reason:
                                status.detail ??
                                'The replaced orchestrator booted into failed.',
                        }
                    }
                    return { ok: true as const, mode: status.mode }
                }
                yield* Effect.sleep(POLL_MS)
            }
            return { ok: false as const, reason: lastReason }
        }).pipe(Effect.withSpan('cli.lifecycle.waitForOrchestrator'))
    }

    /**
     * Put the previous images and services back, then let the previous
     * orchestrator converge its own tier. The database is never restored: the
     * verified snapshot is the operator's recovery point.
     */
    private restore(
        compose: ComposeStack['Service'],
        orchestrator: OrchestratorClient['Service'],
        previousEnv: Readonly<Record<string, string>>,
        operationId: string
    ): Effect.Effect<void, CliError> {
        return Effect.gen({ self: this }, function* () {
            yield* compose.up({
                services: [ORCHESTRATOR_SERVICE],
                env: previousEnv,
            })
            yield* this.waitForOrchestrator(orchestrator)
            yield* orchestrator.upgradeRollback({ operationId })
        }).pipe(Effect.withSpan('cli.lifecycle.restore'))
    }
}

export class LifecycleService extends Context.Service<
    LifecycleService,
    LifecycleServiceShape
>()('cli/LifecycleService') {
    static readonly live = LifecycleServiceImpl
}
