import { createHash } from 'node:crypto'

import type {
    RuntimeRunnerOptions,
    RuntimeRunnerKind,
} from '@deployer/contracts-entities'
import { runtimeRunnerOptionsSchema } from '@deployer/contracts-entities'
import type { DeploymentTriggerSource } from '@deployer/runtime-contracts/modules/deployment/crud'
import { isRecord } from '@n0safe-labs/type-guards'

import { RuntimeInvalid } from '../../../core/runtime.errors'

/**
 * DEPLOY-002: the deployment request is resolved from the SAVED service, not from the
 * client. The client may still name a dynamic ref (a branch, a commit, a pull request,
 * an upload id) but the repository, builder, runner, port, health check, start command,
 * resources and volumes come from `services`, `services.provider_config` and
 * `services.builder_config`.
 */
export type SavedServiceConfig = {
    readonly providerId: string | null
    readonly providerConfig: Record<string, unknown> | null
    readonly builderId: string | null
    readonly builderConfig: Record<string, unknown> | null
    readonly port: number | null
    readonly healthCheckPath: string | null
    readonly healthCheckInterval: number | null
    readonly healthCheckTimeout: number | null
    readonly healthCheckRetries: number | null
    readonly environmentVariables: Record<string, string> | null
    readonly resourceLimits: {
        readonly memory?: string | null
        readonly cpu?: string | null
    } | null
    readonly metadata?: Record<string, unknown> | null
}

/**
 * DEPLOY-054: the release phase of a deployment, resolved from the saved service. Kept apart
 * from `runtimeRunnerOptions` because it is not a runner option: the workflow runs it in its
 * own one-shot container, before/after the workload, and decides what a failure means.
 */
export type DeployLifecycleCommands = {
    readonly preDeployCommand: string | null
    readonly postDeployCommand: string | null
    /** `null` = the executor's default; never `0`, which would mean "no time at all". */
    readonly timeoutSeconds: number | null
}

export type ResolvedDeploymentSettings = {
    /** The source the providers receive; structural fields are server-owned. */
    readonly source: DeploymentTriggerSource
    readonly builder:
        | 'dockerfile'
        | 'docker_compose'
        | 'nixpacks'
        | 'buildpack'
        | 'railpack'
        | 'external'
        | null
    readonly runner: RuntimeRunnerKind | null
    readonly runtimeRunnerOptions: RuntimeRunnerOptions | null
    /** DEPLOY-054: pre/post-deploy commands; `null` when the service configures neither. */
    readonly lifecycleCommands: DeployLifecycleCommands | null
    /** Every saved value the plan consumed; the manifest records it. */
    readonly effectiveConfig: Record<string, unknown>
}

const IMAGE_PROVIDER_IDS = new Set(['container-registry', 'artifact-bundle'])
const COMPOSE_BUILDER_IDS = new Set(['compose', 'orchestrator'])

function stringField(
    record: Record<string, unknown> | null,
    key: string
): string | null {
    const value = record?.[key]
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : null
}

function numberField(
    record: Record<string, unknown> | null,
    key: string
): number | null {
    const value = record?.[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function stringArrayField(
    record: Record<string, unknown> | null,
    key: string
): string[] {
    const value = record?.[key]
    return Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === 'string')
        : []
}

function numberArrayField(
    record: Record<string, unknown> | null,
    key: string
): number[] {
    const value = record?.[key]
    return Array.isArray(value)
        ? value.filter((entry): entry is number => typeof entry === 'number')
        : []
}

/** `512m`, `1g`, `2G` → bytes. Unparseable values are left out instead of guessed. */
function parseMemoryBytes(value: string | null): number | null {
    if (!value) return null
    const match = /^(\d+(?:\.\d+)?)\s*([kmg])?$/i.exec(value.trim())
    if (!match) return null
    const amount = Number(match[1])
    if (!Number.isFinite(amount) || amount <= 0) return null
    const unit = (match[2] ?? '').toLowerCase()
    const multiplier =
        unit === 'g'
            ? 1024 ** 3
            : unit === 'm'
              ? 1024 ** 2
              : unit === 'k'
                ? 1024
                : 1
    return Math.trunc(amount * multiplier)
}

/** `0.5`, `2` → the fractional CPU count the docker runner turns into `NanoCpus`. */
function parseCpuCount(value: string | null): number | null {
    if (!value) return null
    const amount = Number(value.trim())
    return Number.isFinite(amount) && amount > 0 ? amount : null
}

/**
 * Resolve the source from the saved provider + the trigger's dynamic ref.
 *
 * `input.source` is read ONLY for the ref it names; every structural field is
 * overwritten with the saved value (or refused when the saved value is missing).
 */
function resolveSource(
    service: SavedServiceConfig,
    dynamicSource: DeploymentTriggerSource | undefined
): DeploymentTriggerSource {
    const providerConfig = service.providerConfig
    const savedRepositoryUrl = stringField(providerConfig, 'sourceUrl')
    const savedBranch = stringField(providerConfig, 'branch')
    const savedImage = stringField(providerConfig, 'image')
    const providerId = service.providerId ?? ''

    // An upload bundle is per-trigger work product: its id cannot live in the saved
    // service, so it is the one source the client may still name. Everything else in the
    // payload is dropped — the path itself is resolved server-side from the bundle
    // registry (DEPLOY-031), and runtime options come from the saved service.
    if (dynamicSource?.sourceType === 'upload') {
        return {
            sourceType: 'upload',
            uploadId: dynamicSource.uploadId,
            ...(dynamicSource.fileName
                ? { fileName: dynamicSource.fileName }
                : {}),
            ...(typeof dynamicSource.fileSize === 'number'
                ? { fileSize: dynamicSource.fileSize }
                : {}),
            customData: { uploadId: dynamicSource.uploadId },
        }
    }

    if (providerId === 'github' || providerId === 'manual') {
        if (providerId === 'manual' && savedImage !== null) {
            return {
                sourceType: 'custom',
                customData: { containerImage: savedImage },
            }
        }
        const refs =
            dynamicSource?.sourceType === 'github'
                ? {
                      ...(dynamicSource.branch
                          ? { branch: dynamicSource.branch }
                          : {}),
                      ...(dynamicSource.commitSha
                          ? { commitSha: dynamicSource.commitSha }
                          : {}),
                      ...(dynamicSource.pullRequestNumber
                          ? {
                                pullRequestNumber:
                                    dynamicSource.pullRequestNumber,
                            }
                          : {}),
                      // DEPLOY-106: keep the fork provenance the webhook supplied; the
                      // resolution gate and the manifest read it from here.
                      ...(dynamicSource.isFork === true
                          ? { isFork: true }
                          : {}),
                  }
                : {}
        if (!savedRepositoryUrl) {
            throw new RuntimeInvalid({
                reason: `Service '${service.providerId ?? 'unknown'}' has no repository URL saved; configure the source provider before deploying`,
            })
        }
        return {
            sourceType: 'github',
            repositoryUrl: savedRepositoryUrl,
            ...(savedBranch ? { branch: savedBranch } : {}),
            ...refs,
        }
    }

    if (providerId === 'gitlab') {
        if (!savedRepositoryUrl) {
            throw new RuntimeInvalid({
                reason: 'Service has no GitLab repository URL saved; configure the source provider before deploying',
            })
        }
        const refs =
            dynamicSource?.sourceType === 'gitlab'
                ? {
                      ...(dynamicSource.branch
                          ? { branch: dynamicSource.branch }
                          : {}),
                      ...(dynamicSource.commitSha
                          ? { commitSha: dynamicSource.commitSha }
                          : {}),
                      ...(dynamicSource.mergeRequestIid
                          ? { mergeRequestIid: dynamicSource.mergeRequestIid }
                          : {}),
                  }
                : {}
        return {
            sourceType: 'gitlab',
            repositoryUrl: savedRepositoryUrl,
            ...(savedBranch ? { branch: savedBranch } : {}),
            ...refs,
        }
    }

    if (IMAGE_PROVIDER_IDS.has(providerId)) {
        if (!savedImage) {
            throw new RuntimeInvalid({
                reason: `Service provider '${providerId}' has no container image saved; set providerConfig.image before deploying`,
            })
        }
        return {
            sourceType: 'custom',
            customData: { containerImage: savedImage },
        }
    }

    if (providerId === 'bitbucket') {
        throw new RuntimeInvalid({
            reason: 'Bitbucket source is not supported by the runtime deployer',
        })
    }

    if (savedRepositoryUrl) {
        return {
            sourceType: 'github',
            repositoryUrl: savedRepositoryUrl,
            ...(savedBranch ? { branch: savedBranch } : {}),
        }
    }

    throw new RuntimeInvalid({
        reason: `Service has no deployable source configured (provider '${providerId || 'none'}')`,
    })
}

function resolveBuilderAndRunner(
    service: SavedServiceConfig,
    source: DeploymentTriggerSource
): {
    builder: ResolvedDeploymentSettings['builder']
    runner: RuntimeRunnerKind | null
    dockerfilePath: string | null
} {
    const builderId = service.builderId ?? ''
    const providerConfig = service.providerConfig
    const dockerfilePath = stringField(providerConfig, 'dockerfilePath')
    const image = stringField(providerConfig, 'image')

    if (source.sourceType === 'custom' || image !== null) {
        // The caller did not choose a runner: leave it open so the runtime can pick
        // swarm on a swarm cluster (DEPLOY-058) instead of pinning a single container.
        return { builder: 'external', runner: null, dockerfilePath }
    }

    if (COMPOSE_BUILDER_IDS.has(builderId)) {
        return {
            builder: 'docker_compose',
            runner: 'docker_compose',
            dockerfilePath,
        }
    }

    if (builderId === 'static') {
        // There is no static runner yet (DEPLOY-039): resolve the intent honestly and let
        // the registry refuse it instead of silently running a container.
        return { builder: null, runner: 'static', dockerfilePath }
    }

    if (dockerfilePath) {
        return { builder: 'dockerfile', runner: 'dockerfile', dockerfilePath }
    }

    // No builder saved: the artifact builder auto-detects a Dockerfile in the checkout
    // and fails with an actionable message when there is none (DEPLOY-001/010). The
    // runner is left unset on purpose: the registry picks swarm when a swarm is active.
    return { builder: null, runner: null, dockerfilePath }
}

export type ResolvedExecutionRules = {
    readonly replicas: {
        readonly min: number
        readonly desired: number
        readonly max: number
    }
    /**
     * The effective limits, or `null` when neither the service nor the project
     * declared any — the resolver then reports its own hardcoded fallback, which
     * must NOT become a cap nobody asked for.
     */
    readonly resources: {
        readonly cpuMillicores: number
        readonly memoryMb: number
    } | null
}

/**
 * DEPLOY-060/061: the runtime configuration resolver is the last word on HOW MUCH a
 * workload may run with — the service's own limits merged with the project defaults,
 * bounded by the per-environment and project maxima. Fold its answer into the plan so
 * the runner (and the sealed manifest it replays from) receives the resolved numbers
 * instead of re-deriving them from the saved service.
 */
export function applyResolvedExecutionRules(
    settings: ResolvedDeploymentSettings,
    rules: ResolvedExecutionRules
): ResolvedDeploymentSettings {
    const options = settings.runtimeRunnerOptions
    if (!options) return settings

    const parsed = runtimeRunnerOptionsSchema.safeParse({
        ...options,
        replicas: rules.replicas.desired,
        ...(rules.resources
            ? {
                  cpuShares: rules.resources.cpuMillicores / 1000,
                  memoryLimitBytes: rules.resources.memoryMb * 1024 * 1024,
              }
            : {}),
    })
    return parsed.success
        ? { ...settings, runtimeRunnerOptions: parsed.data }
        : settings
}

function resolveRuntimeRunnerOptions(input: {
    runner: RuntimeRunnerKind | null
    startCommand: string | null
    networkMode: string | null
    cpuShares: number | null
    memoryLimitBytes: number | null
    healthCheckRetries: number | null
}): RuntimeRunnerOptions | null {
    const runner = input.runner ?? 'docker'
    const allowedNetworkModes = new Set(['bridge', 'host', 'overlay'])
    const networkMode =
        input.networkMode && allowedNetworkModes.has(input.networkMode)
            ? (input.networkMode as 'bridge' | 'host' | 'overlay')
            : undefined

    const options: Record<string, unknown> = {
        runner,
        ...(input.startCommand ? { startupCommand: input.startCommand } : {}),
        ...(networkMode ? { networkMode } : {}),
        ...(input.cpuShares !== null ? { cpuShares: input.cpuShares } : {}),
        ...(input.memoryLimitBytes !== null
            ? { memoryLimitBytes: input.memoryLimitBytes }
            : {}),
        ...(input.healthCheckRetries !== null
            ? { healthCheckMaxRetries: input.healthCheckRetries }
            : {}),
    }

    // Keep the saved service readable even when it uses a runner this milestone does not
    // execute: the plan records the intent and the registry refuses it loudly.
    const parsed = runtimeRunnerOptionsSchema.safeParse(options)
    return parsed.success ? parsed.data : null
}

/**
 * DEPLOY-054: the saved release-phase commands. Only the command strings and a timeout are
 * read — the executor supplies the image, env and network from the deployment itself, so a
 * stale config can never point a migration at another service's image.
 */
function resolveLifecycleCommands(
    builderConfig: Record<string, unknown> | null
): DeployLifecycleCommands | null {
    const preDeployCommand = stringField(builderConfig, 'preDeployCommand')
    const postDeployCommand = stringField(builderConfig, 'postDeployCommand')
    if (!preDeployCommand && !postDeployCommand) {
        return null
    }
    const timeoutSeconds = numberField(
        builderConfig,
        'lifecycleCommandTimeoutSeconds'
    )

    return {
        preDeployCommand,
        postDeployCommand,
        timeoutSeconds:
            timeoutSeconds !== null &&
            Number.isInteger(timeoutSeconds) &&
            timeoutSeconds > 0
                ? timeoutSeconds
                : null,
    }
}

function resolveEffectiveConfig(input: {
    service: SavedServiceConfig
    source: DeploymentTriggerSource
    builder: ResolvedDeploymentSettings['builder']
    runner: RuntimeRunnerKind | null
    dockerfilePath: string | null
    lifecycleCommands: DeployLifecycleCommands | null
}): Record<string, unknown> {
    const providerConfig = input.service.providerConfig
    const builderConfig = input.service.builderConfig
    const ports = numberArrayField(builderConfig, 'ports')
    const port = input.service.port ?? ports[0] ?? null

    return {
        providerId: input.service.providerId,
        builderId: input.service.builderId,
        source: input.source,
        ...(input.dockerfilePath
            ? { dockerfilePath: input.dockerfilePath }
            : {}),
        ...(stringField(providerConfig, 'buildContext')
            ? { buildContext: stringField(providerConfig, 'buildContext') }
            : {}),
        ...(stringField(providerConfig, 'rootPath')
            ? { rootPath: stringField(providerConfig, 'rootPath') }
            : {}),
        builder: input.builder,
        runner: input.runner,
        port,
        ports,
        healthCheck: {
            path: input.service.healthCheckPath,
            intervalSeconds: input.service.healthCheckInterval,
            timeoutSeconds: input.service.healthCheckTimeout,
            retries: input.service.healthCheckRetries,
        },
        startCommand: stringField(builderConfig, 'startCommand'),
        args: stringArrayField(builderConfig, 'args'),
        volumes: stringArrayField(builderConfig, 'volumeMounts'),
        secretRefs: stringArrayField(builderConfig, 'secretRefs'),
        networkMode: stringField(builderConfig, 'networkMode'),
        lifecycleCommands: input.lifecycleCommands,
        resources: {
            cpu: input.service.resourceLimits?.cpu ?? null,
            memory: input.service.resourceLimits?.memory ?? null,
        },
    }
}

/**
 * DEPLOY-002: one resolution used by the trigger and (later) the dry-run. Throws
 * `RuntimeInvalid` with an actionable reason when the saved service cannot deploy.
 */
export function resolveDeploymentRequest(input: {
    service: SavedServiceConfig
    source?: DeploymentTriggerSource | undefined
}): ResolvedDeploymentSettings {
    const source = resolveSource(input.service, input.source)
    const { builder, runner, dockerfilePath } = resolveBuilderAndRunner(
        input.service,
        source
    )
    const builderConfig = input.service.builderConfig
    const metadata = isRecord(input.service.metadata ?? null)
        ? input.service.metadata
        : null
    const declaredResources =
        isRecord(metadata) && isRecord(metadata.resources)
            ? metadata.resources
            : null
    const resourceLimits = input.service.resourceLimits
    const startCommand = stringField(builderConfig, 'startCommand')
    const networkMode = stringField(builderConfig, 'networkMode')
    const lifecycleCommands = resolveLifecycleCommands(builderConfig)
    const cpuShares =
        parseCpuCount(resourceLimits?.cpu ?? null) ??
        numberField(declaredResources, 'cpus')
    const memoryLimitBytes =
        parseMemoryBytes(resourceLimits?.memory ?? null) ??
        parseMemoryBytes(stringField(declaredResources, 'memory'))

    return {
        source,
        builder,
        runner,
        runtimeRunnerOptions: resolveRuntimeRunnerOptions({
            runner,
            startCommand,
            networkMode,
            cpuShares,
            memoryLimitBytes,
            healthCheckRetries: input.service.healthCheckRetries,
        }),
        lifecycleCommands,
        effectiveConfig: resolveEffectiveConfig({
            service: input.service,
            source,
            builder,
            runner,
            dockerfilePath,
            lifecycleCommands,
        }),
    }
}

// ─── Build inputs (DEPLOY-048) ─────────────────────────────────────────────

/**
 * Build-time inputs declared on the saved service: literal `ARG` values and the secret ids whose
 * VALUES come from this environment. A declared secret with no value is refused here, before a
 * worker starts, instead of building an image that silently lacks its token.
 */
export function resolveBuildInputs(input: {
    builderConfig: Record<string, unknown> | null
    environment: Record<string, string>
}): {
    buildArgs: Record<string, string>
    buildSecrets: Record<string, string>
} {
    const declaredArgs = input.builderConfig?.['buildArgs']
    const buildArgs = isRecord(declaredArgs)
        ? Object.fromEntries(
              Object.entries(declaredArgs).filter(
                  (entry): entry is [string, string] =>
                      typeof entry[1] === 'string'
              )
          )
        : {}

    const buildSecrets: Record<string, string> = {}
    for (const key of stringArrayField(input.builderConfig, 'buildSecrets')) {
        const value = input.environment[key]
        if (value === undefined) {
            throw new RuntimeInvalid({
                reason: `build secret '${key}' is declared in the service builder config but has no value in this environment`,
            })
        }
        buildSecrets[key] = value
    }
    return { buildArgs, buildSecrets }
}

// ─── Release manifest (DEPLOY-003) ──────────────────────────────────────────

export type ReleaseManifest = {
    schema: 1
    deploymentId: string
    serviceId: string
    environment: string
    environmentId: string | null
    createdAt: string
    /**
     * DEPLOY-013: who asked for this attempt. A user, or — for a webhook, a schedule, a reconcile —
     * the verified system actor (`system:<source>`). `userId` is null then, because the column it
     * mirrors is a foreign key to `user`.
     */
    actor: { userId: string | null; systemActor: string | null }
    parentDeploymentId: string | null
    source: DeploymentTriggerSource
    plan: {
        builder: ResolvedDeploymentSettings['builder']
        runner: RuntimeRunnerKind | null
        runtimeRunnerOptions: RuntimeRunnerOptions | null
        /**
         * DEPLOY-010: which builder the checkout actually resolved to, and the evidence for it.
         *
         * `builder` above is the request's intent; this is what the build ran. It is merged after the
         * checkout (the manifest is sealed before the clone), so a Node repository deployed with no
         * builder says `nixpacks` + "package.json … with no Dockerfile" instead of leaving the plan null.
         */
        resolvedBuilder?: {
            builder: string
            reason: string
            source: 'configured' | 'detected' | 'plan'
            recordedAt: string
        }
    }
    /** Resolved from the saved service; secret values are never included. */
    effectiveConfig: Record<string, unknown>
    /** Key + ref + hash only: a manifest never carries a secret value. */
    environmentVariables: Record<string, { ref: string; hash: string }>
    planHash: string
}

function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) {
        return `[${value.map(canonicalJson).join(',')}]`
    }
    if (isRecord(value)) {
        return `{${Object.keys(value)
            .sort()
            .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
            .join(',')}}`
    }
    return JSON.stringify(value)
}

function sha256(value: string): string {
    return createHash('sha256').update(value).digest('hex')
}

export function hashReleasePlan(input: {
    source: DeploymentTriggerSource
    effectiveConfig: Record<string, unknown>
}): string {
    return sha256(
        canonicalJson({
            source: input.source,
            effectiveConfig: input.effectiveConfig,
        })
    )
}

/** Build the manifest persisted on `deployments.release_manifest` before enqueue. */ export function buildReleaseManifest(input: {
    deploymentId: string
    serviceId: string
    environment: string
    environmentId: string | null
    actorUserId: string | null
    /** DEPLOY-013: the verified system source (`system:webhook`) when nobody was logged in. */
    actorSystemId?: string | null
    parentDeploymentId?: string | null
    settings: ResolvedDeploymentSettings
    environmentVariables: Record<string, string>
    now?: Date
}): ReleaseManifest {
    const environmentVariables = Object.fromEntries(
        Object.entries(input.environmentVariables).map(([key, value]) => [
            key,
            { ref: `env:${key}`, hash: sha256(value) },
        ])
    )

    return {
        schema: 1,
        deploymentId: input.deploymentId,
        serviceId: input.serviceId,
        environment: input.environment,
        environmentId: input.environmentId,
        createdAt: (input.now ?? new Date()).toISOString(),
        actor: {
            userId: input.actorUserId,
            systemActor: input.actorSystemId ?? null,
        },
        parentDeploymentId: input.parentDeploymentId ?? null,
        source: input.settings.source,
        plan: {
            builder: input.settings.builder,
            runner: input.settings.runner,
            runtimeRunnerOptions: input.settings.runtimeRunnerOptions,
        },
        effectiveConfig: input.settings.effectiveConfig,
        environmentVariables,
        planHash: hashReleasePlan({
            source: input.settings.source,
            effectiveConfig: input.settings.effectiveConfig,
        }),
    }
}

/**
 * DEPLOY-004/DEPLOY-003: a retry keeps the persisted plan. Only the attempts identity
 * changes; `planHash` stays the same because the plan did not change.
 */
/**
 * DEPLOY-074: a rollback row carries the target's sealed plan verbatim. Only the identity fields change, so the
 * executor can read the plan from the row being reverted — `planHash` stays identical because the plan is the
 * same one that built the image.
 */
export function copyReleaseManifestForRollback(input: {
    manifest: Record<string, unknown>
    deploymentId: string
    parentDeploymentId: string
    now?: Date
}): Record<string, unknown> {
    return {
        ...input.manifest,
        deploymentId: input.deploymentId,
        parentDeploymentId: input.parentDeploymentId,
        createdAt: (input.now ?? new Date()).toISOString(),
    }
}

export function copyReleaseManifestForRetry(input: {
    manifest: Record<string, unknown>
    deploymentId: string
    parentDeploymentId: string
    now?: Date
}): Record<string, unknown> {
    return {
        ...input.manifest,
        deploymentId: input.deploymentId,
        parentDeploymentId: input.parentDeploymentId,
        createdAt: (input.now ?? new Date()).toISOString(),
    }
}
