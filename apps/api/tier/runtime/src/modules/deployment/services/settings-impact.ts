import { diffWorkloads, type ImpactItem, type WorkloadArtifacts } from '@deployer/capabilities'

import {
    resolveDeploymentRequest,
    type ResolvedDeploymentSettings,
    type SavedServiceConfig,
} from './deployment-request-resolution'
import { applySettingsToSavedService } from './settings-to-service-config'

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
}): { readonly items: ImpactItem[]; readonly before: WorkloadArtifacts; readonly after: WorkloadArtifacts } {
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
            config.healthCheck === undefined ||
            (config.healthCheck.path === null ||
                config.healthCheck.path === undefined)
                ? null
                : {
                      enabled: true,
                      ...(config.healthCheck.path === null
                          ? {}
                          : { path: config.healthCheck.path }),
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
                                expectedText:
                                    config.healthCheck.expectedText,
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
