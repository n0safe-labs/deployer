import {
    diffWorkloads,
    type ImpactItem,
    type WorkloadArtifacts,
} from '@deployer/capabilities'
import type { SupplyChainEvidence } from '@deployer/contracts-entities'
import type { DeploymentDryRunResult } from '@deployer/runtime-contracts/modules/deployment/dry-run'

import {
    diffDeployableConfig,
    hashEnvironmentVariables,
    resolveDeploymentRequest,
    type DeployableConfigSnapshot,
    type ResolvedDeploymentSettings,
    type SavedServiceConfig,
} from '../deployment-request-resolution/deployment-request-resolution'
import { resolveSupplyChainPolicy } from '../deployment-supply-chain.policy'
import { applySettingsToSavedService } from '../settings-to-service-config/settings-to-service-config'

/**
 * Predict a settings change from the specification the deployment would ACTUALLY run
 * (`24` §24.8.4).
 *
 * Both sides come from `resolveDeploymentRequest`, the same function the trigger uses, so a
 * preview cannot disagree with a deploy about replicas, limits, health or the runner. The one
 * thing it cannot see is the image the build will produce, so an image change is not claimed.
 */
export function planSettingsImpact(input: {
    readonly service: SavedServiceConfig
    readonly set: Readonly<Record<string, unknown>>
    readonly unset: readonly string[]
}): {
    readonly items: ImpactItem[]
    readonly before: WorkloadArtifacts
    readonly after: WorkloadArtifacts
} {
    const beforeSettings = resolveDeploymentRequest({ service: input.service })
    const afterService = applySettingsToSavedService(input.service, {
        set: input.set,
        unset: input.unset,
    })
    const afterSettings = resolveDeploymentRequest({ service: afterService })

    const before = artifactsOf(beforeSettings, input.service)
    const after = artifactsOf(afterSettings, afterService)
    const items = [...diffWorkloads(before, after)]

    // The rolling-update shape does not change the running tasks; it changes the NEXT
    // rollout, so it is a release-policy change rather than a workload one.
    const updateShape = (settings: ResolvedDeploymentSettings) => ({
        parallelism: settings.runtimeRunnerOptions?.updateParallelism,
        delayMs: settings.runtimeRunnerOptions?.updateDelayMs,
        order: settings.runtimeRunnerOptions?.updateOrder,
        failureAction: settings.runtimeRunnerOptions?.updateFailureAction,
        monitorMs: settings.runtimeRunnerOptions?.updateMonitorMs,
        maxFailureRatio: settings.runtimeRunnerOptions?.updateMaxFailureRatio,
    })
    if (
        JSON.stringify(updateShape(beforeSettings)) !==
        JSON.stringify(updateShape(afterSettings))
    ) {
        items.push({
            severity: 'release',
            path: 'runtime.update',
            artifact: 'deployment.update',
            explanation:
                'The rolling-update shape changes; running tasks stay as they are and the next rollout uses it.',
        })
    }

    // A single noop alongside a real item is noise: the report's headline is the real one.
    const meaningful =
        items.length > 1
            ? items.filter((item) => item.severity !== 'noop')
            : items
    return { items: meaningful, before, after }
}

/**
 * The server-side deploy dry-run resolution.
 *
 * It consumes the SAME `resolveDeploymentRequest` the trigger uses, so the answer cannot
 * disagree with a release about the source, builder, runner, ports, resources or scan policy.
 * The two facts it cannot invent are the built image's digest (a build produces it) and the
 * live release's route mappings; both are supplied by the caller that read them.
 */
export type DeploymentDryRunLiveRelease = {
    readonly id: string
    readonly containerImage: string | null
    readonly imageDigest: string | null
    readonly effectiveConfig: Record<string, unknown>
    readonly environmentVariables: Record<string, { readonly hash: string }>
}

export type DeploymentDryRunVerdicts = {
    readonly approval: {
        readonly required: boolean
        readonly approvers: number
        readonly satisfiable: boolean
        readonly problem: string | null
        readonly sources: readonly string[]
        readonly allowList: readonly string[]
    }
    readonly freeze: {
        readonly decision: 'allow' | 'block' | 'queue'
        /** Which hold decided: the release calendar or a maintenance window. */
        readonly source: 'freeze' | 'maintenance' | null
        readonly window: string | null
        readonly reason: string | null
        readonly until: string | null
    }
    readonly scan: {
        readonly enabled: boolean
        readonly threshold: string
        readonly failOnScannerError: boolean
        /** `block` means the policy WOULD block; it is not a recorded scan result. */
        readonly verdict: 'block' | 'report' | 'disabled'
        readonly reason: string | null
        readonly lastScan: {
            readonly status: 'blocked' | 'warning' | 'passed' | 'disabled'
            readonly scannedAt: string | null
            readonly totalFindings: number
            readonly skipReason: string | null
        } | null
    }
}

export type DeploymentDryRunRoute = {
    readonly host: string
    readonly basePath: string | null
    readonly primary: boolean
    readonly ssl: boolean
}

/**
 * C10: what the dry-run shows for the boundary. A manifest without `network` keeps the
 * platform default, so the dry-run never invents an enforcement the runner will not use.
 */
function networkOf(settings: ResolvedDeploymentSettings): {
    egress: 'platform' | 'static' | 'none'
    internal: boolean
    interface: string | null
    subnet: string | null
    staticDestinations: string[]
    enforcement: 'iptables' | 'internal' | 'default'
} {
    const raw = settings.effectiveConfig.network
    if (raw === null || typeof raw !== 'object') {
        return {
            egress: 'platform',
            internal: false,
            interface: null,
            subnet: null,
            staticDestinations: [],
            enforcement: 'default',
        }
    }
    const network = raw as {
        egress?: {
            mode?: unknown
            interfaceName?: unknown
            subnet?: unknown
            staticDestinations?: unknown
        }
        range?: unknown
    }
    const egress = network.egress
    const mode =
        egress?.mode === 'static' || egress?.mode === 'none'
            ? egress.mode
            : 'platform'
    const destinations = Array.isArray(egress?.staticDestinations)
        ? egress.staticDestinations.filter(
              (entry): entry is string => typeof entry === 'string'
          )
        : []
    const subnet =
        typeof network.range === 'string' && network.range.trim() !== ''
            ? network.range
            : typeof egress?.subnet === 'string' && egress.subnet.trim() !== ''
              ? egress.subnet
              : null
    return {
        egress: mode,
        internal: mode === 'none',
        interface:
            typeof egress?.interfaceName === 'string'
                ? egress.interfaceName
                : null,
        subnet,
        staticDestinations: destinations,
        enforcement:
            mode === 'none'
                ? 'internal'
                : mode === 'static'
                  ? 'iptables'
                  : 'default',
    }
}

function sourceRef(source: ResolvedDeploymentSettings['source']): {
    ref: string | null
    refKind:
        | 'branch'
        | 'commit'
        | 'tag'
        | 'pull-request'
        | 'image'
        | 'upload'
        | 'unknown'
} {
    if (source.sourceType === 'upload') {
        return { ref: source.fileName ?? source.uploadId, refKind: 'upload' }
    }
    if (source.sourceType === 'custom') {
        const image = source.customData?.containerImage
        return {
            ref: typeof image === 'string' ? image : null,
            refKind: typeof image === 'string' ? 'image' : 'unknown',
        }
    }
    if (source.commitSha !== undefined) {
        return { ref: source.commitSha, refKind: 'commit' }
    }
    if (source.branch !== undefined) {
        return { ref: source.branch, refKind: 'branch' }
    }
    if (
        'pullRequestNumber' in source &&
        source.pullRequestNumber !== undefined
    ) {
        return {
            ref: `#${String(source.pullRequestNumber)}`,
            refKind: 'pull-request',
        }
    }
    if ('pullRequestId' in source && source.pullRequestId !== undefined) {
        return {
            ref: `#${String(source.pullRequestId)}`,
            refKind: 'pull-request',
        }
    }
    if ('mergeRequestIid' in source && source.mergeRequestIid !== undefined) {
        return {
            ref: `!${String(source.mergeRequestIid)}`,
            refKind: 'pull-request',
        }
    }
    return { ref: null, refKind: 'unknown' }
}

function resolvedEnvironmentVariables(
    service: SavedServiceConfig,
    effectiveEnvironment: Readonly<Record<string, string>> | null
): { key: string; value: string; masked: boolean }[] {
    const secrets = new Set(service.secretEnvironmentVariables ?? [])
    const source = effectiveEnvironment ?? service.environmentVariables ?? {}
    return Object.entries(source)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, value]) => ({
            key,
            value: secrets.has(key) ? '***' : value,
            masked: secrets.has(key),
        }))
}

export function resolveDeploymentDryRun(input: {
    readonly serviceId: string
    readonly service: SavedServiceConfig
    readonly settings: ResolvedDeploymentSettings
    readonly environment: {
        readonly id: string
        readonly name: string
        readonly type: string
        readonly kind: string
    } | null
    /** The resolved workload env; null falls back to the service's saved values. */
    readonly effectiveEnvironment: Readonly<Record<string, string>> | null
    readonly live: DeploymentDryRunLiveRelease | null
    readonly routes: readonly DeploymentDryRunRoute[]
    readonly verdicts: DeploymentDryRunVerdicts
    /** C10: the live release's recorded supply-chain evidence, when it has one. */
    readonly supplyChain?: SupplyChainEvidence | null
    readonly now?: Date
}): DeploymentDryRunResult {
    const artifacts = artifactsOf(input.settings, input.service)
    const source = input.settings.source
    const { ref, refKind } = sourceRef(source)
    const imageReference =
        source.sourceType === 'custom' &&
        typeof source.customData?.containerImage === 'string'
            ? source.customData.containerImage
            : null
    const digest =
        input.live !== null &&
        imageReference !== null &&
        input.live.containerImage === imageReference
            ? input.live.imageDigest
            : null
    const imageReason =
        imageReference === null
            ? 'The build produces this release image; no reference exists before it runs.'
            : digest === null
              ? 'No successful release has resolved this image reference to a digest yet.'
              : null
    const effectiveEnvironment = input.effectiveEnvironment ?? {}
    const current: DeployableConfigSnapshot = {
        effectiveConfig: input.settings.effectiveConfig,
        environmentVariables: hashEnvironmentVariables({
            ...effectiveEnvironment,
        }),
    }
    const deployed: DeployableConfigSnapshot =
        input.live === null
            ? { effectiveConfig: {}, environmentVariables: {} }
            : {
                  effectiveConfig: input.live.effectiveConfig,
                  environmentVariables: input.live.environmentVariables,
              }
    const diff = diffDeployableConfig({ deployed, current })
    const portMappings = input.settings.runtimeRunnerOptions?.portMappings ?? []
    const ports: {
        container: number
        host?: number
        protocol: 'tcp' | 'udp'
    }[] = artifacts.ports.map((port) => ({
        container: port.container,
        ...(port.published === undefined ? {} : { host: port.published }),
        protocol: 'tcp' as const,
    }))
    for (const mapping of portMappings) {
        if (ports.some((port) => port.container === mapping.containerPort)) {
            continue
        }
        ports.push({
            container: mapping.containerPort,
            ...(mapping.hostPort === undefined
                ? {}
                : { host: mapping.hostPort }),
            protocol: mapping.protocol,
        })
    }
    return {
        serviceId: input.serviceId,
        environment: input.environment,
        source: {
            sourceType: source.sourceType,
            repositoryUrl:
                'repositoryUrl' in source ? source.repositoryUrl : null,
            ref,
            refKind,
        },
        image: {
            reference: imageReference,
            digest,
            resolved: digest !== null,
            reason: imageReason,
        },
        runner: {
            builder: input.settings.builder,
            runner: input.settings.runner,
            replicas: artifacts.replicas,
            strategy:
                input.settings.runtimeRunnerOptions?.deploymentStrategy?.mode ??
                null,
            command: artifacts.command === null ? null : [...artifacts.command],
            resources: {
                cpu: artifacts.resources.cpu ?? null,
                memory: artifacts.resources.memory ?? null,
                cpuReserve: artifacts.resources.cpuReserve ?? null,
                memoryReserve: artifacts.resources.memoryReserve ?? null,
            },
        },
        environmentVariables: resolvedEnvironmentVariables(
            input.service,
            input.effectiveEnvironment
        ),
        ports,
        routes: [...input.routes],
        network: networkOf(input.settings),
        supplyChain: {
            policy: resolveSupplyChainPolicy(
                input.settings.runtimeRunnerOptions?.supplyChain
            ),
            last: input.supplyChain ?? null,
        },
        verdicts: {
            ...input.verdicts,
            approval: {
                ...input.verdicts.approval,
                sources: [...input.verdicts.approval.sources],
                allowList: [...input.verdicts.approval.allowList],
            },
        },
        diff: {
            previousReleaseId: input.live?.id ?? null,
            changes: diff.changes.map((change) => ({
                kind: change.kind,
                key: change.key,
            })),
            truncated: diff.truncated,
        },
        writes: false,
        generatedAt: (input.now ?? new Date()).toISOString(),
    }
}

/** The workload as the artifact model sees it, from the resolved settings the runner receives. */
export function artifactsOf(
    settings: ResolvedDeploymentSettings,
    service: SavedServiceConfig
): WorkloadArtifacts {
    const config = settings.effectiveConfig as {
        port?: number | null
        ports?: number[]
        healthCheck?: {
            path?: string | null
            intervalSeconds?: number | null
            timeoutSeconds?: number | null
            retries?: number | null
            method?: string | null
            scheme?: string | null
            host?: string | null
            port?: number | null
            startPeriodSeconds?: number | null
            expectedStatus?: number | null
            expectedText?: string | null
            command?: string | null
        }
        startCommand?: string | null
        volumes?: string[]
        mounts?: {
            type: 'volume' | 'bind' | 'tmpfs'
            source: string
            target: string
            readOnly?: boolean
        }[]
        placement?: {
            constraints: string[]
            strategy?: 'spread' | 'none'
        } | null
    }
    const options = settings.runtimeRunnerOptions
    const secrets = new Set(service.secretEnvironmentVariables ?? [])
    const env: Record<string, string> = {}
    for (const [key, value] of Object.entries(
        service.environmentVariables ?? {}
    )) {
        env[key] = secrets.has(key) ? '***' : value
    }

    const primary = config.port ?? null
    const extra = config.ports ?? []
    const ports = [
        ...(primary === null ? [] : [{ container: primary }]),
        ...extra
            .filter((port) => port !== primary)
            .map((port) => ({ container: port })),
    ]

    return {
        runner: settings.runner ?? 'docker',
        // The build produces the image; a settings change cannot name it before that.
        image: null,
        command:
            config.startCommand === undefined ||
            config.startCommand === null ||
            config.startCommand === ''
                ? null
                : [config.startCommand],
        replicas: options?.replicas ?? null,
        resources: {
            ...(options?.cpuShares === undefined
                ? {}
                : { cpu: options.cpuShares }),
            ...(options?.memoryLimitBytes === undefined
                ? {}
                : { memory: options.memoryLimitBytes }),
            ...(options?.cpuReservationShares === undefined
                ? {}
                : { cpuReserve: options.cpuReservationShares }),
            ...(options?.memoryReservationBytes === undefined
                ? {}
                : { memoryReserve: options.memoryReservationBytes }),
        },
        env,
        mounts:
            config.mounts === undefined
                ? (config.volumes ?? []).map((volume) => ({
                      type: 'volume' as const,
                      source: volume,
                      target: volume,
                  }))
                : config.mounts.map((mount) => ({
                      type: mount.type,
                      source: mount.source,
                      target: mount.target,
                  })),
        ports,
        health:
            config.healthCheck === undefined || config.healthCheck.path === null
                ? null
                : {
                      enabled: true,
                      path: config.healthCheck.path,
                      ...(config.healthCheck.intervalSeconds === null ||
                      config.healthCheck.intervalSeconds === undefined
                          ? {}
                          : {
                                intervalSeconds:
                                    config.healthCheck.intervalSeconds,
                            }),
                      ...(config.healthCheck.timeoutSeconds === null ||
                      config.healthCheck.timeoutSeconds === undefined
                          ? {}
                          : {
                                timeoutSeconds:
                                    config.healthCheck.timeoutSeconds,
                            }),
                      ...(config.healthCheck.retries === null ||
                      config.healthCheck.retries === undefined
                          ? {}
                          : { retries: config.healthCheck.retries }),
                      ...(config.healthCheck.method === null ||
                      config.healthCheck.method === undefined
                          ? {}
                          : { method: config.healthCheck.method }),
                      ...(config.healthCheck.scheme === null ||
                      config.healthCheck.scheme === undefined
                          ? {}
                          : { scheme: config.healthCheck.scheme }),
                      ...(config.healthCheck.host === null ||
                      config.healthCheck.host === undefined
                          ? {}
                          : { host: config.healthCheck.host }),
                      ...(config.healthCheck.port === null ||
                      config.healthCheck.port === undefined
                          ? {}
                          : { port: config.healthCheck.port }),
                      ...(config.healthCheck.startPeriodSeconds === null ||
                      config.healthCheck.startPeriodSeconds === undefined
                          ? {}
                          : {
                                startPeriodSeconds:
                                    config.healthCheck.startPeriodSeconds,
                            }),
                      ...(config.healthCheck.expectedStatus === null ||
                      config.healthCheck.expectedStatus === undefined
                          ? {}
                          : {
                                expectedStatus:
                                    config.healthCheck.expectedStatus,
                            }),
                      ...(config.healthCheck.expectedText === null ||
                      config.healthCheck.expectedText === undefined
                          ? {}
                          : {
                                expectedText: config.healthCheck.expectedText,
                            }),
                      ...(config.healthCheck.command === null ||
                      config.healthCheck.command === undefined
                          ? {}
                          : { command: config.healthCheck.command }),
                  },
        placement:
            config.placement === undefined || config.placement === null
                ? null
                : {
                      constraints: config.placement.constraints,
                      ...(config.placement.strategy === undefined
                          ? {}
                          : { strategy: config.placement.strategy }),
                  },
        // Routes come from the domain mappings, which this resolver does not read; the
        // runtime impact cannot claim a route change yet (the project preview reports one).
        routes: [],
    }
}
