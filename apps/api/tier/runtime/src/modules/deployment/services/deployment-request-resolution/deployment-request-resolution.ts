import { isRecord } from '@n0safe-labs/type-guards'

import { canonicalJson } from '@deployer/capabilities'
import { sha256Hex } from '@deployer/shared-utils/hash-node'
import type {
    AutoscalingPolicy,
    AutoSleepSchedule,
    DeploymentBuilderKind,
    DeploymentStrategyOptions,
    EnvVariableScope,
    RuntimeRunnerOptions,
    RuntimeRunnerKind,
    ServiceConfigFile,
    ServicePatch,
    ServicePortMapping,
    ServiceProcess,
    ServiceProviderExecution,
    ServiceSidecar,
    SecurityScanPolicy,
    SupplyChainEvidence,
    SupplyChainPolicy,
} from '@deployer/contracts-entities'
import {
    SERVICE_PROVIDER_EXECUTIONS,
    SERVICE_RUNNER_EXECUTIONS,
    autoscalingPolicySchema,
    autoSleepScheduleSchema,
    runtimeRunnerOptionsSchema,
    serviceConfigFilesSchema,
    servicePatchesSchema,
    servicePodIssues,
    serviceVolumeSourceViolation,
    servicePortMappingsSchema,
    serviceProcessesSchema,
    serviceSidecarsSchema,
} from '@deployer/contracts-entities'
import type { DeploymentTriggerSource } from '@deployer/runtime-contracts/modules/deployment/crud'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import {
    servicePatchesInvalidReason,
    summarizeServicePatches,
    type AppliedServicePatch,
} from '../../builders/service-patches/service-patches'

import { resolveSecurityScanPolicy } from '../deployment-security-scan/deployment-security-scan.policy'
import { resolveSupplyChainPolicy } from '../deployment-supply-chain.policy'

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
    /** PROJ-047: the rest of the probe; each `null` keeps the runner default. */
    readonly healthCheckMethod?: string | null
    readonly healthCheckScheme?: string | null
    readonly healthCheckHost?: string | null
    readonly healthCheckPort?: number | null
    readonly healthCheckStartPeriod?: number | null
    readonly healthCheckExpectedStatus?: number | null
    readonly healthCheckExpectedText?: string | null
    readonly healthCheckCommand?: string | null
    readonly environmentVariables: Record<string, string> | null
    /**
     * C10: the group boundary settings resolved by the trigger's seed (egress mode, range,
     * suffix). Absent on legacy/fake seeds, which keep the platform defaults.
     */
    readonly networkSettings?: {
        readonly egress?: unknown
        readonly range?: unknown
        readonly dnsSuffix?: unknown
        readonly staticDestinations?: readonly string[]
        readonly dnsResolvers?: readonly string[]
        readonly interfaceName?: string | null
    } | null
    /**
     * PROJ-025: keys of `environmentVariables` that are write-only, and the
     * per-key `build|runtime|both` scope. Both decide the build/runtime split;
     * neither may carry a value.
     */
    readonly secretEnvironmentVariables?: readonly string[] | null
    readonly environmentVariableScopes?: Readonly<
        Record<string, EnvVariableScope>
    > | null
    readonly resourceLimits: {
        readonly memory?: string | null
        readonly cpu?: string | null
        readonly reservations?: {
            readonly memory?: string | null
            readonly cpu?: string | null
        } | null
    } | null
    /** PROJ-043: the persisted desired replica count; `null` = the runner's default. */
    readonly replicas?: number | null
    /** PROJ-042: the persisted restart policy; `null` = the runner's default. */
    readonly restartPolicy?: {
        readonly condition?: 'none' | 'on-failure' | 'any'
        readonly maxAttempts?: number
        readonly delaySeconds?: number
    } | null
    readonly metadata?: Record<string, unknown> | null
    /** PROJ-048: process roles (web/worker) of a multi-process service. */
    readonly processes?: readonly ServiceProcess[] | null
    /** PROJ-048: extra container ports / host-port mappings to publish. */
    readonly portMappings?: readonly ServicePortMapping[] | null
    /** POD: extra containers started beside the primary one (compose runner only). */
    readonly sidecars?: readonly ServiceSidecar[] | null
    /** POD: files bind-mounted read-only into the pod containers (compose runner only). */
    readonly configFiles?: readonly ServiceConfigFile[] | null
    /**
     * FEAT-046: file overlays written into the build checkout before the
     * builder detects or guards anything. Re-validated here because this is the
     * last read before the plan is sealed.
     */
    readonly patches?: readonly ServicePatch[] | null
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
    /** Take a managed-database snapshot before the migration (opt-in). */
    readonly preDeploySnapshot: boolean
    /** Refuse to route when no pre-deploy command is configured (opt-in). */
    readonly requirePreDeployMigration: boolean
}

export type ResolvedBuildResources = {
    readonly timeoutSeconds?: number
    readonly cpuCores?: number
    readonly memoryMiB?: number
}

export type ResolvedDeploymentSettings = {
    /** The source the providers receive; structural fields are server-owned. */
    readonly source: DeploymentTriggerSource
    readonly builder: DeploymentBuilderKind | null
    readonly runner: RuntimeRunnerKind | null
    readonly runtimeRunnerOptions: RuntimeRunnerOptions | null
    /** Saved build timeout/CPU/memory metadata; null when the service saved none. */
    readonly buildResources: ResolvedBuildResources | null
    /** DEPLOY-054: pre/post-deploy commands; `null` when the service configures neither. */
    readonly lifecycleCommands: DeployLifecycleCommands | null
    /** FEAT-067: the image-scan gate sealed into the release plan. Always present (disabled by default). */
    readonly securityScan: SecurityScanPolicy
    /**
     * FEAT-046: the overlays the build will apply. They travel with the queue job
     * so a retry applies the same bytes; the manifest records only their hashes.
     */
    readonly patches: readonly ServicePatch[]
    /** Every saved value the plan consumed; the manifest records it. */
    readonly effectiveConfig: Record<string, unknown>
}

const IMAGE_PROVIDER_IDS = new Set(['container-registry', 'artifact-bundle'])

/**
 * PROJ-041: what a SAVED runner id (`services.builder_id`) executes as is decided by
 * the shared executor registry, not by a set re-listed here. A value with no executor
 * is refused with the registry's reason instead of being silently deployed as docker.
 */
function savedRunnerExecution(builderId: string) {
    return Object.hasOwn(SERVICE_RUNNER_EXECUTIONS, builderId)
        ? SERVICE_RUNNER_EXECUTIONS[
              builderId as keyof typeof SERVICE_RUNNER_EXECUTIONS
          ]
        : null
}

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

function resolveBuildResources(
    builderConfig: Record<string, unknown> | null
): ResolvedBuildResources | null {
    const raw = builderConfig?.buildResources
    if (!isRecord(raw)) return null
    const timeoutSeconds = numberField(raw, 'timeoutSeconds')
    const cpuCores = numberField(raw, 'cpuCores')
    const memoryMiB = numberField(raw, 'memoryMiB')
    const validTimeout =
        timeoutSeconds !== null &&
        Number.isInteger(timeoutSeconds) &&
        timeoutSeconds >= 60 &&
        timeoutSeconds <= 7200
            ? timeoutSeconds
            : null
    const validCpu = cpuCores !== null && cpuCores > 0 ? cpuCores : null
    const validMemory =
        memoryMiB !== null && Number.isInteger(memoryMiB) && memoryMiB >= 256
            ? memoryMiB
            : null
    if (validTimeout === null && validCpu === null && validMemory === null) {
        return null
    }
    return {
        ...(validTimeout === null ? {} : { timeoutSeconds: validTimeout }),
        ...(validCpu === null ? {} : { cpuCores: validCpu }),
        ...(validMemory === null ? {} : { memoryMiB: validMemory }),
    }
}

function booleanField(
    record: Record<string, unknown> | null,
    key: string
): boolean | null {
    const value = record?.[key]
    return typeof value === 'boolean' ? value : null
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

/** PROJ-048: stored lists are re-validated so a legacy row cannot widen the plan. */
function parseProcesses(value: unknown): ServiceProcess[] {
    const parsed = serviceProcessesSchema.safeParse(value ?? [])
    return parsed.success ? parsed.data : []
}

function parsePortMappings(value: unknown): ServicePortMapping[] {
    const parsed = servicePortMappingsSchema.safeParse(value ?? [])
    return parsed.success ? parsed.data : []
}

/**
 * POD: the stored sidecars/config files are re-validated (shape AND the
 * cross-entry rules), so a legacy row cannot widen the plan. Errors name a
 * field path and a rule — never a config value or an env value.
 */
function resolvePodConfig(service: SavedServiceConfig): {
    sidecars: ServiceSidecar[]
    configFiles: ServiceConfigFile[]
} {
    const sidecars = serviceSidecarsSchema.safeParse(service.sidecars ?? [])
    if (!sidecars.success) {
        throw new RuntimeInvalid({
            reason: `Service sidecars are invalid at '${sidecars.error.issues
                .map((issue) => issue.path.join('.'))
                .join(', ')}': ${sidecars.error.issues
                .map((issue) => issue.message)
                .join('; ')}`,
        })
    }
    const configFiles = serviceConfigFilesSchema.safeParse(
        service.configFiles ?? []
    )
    if (!configFiles.success) {
        throw new RuntimeInvalid({
            reason: `Service config files are invalid at '${configFiles.error.issues
                .map((issue) => issue.path.join('.'))
                .join(', ')}': ${configFiles.error.issues
                .map((issue) => issue.message)
                .join('; ')}`,
        })
    }
    const issues = servicePodIssues({
        sidecars: sidecars.data,
        configFiles: configFiles.data,
    })
    if (issues.length > 0) {
        throw new RuntimeInvalid({
            reason: `Service pod configuration is invalid: ${issues
                .map((issue) => issue.message)
                .join('; ')}`,
        })
    }
    return { sidecars: sidecars.data, configFiles: configFiles.data }
}

/**
 * FEAT-046: re-parse the stored overlay list before a plan is sealed. The
 * contract already bounded the write, but a legacy/hand-edited row must not
 * reach a build with a path the applier would refuse halfway through.
 */
function resolveServicePatches(value: unknown): ServicePatch[] {
    const parsed = servicePatchesSchema.safeParse(value ?? [])
    if (!parsed.success) {
        throw new RuntimeInvalid({
            reason: servicePatchesInvalidReason(parsed.error),
        })
    }
    return parsed.data
}

/** What the sealed plan records about a config file: identity + hash, never the content. */
function summarizeConfigFile(file: ServiceConfigFile) {
    return {
        name: file.name,
        target: file.target,
        readOnly: file.readOnly !== false,
        sizeBytes: Buffer.byteLength(file.content, 'utf8'),
        sha256: sha256Hex(file.content),
    }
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

    // PROJ-041: a saved provider with no source resolver is refused with the shared
    // registry's reason, not by a check re-listed here.
    const providerExecution: ServiceProviderExecution | null = Object.hasOwn(
        SERVICE_PROVIDER_EXECUTIONS,
        providerId
    )
        ? SERVICE_PROVIDER_EXECUTIONS[
              providerId as keyof typeof SERVICE_PROVIDER_EXECUTIONS
          ]
        : null
    if (providerExecution?.status === 'unavailable') {
        throw new RuntimeInvalid({
            reason: `Service provider '${providerId}' cannot be deployed: ${providerExecution.reason}`,
        })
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

    if (providerId === 'gitea') {
        if (!savedRepositoryUrl) {
            throw new RuntimeInvalid({
                reason: 'Service has no Gitea repository URL saved; configure the source provider before deploying',
            })
        }
        const refs =
            dynamicSource?.sourceType === 'gitea'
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
                  }
                : {}
        return {
            sourceType: 'gitea',
            repositoryUrl: savedRepositoryUrl,
            ...(savedBranch ? { branch: savedBranch } : {}),
            ...refs,
        }
    }

    if (providerId === 'bitbucket') {
        if (!savedRepositoryUrl) {
            throw new RuntimeInvalid({
                reason: 'Service has no Bitbucket repository URL saved; configure the source provider before deploying',
            })
        }
        const refs =
            dynamicSource?.sourceType === 'bitbucket'
                ? {
                      ...(dynamicSource.branch
                          ? { branch: dynamicSource.branch }
                          : {}),
                      ...(dynamicSource.commitSha
                          ? { commitSha: dynamicSource.commitSha }
                          : {}),
                      ...(dynamicSource.pullRequestId
                          ? { pullRequestId: dynamicSource.pullRequestId }
                          : {}),
                  }
                : {}
        return {
            sourceType: 'bitbucket',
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
        // A prebuilt image normally lets the runtime pick its default runner,
        // but a service that explicitly saved a multi-container runner
        // (`compose`) must keep it: otherwise a sidecar pod with registry
        // images would silently become one container.
        const savedExecution = savedRunnerExecution(builderId)
        if (
            savedExecution?.status === 'executable' &&
            savedExecution.runner !== null
        ) {
            return {
                builder: savedExecution.builder ?? 'external',
                runner: savedExecution.runner,
                dockerfilePath,
            }
        }
        return { builder: 'external', runner: null, dockerfilePath }
    }

    const execution = savedRunnerExecution(builderId)

    if (execution?.status === 'unavailable') {
        // PROJ-041: the service was saved with a runner nothing executes. Say so
        // at plan time instead of deploying it as an ordinary docker container.
        throw new RuntimeInvalid({
            reason: `Service runner '${builderId}' cannot be deployed: ${execution.reason}`,
        })
    }

    if (execution?.status === 'executable' && execution.builder !== null) {
        return {
            builder: execution.builder,
            runner: execution.runner,
            dockerfilePath,
        }
    }

    // A runner with no dedicated builder (kubernetes, nomad) still deploys an
    // IMAGE: honor an explicit toolchain or a Dockerfile path, else let the
    // artifact builder auto-detect one. The runner choice itself is explicit.
    if (execution?.status === 'executable' && execution.runner !== null) {
        const explicitRunnerBuilder = stringField(
            service.builderConfig,
            'builder'
        )
        if (
            explicitRunnerBuilder === 'nixpacks' ||
            explicitRunnerBuilder === 'railpack' ||
            explicitRunnerBuilder === 'buildpack' ||
            explicitRunnerBuilder === 'dockerfile'
        ) {
            return {
                builder: explicitRunnerBuilder,
                runner: execution.runner,
                dockerfilePath,
            }
        }
        if (dockerfilePath) {
            return {
                builder: 'dockerfile',
                runner: execution.runner,
                dockerfilePath,
            }
        }
        return { builder: null, runner: execution.runner, dockerfilePath }
    }

    // A manual service may pin a toolchain explicitly (`builder: 'nixpacks'`).
    // Detection picks nixpacks anyway for a language manifest, but this is what
    // lets the operator choose railpack/buildpack or force the Dockerfile path.
    const explicitBuilder = stringField(service.builderConfig, 'builder')
    if (
        explicitBuilder === 'nixpacks' ||
        explicitBuilder === 'railpack' ||
        explicitBuilder === 'buildpack' ||
        explicitBuilder === 'dockerfile'
    ) {
        return {
            builder: explicitBuilder,
            runner: explicitBuilder,
            dockerfilePath,
        }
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

const DEPLOYMENT_STRATEGY_MODES = new Set([
    'rolling',
    'recreate',
    'blue-green',
    'canary',
])

/** The resolved scale-to-zero policy carried in the sealed plan. */
export type ResolvedAutoSleepPolicy = {
    readonly enabled: boolean
    readonly idleSeconds?: number
    readonly schedule?: AutoSleepSchedule
    /** Explicit only when an environment opts into stable-environment sleep. */
    readonly applyTo?: 'previews' | 'all'
}

/**
 * Merge an auto-sleep schedule field by field: the environment override wins
 * for every key it names, while keys it omits keep the service default. A
 * `null` override clears the inherited schedule. The merged value is re-parsed
 * so a legacy or hand-edited row cannot put an unreadable window in a plan; an
 * invalid schedule is dropped and the regular idle timeout applies.
 */
function resolveAutoSleepSchedule(
    base: unknown,
    override: unknown
): AutoSleepSchedule | null {
    if (override === null) return null
    const baseRecord = isRecord(base) ? base : null
    const overrideRecord = isRecord(override) ? override : null
    if (baseRecord === null && overrideRecord === null) return null

    const stringFieldOrBase = (key: 'timezone' | 'start' | 'end') => {
        const fromOverride = overrideRecord?.[key]
        if (typeof fromOverride === 'string') return fromOverride
        const fromBase = baseRecord?.[key]
        return typeof fromBase === 'string' ? fromBase : undefined
    }
    const overrideDays = overrideRecord?.days
    const baseDays = baseRecord?.days
    const days = Array.isArray(overrideDays)
        ? overrideDays.filter(
              (entry): entry is number => typeof entry === 'number'
          )
        : Array.isArray(baseDays)
          ? baseDays.filter(
                (entry): entry is number => typeof entry === 'number'
            )
          : undefined
    const timezone = stringFieldOrBase('timezone')
    const start = stringFieldOrBase('start')
    const end = stringFieldOrBase('end')

    const parsed = autoSleepScheduleSchema.safeParse({
        ...(timezone === undefined ? {} : { timezone }),
        ...(start === undefined ? {} : { start }),
        ...(end === undefined ? {} : { end }),
        ...(days === undefined ? {} : { days }),
    })
    return parsed.success ? parsed.data : null
}

/**
 * The scale-to-zero policy for ONE deployment: the environment override wins
 * over the service default, field by field, so an environment can change only
 * the idle window or only the schedule. Absent means the platform default
 * (previews sleep; the sweeper supplies the idle timeout). An explicit
 * `enabled: false` keeps the workload warm.
 */
function resolveAutoSleepPolicy(
    builderConfig: Record<string, unknown> | null,
    environment: string | null | undefined
): ResolvedAutoSleepPolicy | null {
    const base = isRecord(builderConfig?.autoSleep)
        ? builderConfig.autoSleep
        : null
    const environmentName = (environment ?? '').trim().toLowerCase()
    const overrides = isRecord(builderConfig?.environmentAutoSleep)
        ? builderConfig.environmentAutoSleep
        : null
    const override =
        environmentName !== '' && isRecord(overrides)
            ? overrides[environmentName]
            : undefined
    const overrideRecord = isRecord(override) ? override : null
    const merged = {
        ...(base ?? {}),
        ...(overrideRecord ?? {}),
    }
    if (Object.keys(merged).length === 0) return null

    const idleSeconds = numberField(merged, 'idleSeconds')
    const schedule = resolveAutoSleepSchedule(
        base?.schedule,
        overrideRecord !== null && Object.hasOwn(overrideRecord, 'schedule')
            ? overrideRecord.schedule
            : undefined
    )
    return {
        enabled: typeof merged.enabled === 'boolean' ? merged.enabled : true,
        ...(idleSeconds !== null &&
        Number.isInteger(idleSeconds) &&
        idleSeconds > 0
            ? { idleSeconds }
            : {}),
        ...(schedule === null ? {} : { schedule }),
        // `previews` is the platform default: leaving it implicit keeps an
        // existing sealed manifest's shape unchanged. `all` must be explicit,
        // because that is the field the sweeper switches on.
        ...(merged.applyTo === 'all' ? { applyTo: 'all' as const } : {}),
    }
}

/**
 * The service-level autoscaling policy. It is intentionally not per
 * environment: the operator sets one intention for the service, and the runtime
 * resolves the environment's replica bounds when it acts. A malformed stored
 * object is dropped rather than sealed, so a hand-edited row cannot make the
 * autoscaler act on impossible bounds.
 */
function resolveAutoscalingPolicy(
    builderConfig: Record<string, unknown> | null
): AutoscalingPolicy | null {
    const parsed = autoscalingPolicySchema.safeParse(builderConfig?.autoscaling)
    return parsed.success ? parsed.data : null
}

/**
 * The rollout strategy for ONE deployment: the target environment's override
 * wins over the service default, and only the knobs the mode reads are carried.
 * An unknown stored value falls back to the safe default instead of propagating
 * a mode no runner implements.
 */
function resolveDeploymentStrategy(
    builderConfig: Record<string, unknown> | null,
    environment: string | null | undefined
): DeploymentStrategyOptions {
    const environmentName = (environment ?? '').trim().toLowerCase()
    const overrides = isRecord(builderConfig?.environmentStrategies)
        ? builderConfig.environmentStrategies
        : null
    const override =
        environmentName !== '' && isRecord(overrides)
            ? overrides[environmentName]
            : undefined
    const declared =
        typeof override === 'string'
            ? override
            : stringField(builderConfig, 'strategy')
    const mode =
        declared !== null && DEPLOYMENT_STRATEGY_MODES.has(declared)
            ? (declared as DeploymentStrategyOptions['mode'])
            : 'rolling'
    const options = isRecord(builderConfig?.strategyOptions)
        ? builderConfig.strategyOptions
        : null
    const progressDeadlineSeconds = numberField(
        options,
        'progressDeadlineSeconds'
    )
    const drainSeconds = numberField(options, 'drainSeconds')
    const canaryPauseSeconds = numberField(options, 'canaryPauseSeconds')
    const canaryWeight = numberField(options, 'canaryWeight')
    const rawSteps = options?.canarySteps
    const canarySteps = Array.isArray(rawSteps)
        ? rawSteps
              .flatMap((entry) => {
                  if (!isRecord(entry)) return []
                  const weight = numberField(entry, 'weight')
                  if (weight === null || weight < 1 || weight > 100) return []
                  const pauseSeconds = numberField(entry, 'pauseSeconds')
                  return [
                      {
                          weight: Math.trunc(weight),
                          ...(pauseSeconds !== null && pauseSeconds >= 0
                              ? { pauseSeconds: Math.trunc(pauseSeconds) }
                              : {}),
                      },
                  ]
              })
              .slice(0, 10)
        : []
    const maxUnavailable = numberField(options, 'maxUnavailable')
    const maxSurge = numberField(options, 'maxSurge')
    return {
        mode,
        ...(progressDeadlineSeconds !== null && progressDeadlineSeconds > 0
            ? { progressDeadlineSeconds: Math.trunc(progressDeadlineSeconds) }
            : {}),
        ...(drainSeconds !== null && drainSeconds >= 0
            ? { drainSeconds: Math.trunc(drainSeconds) }
            : {}),
        ...(canaryPauseSeconds !== null && canaryPauseSeconds >= 0
            ? { canaryPauseSeconds: Math.trunc(canaryPauseSeconds) }
            : {}),
        ...(canaryWeight !== null && canaryWeight >= 1 && canaryWeight <= 99
            ? { canaryWeight: Math.trunc(canaryWeight) }
            : {}),
        ...(canarySteps.length > 0 ? { canarySteps } : {}),
        ...(maxUnavailable !== null && maxUnavailable >= 0
            ? { maxUnavailable: Math.trunc(maxUnavailable) }
            : {}),
        ...(maxSurge !== null && maxSurge >= 0
            ? { maxSurge: Math.trunc(maxSurge) }
            : {}),
    }
}

/** The static builder's inputs, or null for every other builder. */
function resolveStaticSite(
    builder: string | null,
    builderConfig: Record<string, unknown> | null
): {
    buildCommand?: string
    outputDir?: string
    indexFile?: string
    errorPage?: string
    buildImage?: string
    spaFallback?: boolean
    trailingSlash?: 'always' | 'never' | 'ignore'
    cleanUrls?: boolean
    cacheControl?: {
        default?: string
        assets?: string
    }
    headers?: Record<string, string>
    redirects?: {
        from: string
        to: string
        status: 301 | 302 | 307 | 308
    }[]
} | null {
    if (builder !== 'static') return null
    const buildCommand = stringField(builderConfig, 'buildCommand')
    const outputDir = stringField(builderConfig, 'outputDir')
    const indexFile = stringField(builderConfig, 'indexFile')
    const errorPage = stringField(builderConfig, 'errorPage')
    const buildImage = stringField(builderConfig, 'buildImage')
    const spaFallback = booleanField(builderConfig, 'spaFallback')
    const cleanUrls = booleanField(builderConfig, 'cleanUrls')
    const declaredTrailingSlash = stringField(builderConfig, 'trailingSlash')
    const trailingSlash =
        declaredTrailingSlash === 'always' ||
        declaredTrailingSlash === 'never' ||
        declaredTrailingSlash === 'ignore'
            ? declaredTrailingSlash
            : null
    const rawCacheControl = isRecord(builderConfig?.cacheControl)
        ? builderConfig.cacheControl
        : null
    const cacheDefault = stringField(rawCacheControl, 'default')
    const cacheAssets = stringField(rawCacheControl, 'assets')
    const cacheControl =
        rawCacheControl === null
            ? null
            : {
                  ...(cacheDefault === null ? {} : { default: cacheDefault }),
                  ...(cacheAssets === null ? {} : { assets: cacheAssets }),
              }
    const rawHeaders = isRecord(builderConfig?.headers)
        ? builderConfig.headers
        : null
    const headers =
        rawHeaders === null
            ? null
            : Object.fromEntries(
                  Object.entries(rawHeaders).filter(
                      (entry): entry is [string, string] =>
                          typeof entry[1] === 'string'
                  )
              )
    const rawRedirects = Array.isArray(builderConfig?.redirects)
        ? builderConfig.redirects
        : []
    const redirects: {
        from: string
        to: string
        status: 301 | 302 | 307 | 308
    }[] = rawRedirects.flatMap((candidate) => {
        if (!isRecord(candidate)) return []
        const from = typeof candidate.from === 'string' ? candidate.from : null
        const to = typeof candidate.to === 'string' ? candidate.to : null
        const status =
            candidate.status === 302 ||
            candidate.status === 307 ||
            candidate.status === 308
                ? candidate.status
                : 301
        return from === null || to === null ? [] : [{ from, to, status }]
    })
    if (
        buildCommand === null &&
        outputDir === null &&
        indexFile === null &&
        errorPage === null &&
        buildImage === null &&
        spaFallback === null &&
        trailingSlash === null &&
        cleanUrls === null &&
        (cacheControl === null || Object.keys(cacheControl).length === 0) &&
        (headers === null || Object.keys(headers).length === 0) &&
        redirects.length === 0
    ) {
        return null
    }
    return {
        ...(buildCommand === null ? {} : { buildCommand }),
        ...(outputDir === null ? {} : { outputDir }),
        ...(indexFile === null ? {} : { indexFile }),
        ...(errorPage === null ? {} : { errorPage }),
        ...(buildImage === null ? {} : { buildImage }),
        ...(spaFallback === null ? {} : { spaFallback }),
        ...(trailingSlash === null ? {} : { trailingSlash }),
        ...(cleanUrls === null ? {} : { cleanUrls }),
        ...(cacheControl === null || Object.keys(cacheControl).length === 0
            ? {}
            : { cacheControl }),
        ...(headers === null || Object.keys(headers).length === 0
            ? {}
            : { headers }),
        ...(redirects.length === 0 ? {} : { redirects }),
    }
}

function resolveKubernetesRunnerOptions(
    builderConfig: Record<string, unknown> | null
): {
    namespace: string | null
    deploymentName: string | null
    serviceAccountName: string | null
} | null {
    const namespace = stringField(builderConfig, 'namespace')
    const deploymentName = stringField(builderConfig, 'deploymentName')
    const serviceAccountName = stringField(builderConfig, 'serviceAccountName')
    if (
        namespace === null &&
        deploymentName === null &&
        serviceAccountName === null
    ) {
        return null
    }
    return { namespace, deploymentName, serviceAccountName }
}

function resolveNomadRunnerOptions(
    builderConfig: Record<string, unknown> | null
): {
    jobName: string | null
    datacenter: string | null
    nomadNamespace: string | null
} | null {
    const jobName = stringField(builderConfig, 'jobName')
    const datacenter = stringField(builderConfig, 'datacenter')
    const nomadNamespace = stringField(builderConfig, 'nomadNamespace')
    if (jobName === null && datacenter === null && nomadNamespace === null) {
        return null
    }
    return { jobName, datacenter, nomadNamespace }
}

function resolveRuntimeRunnerOptions(input: {
    runner: RuntimeRunnerKind | null
    startCommand: string | null
    networkMode: string | null
    cpuShares: number | null
    memoryLimitBytes: number | null
    cpuReservationShares: number | null
    memoryReservationBytes: number | null
    replicas: number | null
    restartPolicy: SavedServiceConfig['restartPolicy']
    stopGraceSeconds: number | null
    healthCheckRetries: number | null
    deploymentStrategy: DeploymentStrategyOptions
    autoSleep: ResolvedAutoSleepPolicy | null
    autoscaling: AutoscalingPolicy | null
    staticSite: ReturnType<typeof resolveStaticSite>
    composeFile: string | null
    composeProfiles: readonly string[]
    processes: ServiceProcess[]
    portMappings: ServicePortMapping[]
    sidecars: ServiceSidecar[]
    configFiles: ServiceConfigFile[]
    updateConfig: Record<string, unknown> | null
    mounts: NonNullable<RuntimeRunnerOptions['mounts']>
    placement: NonNullable<RuntimeRunnerOptions['placement']> | null
    supplyChain: SupplyChainPolicy
    kubernetes: {
        namespace: string | null
        deploymentName: string | null
        serviceAccountName: string | null
    } | null
    nomad: {
        jobName: string | null
        datacenter: string | null
        nomadNamespace: string | null
    } | null
}): RuntimeRunnerOptions | null {
    const runner = input.runner ?? 'docker'
    const allowedNetworkModes = new Set(['bridge', 'host', 'overlay'])
    const networkMode =
        input.networkMode && allowedNetworkModes.has(input.networkMode)
            ? (input.networkMode as 'bridge' | 'host' | 'overlay')
            : undefined
    const restart = input.restartPolicy ?? null
    const updateParallelism = numberField(input.updateConfig, 'parallelism')
    const updateDelayMs = numberField(input.updateConfig, 'delayMs')
    const updateMonitorMs = numberField(input.updateConfig, 'monitorMs')
    const updateMaxFailureRatio = numberField(
        input.updateConfig,
        'maxFailureRatio'
    )

    const options: Record<string, unknown> = {
        runner,
        ...(input.startCommand ? { startupCommand: input.startCommand } : {}),
        ...(networkMode ? { networkMode } : {}),
        ...(input.replicas !== null ? { replicas: input.replicas } : {}),
        ...(input.cpuShares !== null ? { cpuShares: input.cpuShares } : {}),
        ...(input.memoryLimitBytes !== null
            ? { memoryLimitBytes: input.memoryLimitBytes }
            : {}),
        ...(input.cpuReservationShares !== null
            ? { cpuReservationShares: input.cpuReservationShares }
            : {}),
        ...(input.memoryReservationBytes !== null
            ? { memoryReservationBytes: input.memoryReservationBytes }
            : {}),
        ...(restart?.condition ? { restartPolicy: restart.condition } : {}),
        ...(typeof restart?.maxAttempts === 'number'
            ? { restartMaxAttempts: restart.maxAttempts }
            : {}),
        ...(typeof restart?.delaySeconds === 'number'
            ? { restartDelaySeconds: restart.delaySeconds }
            : {}),
        ...(input.stopGraceSeconds !== null
            ? { stopGraceSeconds: input.stopGraceSeconds }
            : {}),
        ...(input.healthCheckRetries !== null
            ? { healthCheckMaxRetries: input.healthCheckRetries }
            : {}),
        deploymentStrategy: input.deploymentStrategy,
        ...(input.autoSleep === null ? {} : { autoSleep: input.autoSleep }),
        ...(input.autoscaling === null
            ? {}
            : { autoscaling: input.autoscaling }),
        ...(input.staticSite === null ? {} : { staticSite: input.staticSite }),
        ...(runner === 'kubernetes' && input.kubernetes !== null
            ? {
                  kubernetes: {
                      ...(input.kubernetes.namespace === null
                          ? {}
                          : { namespace: input.kubernetes.namespace }),
                      ...(input.kubernetes.deploymentName === null
                          ? {}
                          : {
                                deploymentName: input.kubernetes.deploymentName,
                            }),
                      ...(input.kubernetes.serviceAccountName === null
                          ? {}
                          : {
                                serviceAccountName:
                                    input.kubernetes.serviceAccountName,
                            }),
                  },
              }
            : {}),
        ...(runner === 'nomad' && input.nomad !== null
            ? {
                  nomad: {
                      ...(input.nomad.jobName === null
                          ? {}
                          : { jobName: input.nomad.jobName }),
                      ...(input.nomad.datacenter === null
                          ? {}
                          : { datacenter: input.nomad.datacenter }),
                      ...(input.nomad.nomadNamespace === null
                          ? {}
                          : { nomadNamespace: input.nomad.nomadNamespace }),
                  },
              }
            : {}),
        ...(runner !== 'docker_compose' ||
        (input.composeFile === null && input.composeProfiles.length === 0)
            ? {}
            : {
                  dockerCompose: {
                      ...(input.composeFile === null
                          ? {}
                          : { composeFile: input.composeFile }),
                      ...(input.composeProfiles.length === 0
                          ? {}
                          : { profiles: [...input.composeProfiles] }),
                  },
              }),
        ...(input.processes.length > 0 ? { processes: input.processes } : {}),
        ...(input.portMappings.length > 0
            ? { portMappings: input.portMappings }
            : {}),
        ...(input.sidecars.length > 0 ? { sidecars: input.sidecars } : {}),
        ...(input.configFiles.length > 0
            ? { configFiles: input.configFiles }
            : {}),
        ...(updateParallelism !== null ? { updateParallelism } : {}),
        ...(updateDelayMs !== null ? { updateDelayMs } : {}),
        ...(stringField(input.updateConfig, 'order') !== null
            ? {
                  updateOrder: stringField(input.updateConfig, 'order'),
              }
            : {}),
        ...(stringField(input.updateConfig, 'failureAction') !== null
            ? {
                  updateFailureAction: stringField(
                      input.updateConfig,
                      'failureAction'
                  ),
              }
            : {}),
        ...(updateMonitorMs !== null ? { updateMonitorMs } : {}),
        ...(updateMaxFailureRatio !== null ? { updateMaxFailureRatio } : {}),
        ...(input.mounts.length > 0 ? { mounts: input.mounts } : {}),
        ...(input.placement === null ? {} : { placement: input.placement }),
        supplyChain: input.supplyChain,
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
    const preDeploySnapshot =
        booleanField(builderConfig, 'preDeploySnapshot') === true
    const requirePreDeployMigration =
        booleanField(builderConfig, 'requirePreDeployMigration') === true
    if (
        !preDeployCommand &&
        !postDeployCommand &&
        !preDeploySnapshot &&
        !requirePreDeployMigration
    ) {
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
        preDeploySnapshot,
        requirePreDeployMigration,
    }
}

export function parsePlacement(
    builderConfig: Record<string, unknown> | null
): NonNullable<RuntimeRunnerOptions['placement']> | null {
    const raw = builderConfig?.placement
    if (raw === null || typeof raw !== 'object') return null
    const record = raw as Record<string, unknown>
    const constraints = Array.isArray(record.constraints)
        ? record.constraints.filter(
              (entry): entry is string =>
                  typeof entry === 'string' && entry.trim() !== ''
          )
        : []
    const regions = Array.isArray(record.regions)
        ? record.regions.filter(
              (entry): entry is string =>
                  typeof entry === 'string' && entry.trim() !== ''
          )
        : []
    const strategy =
        record.strategy === 'spread' || record.strategy === 'none'
            ? record.strategy
            : undefined
    const allowCrossRegionFailover = record.allowCrossRegionFailover === true
    if (
        constraints.length === 0 &&
        regions.length === 0 &&
        strategy === undefined &&
        !allowCrossRegionFailover
    ) {
        return null
    }
    return {
        constraints,
        ...(strategy === undefined ? {} : { strategy }),
        ...(regions.length === 0 ? {} : { regions }),
        ...(allowCrossRegionFailover ? { allowCrossRegionFailover: true } : {}),
    }
}

export function parseVolumeMounts(
    builderConfig: Record<string, unknown> | null
): NonNullable<RuntimeRunnerOptions['mounts']> {
    const raw = builderConfig?.volumeMounts
    if (!Array.isArray(raw)) return []
    return raw.flatMap((entry) => {
        if (entry === null || typeof entry !== 'object') return []
        const row = entry as Record<string, unknown>
        // The setting row calls it `kind`; the applied builderConfig stores the runner shape (`type`).
        const kind = row.kind ?? row.type
        const source = row.source
        const target = row.target
        if (
            (kind !== 'volume' && kind !== 'bind' && kind !== 'tmpfs') ||
            typeof source !== 'string' ||
            source.trim() === '' ||
            typeof target !== 'string' ||
            target.trim() === '' ||
            serviceVolumeSourceViolation({ type: kind, source }) !== null
        ) {
            return []
        }
        return [
            {
                type: kind,
                source: source.trim(),
                target: target.trim(),
                ...(row.readOnly === true ? { readOnly: true } : {}),
            },
        ]
    })
}

function resolveEffectiveConfig(input: {
    service: SavedServiceConfig
    source: DeploymentTriggerSource
    builder: ResolvedDeploymentSettings['builder']
    runner: RuntimeRunnerKind | null
    dockerfilePath: string | null
    buildResources: ResolvedBuildResources | null
    lifecycleCommands: DeployLifecycleCommands | null
    sidecars: ServiceSidecar[]
    configFiles: ServiceConfigFile[]
    patches: readonly ServicePatch[]
    network: WorkloadNetworkSettings | null
}): Record<string, unknown> {
    const providerConfig = input.service.providerConfig
    const builderConfig = input.service.builderConfig
    const ports = numberArrayField(builderConfig, 'ports')
    const port = input.service.port ?? ports[0] ?? null
    const processes = parseProcesses(input.service.processes)
    const portMappings = parsePortMappings(input.service.portMappings)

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
        // PROJ-046: the watch list the push gate evaluated is part of the plan, so the
        // sealed manifest explains why this release exists (an empty list = every push).
        watchPaths: stringArrayField(providerConfig, 'watchPaths'),
        builder: input.builder,
        runner: input.runner,
        port,
        ports,
        processes,
        portMappings,
        sidecars: input.sidecars,
        // Content is deliberately replaced by its hash: the manifest is a plan,
        // not a copy of every mounted file.
        configFiles: input.configFiles.map(summarizeConfigFile),
        // FEAT-046: same rule for build overlays. Omitted when empty so a
        // service that never used patches keeps its existing plan shape/hash.
        ...(input.patches.length === 0
            ? {}
            : {
                  patches: summarizeServicePatches(input.patches),
              }),
        healthCheck: {
            path: input.service.healthCheckPath,
            intervalSeconds: input.service.healthCheckInterval,
            timeoutSeconds: input.service.healthCheckTimeout,
            retries: input.service.healthCheckRetries,
            // PROJ-047: the probe shape. `null` is "use the executor default".
            method: input.service.healthCheckMethod ?? null,
            scheme: input.service.healthCheckScheme ?? null,
            host: input.service.healthCheckHost ?? null,
            // A probe with no dedicated port targets the service's own port (docs: probe port
            // "dedicated port, else the service port"); null here made the gate poll a
            // container healthcheck that the image does not define.
            port: input.service.healthCheckPort ?? input.service.port ?? null,
            startPeriodSeconds: input.service.healthCheckStartPeriod ?? null,
            expectedStatus: input.service.healthCheckExpectedStatus ?? null,
            expectedText: input.service.healthCheckExpectedText ?? null,
            command: input.service.healthCheckCommand ?? null,
        },
        startCommand: stringField(builderConfig, 'startCommand'),
        args: stringArrayField(builderConfig, 'args'),
        volumes: stringArrayField(builderConfig, 'volumeMounts'),
        mounts: parseVolumeMounts(builderConfig),
        placement: parsePlacement(builderConfig),
        secretRefs: stringArrayField(builderConfig, 'secretRefs'),
        networkMode: stringField(builderConfig, 'networkMode'),
        ...(input.buildResources === null
            ? {}
            : { buildResources: input.buildResources }),
        lifecycleCommands: input.lifecycleCommands,
        replicas: input.service.replicas ?? null,
        restartPolicy: input.service.restartPolicy ?? null,
        resources: {
            cpu: input.service.resourceLimits?.cpu ?? null,
            memory: input.service.resourceLimits?.memory ?? null,
            reservations: input.service.resourceLimits?.reservations ?? null,
        },
        ...(input.network === null ? {} : { network: input.network }),
    }
}

/**
 * C10: the boundary network the runner enforces. The mode is the `network.egress` group
 * setting; the interface/destinations are operator values, never guessed from a running
 * container. `platform` is the fallback so a service with no boundary keeps today's NAT.
 */
export type WorkloadNetworkSettings = {
    readonly egress: {
        readonly mode: 'platform' | 'static' | 'none'
        readonly interfaceName: string
        readonly subnet: string | null
        readonly staticDestinations: readonly string[]
        readonly dnsResolvers: readonly string[]
    }
    readonly range: string | null
    readonly dnsSuffix: string | null
}

const DEFAULT_EGRESS_INTERFACE = 'eth0'
const DEFAULT_DNS_RESOLVERS = ['1.1.1.1', '8.8.8.8'] as const

function stringList(value: unknown): string[] {
    if (Array.isArray(value)) {
        return value
            .filter((entry): entry is string => typeof entry === 'string')
            .map((entry) => entry.trim())
            .filter((entry) => entry !== '')
    }
    if (typeof value === 'string') {
        return value
            .split(',')
            .map((entry) => entry.trim())
            .filter((entry) => entry !== '')
    }
    return []
}

/**
 * Resolve the `network.*` boundary values into the shape the runners seal. Static
 * destinations come from the group setting/env; an empty list leaves the mode
 * enforceable=false, which the runner refuses rather than deploying an open network
 * labelled "static".
 */
export function resolveWorkloadNetworkSettings(
    input: SavedServiceConfig['networkSettings']
): WorkloadNetworkSettings | null {
    if (input === null || input === undefined) return null
    const rawMode = typeof input.egress === 'string' ? input.egress : 'platform'
    const mode: WorkloadNetworkSettings['egress']['mode'] =
        rawMode === 'static' || rawMode === 'none' ? rawMode : 'platform'
    const staticDestinations = [
        ...new Set([
            ...stringList(input.staticDestinations),
            // eslint-disable-next-line turbo/no-undeclared-env-vars -- operator knob, not a build input
            ...stringList(process.env.DEPLOYER_EGRESS_STATIC_DESTINATIONS),
        ]),
    ].sort()
    const dnsResolvers = [
        ...new Set([
            ...stringList(input.dnsResolvers),
            ...(input.dnsResolvers === undefined
                ? [...DEFAULT_DNS_RESOLVERS]
                : []),
        ]),
    ]
    const configuredInterface =
        typeof input.interfaceName === 'string' &&
        input.interfaceName.trim() !== ''
            ? input.interfaceName.trim()
            : undefined
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- operator knob, not a build input
    const envInterface = process.env.DEPLOYER_EGRESS_INTERFACE?.trim()
    const interfaceName =
        configuredInterface !== undefined && configuredInterface !== ''
            ? configuredInterface
            : envInterface !== undefined && envInterface !== ''
              ? envInterface
              : DEFAULT_EGRESS_INTERFACE
    return {
        egress: {
            mode,
            interfaceName,
            subnet:
                typeof input.range === 'string' && input.range.trim() !== ''
                    ? input.range.trim()
                    : null,
            staticDestinations,
            dnsResolvers,
        },
        range:
            typeof input.range === 'string' && input.range.trim() !== ''
                ? input.range.trim()
                : null,
        dnsSuffix:
            typeof input.dnsSuffix === 'string' && input.dnsSuffix.trim() !== ''
                ? input.dnsSuffix.trim()
                : null,
    }
}

/**
 * DEPLOY-002: one resolution used by the trigger and (later) the dry-run. Throws
 * `RuntimeInvalid` with an actionable reason when the saved service cannot deploy.
 */
export function resolveDeploymentRequest(input: {
    service: SavedServiceConfig
    source?: DeploymentTriggerSource | undefined
    /** The target environment, so its strategy override is applied. */
    environment?: string | null | undefined
}): ResolvedDeploymentSettings {
    const source = resolveSource(input.service, input.source)
    const { builder, runner, dockerfilePath } = resolveBuilderAndRunner(
        input.service,
        source
    )
    const { sidecars, configFiles } = resolvePodConfig(input.service)
    const patches = resolveServicePatches(input.service.patches)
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
    const buildResources = resolveBuildResources(builderConfig)
    const securityScan = resolveSecurityScanPolicy(builderConfig?.securityScan)
    const deploymentStrategy = resolveDeploymentStrategy(
        builderConfig,
        input.environment
    )
    const autoSleep = resolveAutoSleepPolicy(builderConfig, input.environment)
    const autoscaling = resolveAutoscalingPolicy(builderConfig)
    const staticSite = resolveStaticSite(builder, builderConfig)
    const composeFile = stringField(builderConfig, 'composeFile')
    const composeProfiles = stringArrayField(builderConfig, 'profiles')
    const cpuShares =
        parseCpuCount(resourceLimits?.cpu ?? null) ??
        numberField(declaredResources, 'cpus')
    const memoryLimitBytes =
        parseMemoryBytes(resourceLimits?.memory ?? null) ??
        parseMemoryBytes(stringField(declaredResources, 'memory'))
    // PROJ-042: a reservation is what the scheduler counts against a node; absent
    // means "the limit is the reservation", which the runner implements.
    const cpuReservationShares = parseCpuCount(
        resourceLimits?.reservations?.cpu ?? null
    )
    const memoryReservationBytes = parseMemoryBytes(
        resourceLimits?.reservations?.memory ?? null
    )
    // PROJ-043: the persisted count is the desired state; the configuration
    // resolver clamps it into the environment's bounds later (DEPLOY-060).
    const replicas =
        typeof input.service.replicas === 'number' &&
        Number.isInteger(input.service.replicas) &&
        input.service.replicas >= 0
            ? input.service.replicas
            : null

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
            cpuReservationShares,
            memoryReservationBytes,
            replicas,
            restartPolicy: input.service.restartPolicy ?? null,
            stopGraceSeconds: numberField(
                builderConfig,
                'gracefulShutdownSeconds'
            ),
            deploymentStrategy,
            autoSleep,
            autoscaling,
            staticSite,
            composeFile,
            composeProfiles,
            healthCheckRetries: input.service.healthCheckRetries,
            processes: parseProcesses(input.service.processes),
            portMappings: parsePortMappings(input.service.portMappings),
            sidecars,
            configFiles,
            updateConfig: isRecord(builderConfig)
                ? ((builderConfig.updateConfig as Record<
                      string,
                      unknown
                  > | null) ?? null)
                : null,
            mounts: parseVolumeMounts(builderConfig),
            placement: parsePlacement(builderConfig),
            supplyChain: resolveSupplyChainPolicy(builderConfig?.supplyChain),
            kubernetes: resolveKubernetesRunnerOptions(builderConfig),
            nomad: resolveNomadRunnerOptions(builderConfig),
        }),
        buildResources,
        lifecycleCommands,
        securityScan,
        patches,
        effectiveConfig: resolveEffectiveConfig({
            service: input.service,
            source,
            builder,
            runner,
            dockerfilePath,
            buildResources,
            lifecycleCommands,
            sidecars,
            configFiles,
            patches,
            network: resolveWorkloadNetworkSettings(
                input.service.networkSettings
            ),
        }),
    }
}

// ─── Build inputs (DEPLOY-048) ─────────────────────────────────────────────

/**
 * Build-time inputs declared on the saved service: literal `ARG` values, the secret ids whose
 * VALUES come from this environment, and — PROJ-025 — every environment key scoped `build` or
 * `both`. A declared secret with no value is refused here, before a worker starts, instead of
 * building an image that silently lacks its token.
 *
 * The same call returns the environment the workload actually runs with: a `build`-only key is
 * removed from it. That split is the whole point of the scope, so the two halves are computed
 * together and cannot drift.
 */
export function resolveBuildInputs(input: {
    builderConfig: Record<string, unknown> | null
    environment: Record<string, string>
    /** PROJ-025: `key → build|runtime|both`; absent = `runtime`. */
    scopes?: Readonly<Record<string, EnvVariableScope>> | null
    /** PROJ-025: a `build`-scoped secret goes to the builder as a BuildKit secret. */
    secretKeys?: readonly string[] | null
}): {
    buildArgs: Record<string, string>
    buildSecrets: Record<string, string>
    /** The workload's env: every key whose scope is not `build`. */
    runtimeEnvironment: Record<string, string>
} {
    const declaredArgs = input.builderConfig?.buildArgs
    const buildArgs: Record<string, string> = isRecord(declaredArgs)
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

    const secrets = new Set(input.secretKeys ?? [])
    const runtimeEnvironment: Record<string, string> = {}
    for (const [key, value] of Object.entries(input.environment)) {
        const scope = input.scopes?.[key] ?? 'runtime'
        if (scope === 'build' || scope === 'both') {
            // A reference is resolved by the env resolver for the workload, not
            // for the builder: passing the literal `${{…}}` to `--build-arg`
            // would bake it into the image as text.
            if (value.includes('${{')) {
                throw new RuntimeInvalid({
                    reason: `'${key}' is scoped ${scope} but its value is a reference; a build input must be a literal`,
                })
            }
            // A secret is mounted as a BuildKit secret; a non-secret value is an
            // ARG. A literal declared in the builder config wins, so a saved
            // value is never silently overridden by a same-named variable.
            if (secrets.has(key)) {
                buildSecrets[key] ??= value
            } else {
                buildArgs[key] ??= value
            }
        }
        if (scope !== 'build') runtimeEnvironment[key] = value
    }
    return { buildArgs, buildSecrets, runtimeEnvironment }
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
        /** FEAT-067: the image-scan gate the build result is evaluated against. */
        securityScan?: SecurityScanPolicy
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
    /**
     * FEAT-046: the overlays actually written into the checkout, merged after the
     * build context exists. Paths + SHA-256 only; the content never leaves the
     * `service_patches` row.
     */
    patches?: {
        applied: readonly AppliedServicePatch[]
        recordedAt: string
    }
    /**
     * C10: the SBOM + cosign evidence the builder recorded after this release's image
     * existed. Absent for releases built before the gate (or with the policy off).
     */
    supplyChain?: SupplyChainEvidence
    planHash: string
}

const sha256 = sha256Hex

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

/**
 * PROJ-030: a config snapshot is the resolved effective config plus the
 * environment's key → sha256 map, so nothing in it can be a secret.
 */
export type DeployableConfigSnapshot = {
    readonly effectiveConfig: Record<string, unknown>
    readonly environmentVariables: Record<string, { readonly hash: string }>
}

/** `{ KEY: value }` → the manifest's `{ KEY: { ref, hash } }`; the value never leaves this call. */
export function hashEnvironmentVariables(
    values: Record<string, string>
): Record<string, { ref: string; hash: string }> {
    return Object.fromEntries(
        Object.entries(values).map(([key, value]) => [
            key,
            { ref: `env:${key}`, hash: sha256(value) },
        ])
    )
}

/**
 * The source's STRUCTURAL fields only. A manifest records the ref a run built
 * (`commitSha`, PR, upload file), which changes on every deploy and is not
 * configuration: keeping it would make the badge appear after every commit.
 */
function stableSource(source: unknown): unknown {
    if (!isRecord(source)) return source
    const stable: Record<string, unknown> = {}
    for (const key of ['sourceType', 'repositoryUrl', 'branch'] as const) {
        if (source[key] !== undefined) stable[key] = source[key]
    }
    const customData = isRecord(source.customData) ? source.customData : null
    if (typeof customData?.containerImage === 'string') {
        stable.customData = { containerImage: customData.containerImage }
    }
    return stable
}

/** The config as it must be compared: per-run source refs removed. */
export function normalizeDeployableConfig(
    effectiveConfig: Record<string, unknown>
): Record<string, unknown> {
    return isRecord(effectiveConfig.source)
        ? { ...effectiveConfig, source: stableSource(effectiveConfig.source) }
        : effectiveConfig
}

/**
 * PROJ-030: the ONE hash that answers "is the saved config still what runs?".
 *
 * It covers the whole resolved effective config plus the environment, so a port,
 * health-check, builder, resource or env edit changes it. Only env values are
 * folded into their sha256: a manifest holds key + ref + hash and never a secret.
 */
export function hashDeployableConfig(
    snapshot: DeployableConfigSnapshot
): string {
    return sha256(
        canonicalJson({
            effectiveConfig: normalizeDeployableConfig(
                snapshot.effectiveConfig
            ),
            environmentVariables: Object.fromEntries(
                Object.entries(snapshot.environmentVariables).map(
                    ([key, entry]) => [key, entry.hash]
                )
            ),
        })
    )
}

/** Leaf paths of an effective config, so a diff names what changed instead of "config". */
function flattenConfig(
    value: unknown,
    prefix: string,
    out: Map<string, string>
): void {
    if (isRecord(value)) {
        const entries = Object.entries(value)
        if (entries.length === 0) {
            out.set(prefix, canonicalJson(value))
            return
        }
        for (const [key, nested] of entries) {
            flattenConfig(nested, prefix ? `${prefix}.${key}` : key, out)
        }
        return
    }
    out.set(prefix, canonicalJson(value))
}

/** PROJ-030: which config paths and env keys differ, capped so a response stays small. */
export function diffDeployableConfig(input: {
    deployed: DeployableConfigSnapshot
    current: DeployableConfigSnapshot
    limit?: number
}): {
    changes: { kind: 'config' | 'environment'; key: string }[]
    truncated: boolean
} {
    const limit = input.limit ?? 50
    const changes: { kind: 'config' | 'environment'; key: string }[] = []

    const deployedConfig = new Map<string, string>()
    const currentConfig = new Map<string, string>()
    flattenConfig(
        normalizeDeployableConfig(input.deployed.effectiveConfig),
        '',
        deployedConfig
    )
    flattenConfig(
        normalizeDeployableConfig(input.current.effectiveConfig),
        '',
        currentConfig
    )

    for (const path of new Set([
        ...deployedConfig.keys(),
        ...currentConfig.keys(),
    ])) {
        if (deployedConfig.get(path) !== currentConfig.get(path)) {
            changes.push({ kind: 'config', key: path || '(root)' })
        }
    }

    const deployedEnv = input.deployed.environmentVariables
    const currentEnv = input.current.environmentVariables
    for (const key of new Set([
        ...Object.keys(deployedEnv),
        ...Object.keys(currentEnv),
    ])) {
        if (deployedEnv[key]?.hash !== currentEnv[key]?.hash) {
            changes.push({ kind: 'environment', key })
        }
    }

    changes.sort(
        (left, right) =>
            left.kind.localeCompare(right.kind) ||
            left.key.localeCompare(right.key)
    )
    return {
        changes: changes.slice(0, limit),
        truncated: changes.length > limit,
    }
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
    const environmentVariables = hashEnvironmentVariables(
        input.environmentVariables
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
            securityScan: input.settings.securityScan,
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
