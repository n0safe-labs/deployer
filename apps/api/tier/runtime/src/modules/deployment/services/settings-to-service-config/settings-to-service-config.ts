import { serviceVolumeSourceViolation } from '@deployer/contracts-entities'

import type { SavedServiceConfig } from '../deployment-request-resolution/deployment-request-resolution'

/**
 * Apply a registry settings patch to a SAVED service row (`24` §24.8.4 step 3).
 *
 * This is the narrow half of the compiler that already exists: it maps the keys the runtime's
 * resolver actually reads onto `SavedServiceConfig`, so the impact preview can resolve the real
 * deployment request before and after. Keys with no consumer are ignored on purpose — the
 * project-tier write refuses them, and pretending here would make the preview disagree with the
 * deployment.
 *
 * Pure and total: it never throws on an unknown key or a wrong type; the write path is the
 * validator, and a preview must still render the blocked reasons.
 */
type WorkingService = {
    -readonly [K in keyof SavedServiceConfig]: SavedServiceConfig[K]
}

export function applySettingsToSavedService(
    service: SavedServiceConfig,
    input: {
        readonly set: Readonly<Record<string, unknown>>
        readonly unset: readonly string[]
    }
): SavedServiceConfig {
    const next: WorkingService = {
        ...service,
        providerConfig: { ...(service.providerConfig ?? {}) },
        builderConfig: { ...(service.builderConfig ?? {}) },
        resourceLimits: service.resourceLimits
            ? {
                  ...service.resourceLimits,
                  ...(service.resourceLimits.reservations
                      ? {
                            reservations: {
                                ...service.resourceLimits.reservations,
                            },
                        }
                      : {}),
              }
            : null,
        restartPolicy: service.restartPolicy
            ? { ...service.restartPolicy }
            : null,
    }

    const value = (key: string): unknown => input.set[key]
    const cleared = (key: string): boolean => input.unset.includes(key)
    const number = (key: string): number | undefined => {
        const raw = value(key)
        return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined
    }
    const text = (key: string): string | undefined => {
        const raw = value(key)
        return typeof raw === 'string' ? raw : undefined
    }

    if (cleared('runtime.replicas')) next.replicas = null
    const replicas = number('runtime.replicas')
    if (replicas !== undefined) next.replicas = Math.trunc(replicas)

    const cpu = number('runtime.cpuCores')
    if (cleared('runtime.cpuCores') || cpu !== undefined) {
        next.resourceLimits = {
            ...(next.resourceLimits ?? {}),
            cpu: cleared('runtime.cpuCores') ? null : String(cpu),
        }
    }
    const memory = number('runtime.memoryMiB')
    if (cleared('runtime.memoryMiB') || memory !== undefined) {
        next.resourceLimits = {
            ...(next.resourceLimits ?? {}),
            memory: cleared('runtime.memoryMiB')
                ? null
                : `${String(memory)}MiB`,
        }
    }

    // Per-environment image override. `unset` is a no-op on purpose: the base image already
    // lives on the saved service, so removing the override must reveal it, not delete it.
    const image = text('runtime.image')
    if (image !== undefined) {
        next.providerConfig = { ...(next.providerConfig ?? {}), image }
    }

    const startCommand = text('runtime.startCommand')
    if (cleared('runtime.startCommand')) {
        delete next.builderConfig?.startCommand
    } else if (startCommand !== undefined) {
        next.builderConfig = { ...(next.builderConfig ?? {}), startCommand }
    }

    const dockerfilePath = text('build.dockerfilePath')
    if (cleared('build.dockerfilePath')) {
        if (next.providerConfig) delete next.providerConfig.dockerfilePath
    } else if (dockerfilePath !== undefined) {
        next.providerConfig = {
            ...(next.providerConfig ?? {}),
            dockerfilePath,
        }
    }

    const policy = text('runtime.restartPolicy')
    const attempts = number('runtime.restartMaxAttempts')
    const restartDelay = number('runtime.restartDelaySeconds')
    if (
        cleared('runtime.restartPolicy') ||
        policy !== undefined ||
        cleared('runtime.restartMaxAttempts') ||
        attempts !== undefined ||
        cleared('runtime.restartDelaySeconds') ||
        restartDelay !== undefined
    ) {
        const current = next.restartPolicy ?? {}
        const updated: {
            condition?: 'none' | 'on-failure' | 'any'
            maxAttempts?: number
            delaySeconds?: number
        } = { ...current }
        if (policy !== undefined) {
            updated.condition = policy as 'none' | 'on-failure' | 'any'
        }
        if (attempts !== undefined) updated.maxAttempts = Math.trunc(attempts)
        if (restartDelay !== undefined) updated.delaySeconds = restartDelay
        if (cleared('runtime.restartMaxAttempts')) delete updated.maxAttempts
        if (cleared('runtime.restartDelaySeconds')) delete updated.delaySeconds
        if (cleared('runtime.restartPolicy')) delete updated.condition
        next.restartPolicy =
            updated.condition === undefined &&
            updated.maxAttempts === undefined &&
            updated.delaySeconds === undefined
                ? null
                : updated
    }

    const updateKeys = [
        ['runtime.update.parallelism', 'parallelism'],
        ['runtime.update.delaySeconds', 'delaySeconds'],
        ['runtime.update.order', 'order'],
        ['runtime.update.failureAction', 'failureAction'],
        ['runtime.update.monitorSeconds', 'monitorSeconds'],
        ['runtime.update.maxFailureRatio', 'maxFailureRatio'],
    ] as const
    const updateTouched = updateKeys.some(
        ([key]) => input.set[key] !== undefined || cleared(key)
    )
    if (updateTouched) {
        const previousUpdateConfig = next.builderConfig?.updateConfig as
            Record<string, unknown> | undefined
        const updateConfig: Record<string, unknown> = {
            ...(previousUpdateConfig ?? {}),
        }
        const set = (target: string, value: unknown) => {
            if (value === undefined)
                Reflect.deleteProperty(updateConfig, target)
            else updateConfig[target] = value
        }
        set(
            'parallelism',
            cleared('runtime.update.parallelism')
                ? undefined
                : number('runtime.update.parallelism')
        )
        const delay = number('runtime.update.delaySeconds')
        set(
            'delayMs',
            cleared('runtime.update.delaySeconds') || delay === undefined
                ? undefined
                : Math.trunc(delay * 1000)
        )
        set(
            'order',
            cleared('runtime.update.order')
                ? undefined
                : text('runtime.update.order')
        )
        set(
            'failureAction',
            cleared('runtime.update.failureAction')
                ? undefined
                : text('runtime.update.failureAction')
        )
        const monitor = number('runtime.update.monitorSeconds')
        set(
            'monitorMs',
            cleared('runtime.update.monitorSeconds') || monitor === undefined
                ? undefined
                : Math.trunc(monitor * 1000)
        )
        set(
            'maxFailureRatio',
            cleared('runtime.update.maxFailureRatio')
                ? undefined
                : number('runtime.update.maxFailureRatio')
        )
        next.builderConfig = {
            ...(next.builderConfig ?? {}),
            updateConfig,
        }
    }

    const constraintRows = value('runtime.placement.constraints')
    const strategy = text('runtime.placement.strategy')
    // B05: multi-region placement is a GROUP setting. `getRuntimeConfigurationSeed`
    // merges group values into the effective map under their own key, so regions
    // arrive as `placement.regions` — not `runtime.placement.regions`, which no
    // settings registry declares. Cross-region failover is NOT a settings key: the
    // environment's `rules.trafficPolicy.allowCrossRegionFailover` is authoritative
    // and applied by `deployment.service.ts` after this projection.
    const regionRows = value('placement.regions')
    const regions = Array.isArray(regionRows)
        ? regionRows.flatMap((entry) =>
              typeof entry === 'string' && entry.trim() !== ''
                  ? [entry.trim()]
                  : []
          )
        : []
    if (
        cleared('runtime.placement.constraints') ||
        cleared('runtime.placement.strategy') ||
        cleared('placement.regions') ||
        Array.isArray(constraintRows) ||
        Array.isArray(regionRows) ||
        strategy !== undefined
    ) {
        const constraints = Array.isArray(constraintRows)
            ? constraintRows.flatMap((entry) => {
                  if (entry === null || typeof entry !== 'object') return []
                  const row = entry as Record<string, unknown>
                  const key = typeof row.key === 'string' ? row.key.trim() : ''
                  const operand =
                      typeof row.value === 'string' ? row.value.trim() : ''
                  if (
                      !(key.startsWith('node.') || key.startsWith('engine.')) ||
                      operand === ''
                  ) {
                      return []
                  }
                  const operator = row.operator === 'ne' ? '!=' : '=='
                  return [`${key}${operator}${operand}`]
              })
            : []
        const nextPlacement = {
            constraints,
            ...(strategy === undefined ? {} : { strategy }),
            ...(regions.length === 0 ? {} : { regions }),
        }
        next.builderConfig = {
            ...(next.builderConfig ?? {}),
            placement:
                constraints.length === 0 &&
                strategy === undefined &&
                regions.length === 0
                    ? undefined
                    : nextPlacement,
        }
        if (next.builderConfig.placement === undefined) {
            delete next.builderConfig.placement
        }
    }

    const primaryPort = number('runtime.port')
    if (cleared('runtime.port')) next.port = null
    else if (primaryPort !== undefined) next.port = Math.trunc(primaryPort)

    const portRows = value('runtime.ports.entries')
    if (cleared('runtime.ports.entries')) {
        next.portMappings = []
    } else if (Array.isArray(portRows)) {
        next.portMappings = portRows.flatMap((entry) => {
            if (entry === null || typeof entry !== 'object') return []
            const row = entry as Record<string, unknown>
            const containerPort = Number(row.containerPort)
            if (!Number.isInteger(containerPort) || containerPort <= 0) {
                return []
            }
            const hostPort = Number(row.hostPort)
            return [
                {
                    containerPort,
                    ...(Number.isInteger(hostPort) && hostPort > 0
                        ? { hostPort }
                        : {}),
                    protocol: row.protocol === 'udp' ? 'udp' : 'tcp',
                },
            ]
        })
    }

    const volumeRows = value('runtime.volumes')
    if (cleared('runtime.volumes')) {
        delete next.builderConfig?.volumeMounts
    } else if (Array.isArray(volumeRows)) {
        const mounts = volumeRows.flatMap((entry) => {
            if (entry === null || typeof entry !== 'object') return []
            const row = entry as Record<string, unknown>
            const kind = row.kind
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
        next.builderConfig = {
            ...(next.builderConfig ?? {}),
            volumeMounts: mounts,
        }
    }

    const networkMode = text('runtime.networkMode')
    if (cleared('runtime.networkMode')) {
        delete next.builderConfig?.networkMode
    } else if (networkMode !== undefined) {
        next.builderConfig = {
            ...(next.builderConfig ?? {}),
            networkMode,
        }
    }

    const grace = number('runtime.stopGracePeriodSeconds')
    if (cleared('runtime.stopGracePeriodSeconds')) {
        delete next.builderConfig?.gracefulShutdownSeconds
    } else if (grace !== undefined) {
        next.builderConfig = {
            ...(next.builderConfig ?? {}),
            gracefulShutdownSeconds: grace,
        }
    }

    const healthDisabled =
        input.set['runtime.health.enabled'] === false ||
        cleared('runtime.health.enabled')
    if (healthDisabled) {
        // `enabled: false` must reach the resolver: nothing reads a separate enabled flag, so
        // the probe is cleared and the runner stops emitting one.
        next.healthCheckPath = null
        next.healthCheckCommand = null
        next.healthCheckInterval = null
        next.healthCheckTimeout = null
        next.healthCheckRetries = null
        next.healthCheckMethod = null
        next.healthCheckScheme = null
        next.healthCheckHost = null
        next.healthCheckPort = null
        next.healthCheckStartPeriod = null
        next.healthCheckExpectedStatus = null
        next.healthCheckExpectedText = null
    }

    const interval = number('runtime.health.intervalSeconds')
    if (cleared('runtime.health.intervalSeconds'))
        next.healthCheckInterval = null
    else if (interval !== undefined) next.healthCheckInterval = interval

    const timeout = number('runtime.health.timeoutSeconds')
    if (cleared('runtime.health.timeoutSeconds')) next.healthCheckTimeout = null
    else if (timeout !== undefined) next.healthCheckTimeout = timeout

    const path = text('runtime.health.path')
    if (cleared('runtime.health.path') || cleared('runtime.health.enabled')) {
        next.healthCheckPath = null
    } else if (path !== undefined) {
        next.healthCheckPath = path
    }

    const retries = number('runtime.health.retries')
    if (cleared('runtime.health.retries')) next.healthCheckRetries = null
    else if (retries !== undefined)
        next.healthCheckRetries = Math.trunc(retries)

    const method = text('runtime.health.method')
    if (cleared('runtime.health.method')) next.healthCheckMethod = null
    else if (method !== undefined) next.healthCheckMethod = method

    const scheme = text('runtime.health.scheme')
    if (cleared('runtime.health.scheme')) next.healthCheckScheme = null
    else if (scheme !== undefined) next.healthCheckScheme = scheme

    const host = text('runtime.health.host')
    if (cleared('runtime.health.host')) next.healthCheckHost = null
    else if (host !== undefined) next.healthCheckHost = host

    const healthPort = number('runtime.health.port')
    if (cleared('runtime.health.port')) next.healthCheckPort = null
    else if (healthPort !== undefined)
        next.healthCheckPort = Math.trunc(healthPort)

    const startPeriod = number('runtime.health.startPeriodSeconds')
    if (cleared('runtime.health.startPeriodSeconds'))
        next.healthCheckStartPeriod = null
    else if (startPeriod !== undefined)
        next.healthCheckStartPeriod = startPeriod

    const expectedStatus = number('runtime.health.expectedStatus')
    if (cleared('runtime.health.expectedStatus'))
        next.healthCheckExpectedStatus = null
    else if (expectedStatus !== undefined)
        next.healthCheckExpectedStatus = Math.trunc(expectedStatus)

    const expectedText = text('runtime.health.expectedText')
    if (cleared('runtime.health.expectedText'))
        next.healthCheckExpectedText = null
    else if (expectedText !== undefined)
        next.healthCheckExpectedText = expectedText

    const command = text('runtime.health.command')
    if (cleared('runtime.health.command')) next.healthCheckCommand = null
    else if (command !== undefined) next.healthCheckCommand = command

    return next
}
