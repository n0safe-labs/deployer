/**
 * Pure model of a service's build and runtime configuration.
 *
 * Everything here is plain functions over plain data (no React, no store), so it can be unit
 * tested and so the screens stay thin: the line diff behind the History tab, the YAML-ish
 * manifest, the limits validation, the scaling simulation and the build plan.
 */

import type {
    ServiceRuntimeDriftItem,
    ServiceRuntimeDriftKey,
    ServiceRuntimeDriftKind,
} from '@deployer/bff-contracts'

import { textValue } from '@/lib/format/text-humanize/text'

// ── types ────────────────────────────────────────────────────────────────────

export type Builder =
    'dockerfile' | 'nixpacks' | 'railpack' | 'buildpacks' | 'compose' | 'static'

export const BUILDERS: readonly {
    value: Builder
    label: string
    description: string
}[] = [
    {
        value: 'dockerfile',
        label: 'Dockerfile',
        description: 'Build the Dockerfile in your repository.',
    },
    {
        value: 'nixpacks',
        label: 'Nixpacks',
        description: 'Detect the language and build without a Dockerfile.',
    },
    {
        value: 'railpack',
        label: 'Railpack',
        description:
            'The successor to Nixpacks: smaller images, no Dockerfile.',
    },
    {
        value: 'buildpacks',
        label: 'Buildpacks',
        description: 'Cloud Native Buildpacks, for Heroku-style apps.',
    },
    {
        value: 'compose',
        label: 'Docker Compose',
        description: 'Build the services of a compose file.',
    },
    {
        value: 'static',
        label: 'Static site',
        description: 'Build, then serve a folder of files.',
    },
]

export interface BuildArg {
    id: string
    key: string
    value: string
    secret: boolean
}

export interface BuildConfig {
    builder: Builder
    rootDirectory: string
    /** Dockerfile path, or the compose file path for the compose builder. */
    dockerfilePath: string
    installCommand: string
    buildCommand: string
    outputDirectory: string
    buildArgs: BuildArg[]
    cache: boolean
    /** One glob per entry. Empty: every change deploys. */
    watchPaths: string[]
    autoDeploy: boolean
    timeoutMinutes: number
    buildCpu: number
    buildMemoryMiB: number
}

export type RestartPolicy = 'always' | 'on-failure' | 'never'
export type UpdateStrategy = 'rolling' | 'recreate'

export interface Autoscale {
    enabled: boolean
    min: number
    max: number
    /** Average CPU use per replica the scaler aims for, in percent. */
    targetCpu: number
    scaleDownDelayMin: number
}

export interface Constraint {
    id: string
    key: string
    op: 'equals' | 'not-equals'
    value: string
}

export interface VolumeConfig {
    id: string
    mountPath: string
    sizeGiB: number
    /** Node the volume is pinned to, or null for any node. */
    node: string | null
}

export interface RuntimeConfig {
    replicas: number
    autoscale: Autoscale
    /** CPU in cores; null means not set (unlimited / none reserved). */
    cpuLimit: number | null
    cpuReservation: number | null
    memoryLimitMiB: number | null
    memoryReservationMiB: number | null
    restartPolicy: RestartPolicy
    maxRetries: number
    startCommand: string
    gracefulShutdownSeconds: number
    update: {
        strategy: UpdateStrategy
        maxSurge: number
        maxUnavailable: number
        rollbackOnFailedHealth: boolean
    }
    constraints: Constraint[]
    volumes: VolumeConfig[]
}

export interface ServiceConfig {
    build: BuildConfig
    runtime: RuntimeConfig
}

export interface ClusterNode {
    name: string
    labels: Record<string, string>
}

/** What the manifest says about the service beyond the editable config. */
export interface ServiceIdentity {
    name: string
    type: string
    repository: string | null
    branch: string | null
    image: string | null
    port: number | null
    builderId: string
}

/** One dashboard config revision, as the service's history ledger records it. */
export interface Revision {
    id: string
    at: string
    /** The account id that made the write; null for a system write. */
    author: string | null
    operation: 'apply' | 'rollback'
    summary: string
    parentRevisionId: string | null
    rollbackOf: string | null
}

/** One field-level change between a revision and its parent. */
export interface RevisionChange {
    path: string
    kind: 'added' | 'removed' | 'changed'
    redacted: boolean
    before: unknown
    after: unknown
}

/** Where the running service differs from the manifest declared for it. */
export interface DriftItem {
    id: string
    setting: string
    declared: string
    running: string
    detectedAt: string
    note: string
}

/** The status of a service's deploy hook. The raw token is never read back. */
export interface DeployHook {
    enabled: boolean
    prefix: string | null
    rotatedAt: string | null
}

// ── numbers and sizes ────────────────────────────────────────────────────────

/** "1.5" → 1.5, "" → null, anything else → 'invalid'. Negative numbers are invalid. */
export function parseDecimal(text: string): number | null | 'invalid' {
    const trimmed = text.trim()
    if (trimmed === '') return null
    if (!/^\d*\.?\d+$|^\d+\.$/.test(trimmed)) return 'invalid'
    const value = Number(trimmed)
    return Number.isFinite(value) ? value : 'invalid'
}

/** 512 → "512 MiB", 2048 → "2 GiB", 1536 → "1.5 GiB". */
export function formatMiB(value: number): string {
    if (value >= 1024) {
        const gib = value / 1024
        return `${String(Math.round(gib * 100) / 100)} GiB`
    }
    return `${String(Math.round(value))} MiB`
}

export function formatCores(value: number): string {
    return `${String(Math.round(value * 100) / 100)} ${value === 1 ? 'core' : 'cores'}`
}

export function median(values: readonly number[]): number | null {
    if (values.length === 0) return null
    const sorted = [...values].sort((a, b) => a - b)
    const middle = Math.floor(sorted.length / 2)
    const upper = sorted[middle] ?? 0
    if (sorted.length % 2 === 1) return upper
    return ((sorted[middle - 1] ?? upper) + upper) / 2
}

// ── limits ───────────────────────────────────────────────────────────────────

export interface LimitsInput {
    cpuLimit: number | null
    cpuReservation: number | null
    memoryLimitMiB: number | null
    memoryReservationMiB: number | null
}

export interface LimitsErrors {
    cpu?: string
    memory?: string
}

/** A limit may not be lower than its reservation: the scheduler could never honour both. */
export function validateLimits(input: LimitsInput): LimitsErrors {
    const errors: LimitsErrors = {}
    if (input.cpuLimit !== null && input.cpuLimit <= 0) {
        errors.cpu = 'Enter a CPU limit above 0, or leave it empty for no limit'
    } else if (
        input.cpuLimit !== null &&
        input.cpuReservation !== null &&
        input.cpuLimit < input.cpuReservation
    ) {
        errors.cpu = `The CPU limit must be at least the reservation (${formatCores(input.cpuReservation)}). Raise the limit or lower the reservation.`
    }
    if (input.memoryLimitMiB !== null && input.memoryLimitMiB <= 0) {
        errors.memory =
            'Enter a memory limit above 0, or leave it empty for no limit'
    } else if (
        input.memoryLimitMiB !== null &&
        input.memoryReservationMiB !== null &&
        input.memoryLimitMiB < input.memoryReservationMiB
    ) {
        errors.memory = `The memory limit must be at least the reservation (${formatMiB(input.memoryReservationMiB)}). Raise the limit or lower the reservation.`
    }
    return errors
}

// ── runtime validation ───────────────────────────────────────────────────────

export interface RuntimeErrors {
    replicas?: string
    autoscaleMin?: string
    autoscaleMax?: string
    targetCpu?: string
    cpu?: string
    memory?: string
    maxRetries?: string
    gracefulShutdown?: string
    update?: string
    constraints: Record<string, string>
    volumes?: string
}

export function validateRuntime(config: RuntimeConfig): RuntimeErrors {
    const errors: RuntimeErrors = { constraints: {} }
    const limits = validateLimits(config)
    if (limits.cpu) errors.cpu = limits.cpu
    if (limits.memory) errors.memory = limits.memory

    if (!config.autoscale.enabled && config.replicas < 0) {
        errors.replicas = 'Enter 0 or more replicas'
    }
    if (config.autoscale.enabled) {
        if (config.autoscale.min < 1)
            errors.autoscaleMin = 'Keep at least 1 replica'
        if (config.autoscale.max < config.autoscale.min) {
            errors.autoscaleMax = `The maximum must be at least the minimum (${String(config.autoscale.min)})`
        }
        if (
            config.autoscale.targetCpu < 10 ||
            config.autoscale.targetCpu > 95
        ) {
            errors.targetCpu = 'Enter a target between 10 and 95 percent'
        }
    }
    if (config.restartPolicy === 'on-failure' && config.maxRetries < 1) {
        errors.maxRetries = 'Enter at least 1 retry, or choose Always'
    }
    if (
        config.gracefulShutdownSeconds < 0 ||
        config.gracefulShutdownSeconds > 600
    ) {
        errors.gracefulShutdown = 'Enter a delay between 0 and 600 seconds'
    }
    if (
        config.update.strategy === 'rolling' &&
        config.update.maxSurge === 0 &&
        config.update.maxUnavailable === 0
    ) {
        errors.update =
            'Allow at least one extra or one unavailable instance, or a rolling update cannot make progress.'
    }
    for (const constraint of config.constraints) {
        if (constraint.key.trim() === '')
            errors.constraints[constraint.id] = 'Enter a label name'
    }
    const paths = config.volumes.map((volume) => volume.mountPath)
    if (new Set(paths).size !== paths.length) {
        errors.volumes = 'Two volumes share a mount path. Give each its own.'
    }
    return errors
}

export function hasRuntimeErrors(errors: RuntimeErrors): boolean {
    const { constraints, ...rest } = errors
    return (
        Object.values(rest).some(Boolean) || Object.keys(constraints).length > 0
    )
}

// ── build validation and plan ────────────────────────────────────────────────

const ARG_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/

export interface BuildErrors {
    fields: Record<string, string>
    args: Record<string, string>
}

function badPath(path: string): boolean {
    return path.startsWith('/') || path.split('/').includes('..')
}

export function validateBuild(build: BuildConfig): BuildErrors {
    const fields: Record<string, string> = {}
    const args: Record<string, string> = {}
    if (badPath(build.rootDirectory.trim())) {
        fields.rootDirectory = 'Use a path inside the repository, like apps/api'
    }
    if (badPath(build.dockerfilePath.trim())) {
        fields.dockerfilePath =
            'Use a path inside the repository, like Dockerfile'
    }
    if (badPath(build.outputDirectory.trim())) {
        fields.outputDirectory = 'Use a folder inside the build, like dist'
    }
    if (
        !Number.isFinite(build.timeoutMinutes) ||
        build.timeoutMinutes < 1 ||
        build.timeoutMinutes > 120
    ) {
        fields.timeoutMinutes = 'Enter a timeout between 1 and 120 minutes'
    }
    if (build.buildCpu < 0.25 || build.buildCpu > 16) {
        fields.buildCpu = 'Enter between 0.25 and 16 cores'
    }
    if (build.buildMemoryMiB < 256) {
        fields.buildMemory = 'Give the build at least 256 MiB'
    }
    const seen = new Set<string>()
    for (const arg of build.buildArgs) {
        const key = arg.key.trim()
        // An untouched row is not an error: adding a row and changing your mind must not block the
        // save. A row with a value but no name still does.
        if (key === '' && arg.value.trim() === '' && !arg.secret) continue
        if (key === '') args[arg.id] = 'Enter a name'
        else if (!ARG_KEY.test(key))
            args[arg.id] = 'Use letters, numbers and underscores'
        else if (seen.has(key)) args[arg.id] = 'This name is already used'
        seen.add(key)
    }
    return { fields, args }
}

export function hasBuildErrors(errors: BuildErrors): boolean {
    return (
        Object.keys(errors.fields).length > 0 ||
        Object.keys(errors.args).length > 0
    )
}

export interface BuilderFields {
    dockerfile: boolean
    composeFile: boolean
    install: boolean
    build: boolean
    output: boolean
}

/** Which inputs a builder reads, so the form shows only what applies. */
export function builderFields(builder: Builder): BuilderFields {
    switch (builder) {
        case 'dockerfile':
            return {
                dockerfile: true,
                composeFile: false,
                install: false,
                build: false,
                output: false,
            }
        case 'compose':
            return {
                dockerfile: false,
                composeFile: true,
                install: false,
                build: false,
                output: false,
            }
        case 'nixpacks':
        case 'railpack':
            return {
                dockerfile: false,
                composeFile: false,
                install: true,
                build: true,
                output: false,
            }
        case 'buildpacks':
            return {
                dockerfile: false,
                composeFile: false,
                install: false,
                build: true,
                output: false,
            }
        case 'static':
            return {
                dockerfile: false,
                composeFile: false,
                install: true,
                build: true,
                output: true,
            }
    }
}

/** Map the builder id the service reports to one of ours. Unknown ids read as Dockerfile. */
export function normalizeBuilder(builderId: string): Builder {
    const id = builderId.toLowerCase()
    if (id.includes('nix')) return 'nixpacks'
    if (id.includes('rail')) return 'railpack'
    if (id.includes('pack')) return 'buildpacks'
    if (id.includes('compose')) return 'compose'
    if (id.includes('static')) return 'static'
    return 'dockerfile'
}

export interface PlanStep {
    id: string
    title: string
    detail: string
}

export interface PlanSource {
    repository: string | null
    branch: string | null
    image: string | null
}

/** The resolved steps of a build, in order. An image-only service just pulls. */
export function buildPlan(build: BuildConfig, source: PlanSource): PlanStep[] {
    if (source.repository === null && source.image !== null) {
        return [
            {
                id: 'pull',
                title: 'Pull the image',
                detail: `docker pull ${source.image}`,
            },
            {
                id: 'deploy',
                title: 'Start the image',
                detail: 'No build runs for an image service.',
            },
        ]
    }
    const steps: PlanStep[] = []
    const root = build.rootDirectory.trim()
    steps.push({
        id: 'clone',
        title: `Clone ${source.branch ?? 'the default branch'}`,
        detail: `git clone --depth 1 --branch ${source.branch ?? 'HEAD'} ${source.repository ?? 'repository'}`,
    })
    if (root !== '' && root !== '.') {
        steps.push({
            id: 'root',
            title: 'Enter the root directory',
            detail: `cd ${root}`,
        })
    }
    const args = build.buildArgs
        .filter((arg) => arg.key.trim() !== '')
        .map(
            (arg) =>
                `--build-arg ${arg.key.trim()}=${arg.secret ? '***' : arg.value}`
        )
        .join(' ')
    const cache = build.cache ? '' : ' --no-cache'
    switch (build.builder) {
        case 'dockerfile':
            steps.push({
                id: 'build',
                title: 'Build the image from the Dockerfile',
                detail: `docker build${cache} -f ${build.dockerfilePath.trim()}${args ? ` ${args}` : ''} .`,
            })
            break
        case 'compose':
            steps.push({
                id: 'build',
                title: 'Build the compose services',
                detail: `docker compose -f ${build.dockerfilePath.trim()} build${cache}`,
            })
            break
        case 'nixpacks':
            steps.push({
                id: 'detect',
                title: 'Detect the language',
                detail: 'nixpacks plan .',
            })
            if (build.installCommand.trim() !== '') {
                steps.push({
                    id: 'install',
                    title: 'Install dependencies',
                    detail: build.installCommand.trim(),
                })
            }
            steps.push({
                id: 'build',
                title: 'Build the image',
                detail: `nixpacks build .${build.buildCommand.trim() ? ` --build-cmd "${build.buildCommand.trim()}"` : ''}${cache}`,
            })
            break
        case 'railpack':
            steps.push({
                id: 'detect',
                title: 'Detect the language',
                detail: 'railpack prepare .',
            })
            if (build.installCommand.trim() !== '') {
                steps.push({
                    id: 'install',
                    title: 'Install dependencies',
                    detail: build.installCommand.trim(),
                })
            }
            steps.push({
                id: 'build',
                title: 'Build the image',
                detail: `railpack build .${build.buildCommand.trim() ? ` --build-cmd "${build.buildCommand.trim()}"` : ''}${build.cache ? '' : ' --no-cache'}`,
            })
            break
        case 'buildpacks':
            steps.push({
                id: 'build',
                title: 'Build the image with buildpacks',
                detail: `pack build app --builder paketobuildpacks/builder-jammy-base${build.buildCommand.trim() ? ` --env BP_NODE_RUN_SCRIPTS=${build.buildCommand.trim()}` : ''}${build.cache ? '' : ' --clear-cache'}`,
            })
            break
        case 'static':
            if (build.installCommand.trim() !== '') {
                steps.push({
                    id: 'install',
                    title: 'Install dependencies',
                    detail: build.installCommand.trim(),
                })
            }
            if (build.buildCommand.trim() !== '') {
                steps.push({
                    id: 'build',
                    title: 'Build the site',
                    detail: build.buildCommand.trim(),
                })
            }
            steps.push({
                id: 'package',
                title: 'Package the output folder',
                detail: `serve ${build.outputDirectory.trim() || 'dist'}`,
            })
            break
    }
    steps.push({
        id: 'push',
        title: 'Push the image to the registry',
        detail: 'docker push registry/<service>:<commit>',
    })
    return steps
}

// ── scaling ──────────────────────────────────────────────────────────────────

export interface ScalingPolicy {
    enabled: boolean
    min: number
    max: number
    targetCpu: number
    scaleDownDelayMin: number
    /** Used when autoscaling is off. */
    replicas: number
}

/**
 * Replay a demand curve against a scaling policy, one point per minute.
 *
 * `load` is total CPU demand in percent of ONE replica's CPU (240 means two and a half replicas
 * at 100%). The scaler goes up at once and goes down only after the lower target has held for
 * the whole delay, which is how the real thing avoids flapping.
 */
export function simulateScaling(
    load: readonly number[],
    policy: ScalingPolicy
): { replicas: number[]; cpu: number[] } {
    const replicas: number[] = []
    const cpu: number[] = []
    const min = Math.max(1, Math.floor(policy.min))
    const max = Math.max(min, Math.floor(policy.max))
    const target = Math.max(1, policy.targetCpu)
    let current = policy.enabled
        ? clamp(Math.ceil((load[0] ?? 0) / target), min, max)
        : Math.max(0, Math.floor(policy.replicas))
    let lowerFor = 0
    for (const demand of load) {
        if (policy.enabled) {
            const desired = clamp(Math.ceil(demand / target), min, max)
            if (desired > current) {
                current = desired
                lowerFor = 0
            } else if (desired < current) {
                lowerFor += 1
                if (lowerFor >= Math.max(1, policy.scaleDownDelayMin)) {
                    current = desired
                    lowerFor = 0
                }
            } else {
                lowerFor = 0
            }
        }
        replicas.push(current)
        cpu.push(current === 0 ? 0 : Math.min(100, demand / current))
    }
    return { replicas, cpu }
}

function clamp(value: number, low: number, high: number): number {
    return Math.min(high, Math.max(low, value))
}

// ── placement ────────────────────────────────────────────────────────────────

/** Nodes that satisfy every constraint. */
export function matchNodes(
    constraints: readonly Constraint[],
    nodes: readonly ClusterNode[]
): ClusterNode[] {
    const active = constraints.filter(
        (constraint) => constraint.key.trim() !== ''
    )
    return nodes.filter((node) =>
        active.every((constraint) => {
            const actual = node.labels[constraint.key.trim()]
            const equal =
                actual !== undefined && actual === constraint.value.trim()
            return constraint.op === 'equals' ? equal : !equal
        })
    )
}

// ── yaml ─────────────────────────────────────────────────────────────────────

export type YamlValue =
    | string
    | number
    | boolean
    | null
    | readonly YamlValue[]
    | { readonly [key: string]: YamlValue }

const RESERVED = new Set([
    'true',
    'false',
    'null',
    'yes',
    'no',
    'on',
    'off',
    '~',
])
const PLAIN = /^[A-Za-z_./][A-Za-z0-9_./@+-]*$/

function scalar(value: string | number | boolean | null): string {
    if (value === null) return 'null'
    if (typeof value === 'number' || typeof value === 'boolean')
        return String(value)
    if (PLAIN.test(value) && !RESERVED.has(value.toLowerCase())) return value
    return JSON.stringify(value)
}

function isMap(value: YamlValue): value is Readonly<Record<string, YamlValue>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function emit(value: YamlValue, indent: number, out: string[]): void {
    const pad = ' '.repeat(indent)
    if (Array.isArray(value)) {
        const items = value as readonly YamlValue[]
        for (const item of items) {
            if (isMap(item)) {
                const entries = Object.entries(item)
                entries.forEach(([key, child], index) => {
                    const lead = index === 0 ? `${pad}- ` : `${pad}  `
                    emitEntry(key, child, lead, indent + 2, out)
                })
            } else if (Array.isArray(item)) {
                out.push(
                    `${pad}- ${item.length === 0 ? '[]' : JSON.stringify(item)}`
                )
            } else {
                out.push(
                    `${pad}- ${scalar(item as string | number | boolean | null)}`
                )
            }
        }
        return
    }
    if (isMap(value)) {
        for (const [key, child] of Object.entries(value))
            emitEntry(key, child, pad, indent, out)
    }
}

function emitEntry(
    key: string,
    child: YamlValue,
    lead: string,
    indent: number,
    out: string[]
): void {
    if (Array.isArray(child)) {
        if (child.length === 0) out.push(`${lead}${key}: []`)
        else {
            out.push(`${lead}${key}:`)
            emit(child as readonly YamlValue[], indent + 2, out)
        }
    } else if (isMap(child)) {
        if (Object.keys(child).length === 0) out.push(`${lead}${key}: {}`)
        else {
            out.push(`${lead}${key}:`)
            emit(child, indent + 2, out)
        }
    } else {
        out.push(
            `${lead}${key}: ${scalar(child as string | number | boolean | null)}`
        )
    }
}

/** A small, deterministic YAML writer: maps, lists, strings (quoted when needed), numbers. */
export function toYaml(value: YamlValue): string {
    const out: string[] = []
    emit(value, 0, out)
    return `${out.join('\n')}\n`
}

const cpuText = (value: number | null): YamlValue => value ?? null
const memText = (value: number | null): YamlValue =>
    value === null ? null : formatMiB(value).replace(' ', '')

/** The service's configuration as a manifest (config as code). Secrets never carry a value. */
export function toManifest(
    identity: ServiceIdentity,
    config: ServiceConfig
): string {
    const { build, runtime } = config
    const fields = builderFields(build.builder)
    const source: Record<string, YamlValue> = {}
    if (identity.repository !== null) {
        source.repository = identity.repository
        source.branch = identity.branch ?? 'main'
    }
    if (identity.image !== null) source.image = identity.image

    const buildMap: Record<string, YamlValue> = {
        builder: build.builder,
        rootDirectory: build.rootDirectory.trim() || '.',
    }
    if (fields.dockerfile) buildMap.dockerfile = build.dockerfilePath.trim()
    if (fields.composeFile) buildMap.composeFile = build.dockerfilePath.trim()
    if (fields.install && build.installCommand.trim())
        buildMap.installCommand = build.installCommand.trim()
    if (fields.build && build.buildCommand.trim())
        buildMap.buildCommand = build.buildCommand.trim()
    if (fields.output)
        buildMap.outputDirectory = build.outputDirectory.trim() || 'dist'
    buildMap.args = build.buildArgs
        .filter((arg) => arg.key.trim() !== '')
        .map((arg): Readonly<Record<string, YamlValue>> =>
            arg.secret
                ? { name: arg.key.trim(), secret: true }
                : { name: arg.key.trim(), value: arg.value }
        )
    buildMap.cache = build.cache
    buildMap.watch = build.watchPaths.map((path) => path.trim()).filter(Boolean)
    buildMap.autoDeploy = build.autoDeploy
    buildMap.timeout = `${String(build.timeoutMinutes)}m`
    buildMap.resources = {
        cpu: build.buildCpu,
        memory: formatMiB(build.buildMemoryMiB).replace(' ', ''),
    }

    const scaling: Record<string, YamlValue> = runtime.autoscale.enabled
        ? {
              min: runtime.autoscale.min,
              max: runtime.autoscale.max,
              targetCpu: `${String(runtime.autoscale.targetCpu)}%`,
              scaleDownDelay: `${String(runtime.autoscale.scaleDownDelayMin)}m`,
          }
        : { replicas: runtime.replicas }

    const runtimeMap: Record<string, YamlValue> = {}
    if (identity.port !== null) runtimeMap.port = identity.port
    if (runtime.startCommand.trim())
        runtimeMap.command = runtime.startCommand.trim()
    runtimeMap.scaling = scaling
    runtimeMap.resources = {
        limits: {
            cpu: cpuText(runtime.cpuLimit),
            memory: memText(runtime.memoryLimitMiB),
        },
        reservations: {
            cpu: cpuText(runtime.cpuReservation),
            memory: memText(runtime.memoryReservationMiB),
        },
    }
    runtimeMap.restart =
        runtime.restartPolicy === 'on-failure'
            ? { policy: runtime.restartPolicy, maxRetries: runtime.maxRetries }
            : { policy: runtime.restartPolicy }
    runtimeMap.stopGracePeriod = `${String(runtime.gracefulShutdownSeconds)}s`
    runtimeMap.update =
        runtime.update.strategy === 'rolling'
            ? {
                  strategy: 'rolling',
                  maxSurge: runtime.update.maxSurge,
                  maxUnavailable: runtime.update.maxUnavailable,
                  rollbackOnFailedHealthCheck:
                      runtime.update.rollbackOnFailedHealth,
              }
            : {
                  strategy: 'recreate',
                  rollbackOnFailedHealthCheck:
                      runtime.update.rollbackOnFailedHealth,
              }
    runtimeMap.placement = runtime.constraints
        .filter((constraint) => constraint.key.trim() !== '')
        .map(
            (constraint) =>
                `node.labels.${constraint.key.trim()} ${constraint.op === 'equals' ? '==' : '!='} ${constraint.value.trim()}`
        )
    runtimeMap.volumes = runtime.volumes.map(
        (volume): Readonly<Record<string, YamlValue>> =>
            volume.node === null
                ? {
                      mount: volume.mountPath,
                      size: `${String(volume.sizeGiB)}GiB`,
                  }
                : {
                      mount: volume.mountPath,
                      size: `${String(volume.sizeGiB)}GiB`,
                      node: volume.node,
                  }
    )

    return toYaml({
        version: 1,
        service: { name: identity.name, type: identity.type },
        source,
        build: buildMap,
        runtime: runtimeMap,
    })
}

// ── diff ─────────────────────────────────────────────────────────────────────

export type DiffKind = 'same' | 'add' | 'del'

export interface DiffLine {
    kind: DiffKind
    text: string
    /** 1-based line numbers; null on the side the line does not exist. */
    oldNo: number | null
    newNo: number | null
}

export interface DiffGap {
    kind: 'gap'
    hidden: number
}

/** A changed value as one line the diff view can paint; secrets never show a value. */
function changeText(path: string, value: unknown, redacted: boolean): string {
    if (redacted) return `${path}: (secret changed)`
    if (value === undefined) return `${path}: `
    if (value === null) return `${path}: null`
    if (typeof value === 'string') return `${path}: ${value}`
    if (typeof value === 'number' || typeof value === 'boolean') {
        return `${path}: ${String(value)}`
    }
    try {
        return `${path}: ${JSON.stringify(value)}`
    } catch {
        return `${path}: ${textValue(value)}`
    }
}

/**
 * Turn the API's field-level changes into unified diff lines.
 *
 * The backend stores a snapshot per revision and returns `path`/`kind`/`before`/
 * `after`, not two files: inventing a whole before/after document to line-diff
 * would show lines nobody wrote. One changed field is one removed line plus one
 * added line, which is exactly what the same change looks like in a file.
 */
export function revisionDiffLines(
    changes: readonly RevisionChange[]
): DiffLine[] {
    const out: DiffLine[] = []
    let oldNo = 1
    let newNo = 1
    for (const change of changes) {
        if (change.kind !== 'added') {
            out.push({
                kind: 'del',
                text: changeText(change.path, change.before, change.redacted),
                oldNo,
                newNo: null,
            })
            oldNo += 1
        }
        if (change.kind !== 'removed') {
            out.push({
                kind: 'add',
                text: changeText(change.path, change.after, change.redacted),
                oldNo: null,
                newNo,
            })
            newNo += 1
        }
    }
    return out
}

const LCS_LIMIT = 4_000_000

/** Line diff by longest common subsequence. Deterministic: deletions come before additions. */
export function lineDiff(before: string, after: string): DiffLine[] {
    const a = before === '' ? [] : before.replace(/\n$/, '').split('\n')
    const b = after === '' ? [] : after.replace(/\n$/, '').split('\n')
    const n = a.length
    const m = b.length
    const out: DiffLine[] = []
    let oldNo = 1
    let newNo = 1
    const same = (text: string) => {
        out.push({ kind: 'same', text, oldNo, newNo })
        oldNo += 1
        newNo += 1
    }
    const del = (text: string) => {
        out.push({ kind: 'del', text, oldNo, newNo: null })
        oldNo += 1
    }
    const add = (text: string) => {
        out.push({ kind: 'add', text, oldNo: null, newNo })
        newNo += 1
    }

    if (n * m > LCS_LIMIT) {
        for (const text of a) del(text)
        for (const text of b) add(text)
        return out
    }

    const cols = m + 1
    const table = new Int32Array((n + 1) * cols)
    const get = (i: number, j: number) => table[i * cols + j] ?? 0
    for (let i = n - 1; i >= 0; i -= 1) {
        for (let j = m - 1; j >= 0; j -= 1) {
            table[i * cols + j] =
                a[i] === b[j]
                    ? get(i + 1, j + 1) + 1
                    : Math.max(get(i + 1, j), get(i, j + 1))
        }
    }
    let i = 0
    let j = 0
    while (i < n && j < m) {
        const left = a[i] ?? ''
        const right = b[j] ?? ''
        if (left === right) {
            same(left)
            i += 1
            j += 1
        } else if (get(i + 1, j) >= get(i, j + 1)) {
            del(left)
            i += 1
        } else {
            add(right)
            j += 1
        }
    }
    while (i < n) {
        del(a[i] ?? '')
        i += 1
    }
    while (j < m) {
        add(b[j] ?? '')
        j += 1
    }
    return out
}

export function diffStats(lines: readonly DiffLine[]): {
    added: number
    removed: number
} {
    let added = 0
    let removed = 0
    for (const line of lines) {
        if (line.kind === 'add') added += 1
        else if (line.kind === 'del') removed += 1
    }
    return { added, removed }
}

/** Keep `context` unchanged lines around each change; fold the rest into gaps. */
export function collapseDiff(
    lines: readonly DiffLine[],
    context = 3
): (DiffLine | DiffGap)[] {
    const keep = new Array<boolean>(lines.length).fill(false)
    lines.forEach((line, index) => {
        if (line.kind === 'same') return
        for (
            let k = Math.max(0, index - context);
            k <= Math.min(lines.length - 1, index + context);
            k += 1
        ) {
            keep[k] = true
        }
    })
    const out: (DiffLine | DiffGap)[] = []
    let hidden = 0
    lines.forEach((line, index) => {
        if (keep[index]) {
            if (hidden > 0) {
                out.push({ kind: 'gap', hidden })
                hidden = 0
            }
            out.push(line)
        } else {
            hidden += 1
        }
    })
    if (hidden > 0) out.push({ kind: 'gap', hidden })
    return out
}

/** A cheap pre-check of an edited manifest. Null means it can be applied. */
export function checkManifest(text: string): string | null {
    if (text.trim() === '') {
        return 'The manifest is empty. Restore the declared text or write a manifest before applying.'
    }
    const tabbed = text.split('\n').findIndex((line) => /^\s*\t/.test(line))
    if (tabbed >= 0) {
        return `Line ${String(tabbed + 1)} is indented with a tab. YAML needs spaces.`
    }
    if (!/^version:\s*\d+\s*$/m.test(text)) {
        return 'Add a top-level "version: 1" line so the manifest can be read.'
    }
    return null
}

// ── change summaries ─────────────────────────────────────────────────────────

function flatten(
    value: unknown,
    prefix: string,
    out: Record<string, string>
): void {
    if (Array.isArray(value)) {
        out[prefix] = JSON.stringify(value)
    } else if (typeof value === 'object' && value !== null) {
        for (const [key, child] of Object.entries(value)) {
            flatten(child, prefix === '' ? key : `${prefix}.${key}`, out)
        }
    } else {
        out[prefix] = JSON.stringify(value)
    }
}

/** Dotted paths of the settings whose value differs between two configs. */
export function changedSettings(
    before: ServiceConfig,
    after: ServiceConfig
): string[] {
    const left: Record<string, string> = {}
    const right: Record<string, string> = {}
    flatten(before, '', left)
    flatten(after, '', right)
    const keys = new Set([...Object.keys(left), ...Object.keys(right)])
    return [...keys].filter((key) => left[key] !== right[key]).sort()
}

const SETTING_WORDS: Record<string, string> = {
    'build.builder': 'builder',
    'build.rootDirectory': 'root directory',
    'build.dockerfilePath': 'Dockerfile path',
    'build.installCommand': 'install command',
    'build.buildCommand': 'build command',
    'build.outputDirectory': 'output directory',
    'build.buildArgs': 'build arguments',
    'build.cache': 'build cache',
    'build.watchPaths': 'watch paths',
    'build.autoDeploy': 'auto-deploy',
    'build.timeoutMinutes': 'build timeout',
    'build.buildCpu': 'build CPU',
    'build.buildMemoryMiB': 'build memory',
    'runtime.replicas': 'replicas',
    'runtime.cpuLimit': 'CPU limit',
    'runtime.cpuReservation': 'CPU reservation',
    'runtime.memoryLimitMiB': 'memory limit',
    'runtime.memoryReservationMiB': 'memory reservation',
    'runtime.restartPolicy': 'restart policy',
    'runtime.maxRetries': 'max retries',
    'runtime.startCommand': 'start command',
    'runtime.gracefulShutdownSeconds': 'shutdown delay',
    'runtime.constraints': 'placement',
    'runtime.volumes': 'volumes',
}

function wordFor(path: string): string {
    const known = SETTING_WORDS[path]
    if (known !== undefined) return known
    if (path.startsWith('runtime.autoscale.')) return 'autoscaling'
    if (path.startsWith('runtime.update.')) return 'update strategy'
    return path
}

/** "Changed replicas, CPU limit and 1 more" for a pair of configs. */
export function summarizeChange(
    before: ServiceConfig,
    after: ServiceConfig
): string {
    const words = [...new Set(changedSettings(before, after).map(wordFor))]
    if (words.length === 0) return 'No setting changed'
    const shown = words.slice(0, 3)
    const rest = words.length - shown.length
    const list =
        shown.length === 1
            ? (shown[0] ?? '')
            : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1] ?? ''}`
    return rest > 0
        ? `Changed ${shown.join(', ')} and ${String(rest)} more`
        : `Changed ${list}`
}

// ── runtime drift ────────────────────────────────────────────────────────────

/** How each kind of runtime drift row is named on screen. */
export const RUNTIME_DRIFT_KIND_LABEL: Record<ServiceRuntimeDriftKind, string> =
    {
        environment: 'Environment variable',
        config: 'Configuration',
        image: 'Image',
    }

export interface RuntimeDriftSummary {
    total: number
    environment: number
    config: number
    image: number
}

/** Count the runtime drift rows per kind, so a panel can say what is waiting. */
export function runtimeDriftSummary(
    items: readonly ServiceRuntimeDriftItem[]
): RuntimeDriftSummary {
    const summary: RuntimeDriftSummary = {
        total: items.length,
        environment: 0,
        config: 0,
        image: 0,
    }
    for (const item of items) summary[item.kind] += 1
    return summary
}

/** The environment keys that differ from the running release; what Apply changes. */
export function runtimeEnvironmentKeys(
    items: readonly ServiceRuntimeDriftItem[]
): string[] {
    return items
        .filter((item) => item.kind === 'environment')
        .map((item) => item.setting)
}

// ── E07 saved-vs-running key states ──────────────────────────────────────────

export type RuntimeDriftKeyState = ServiceRuntimeDriftKey['state']

/** Display order and labels for the saved-vs-running key groups. */
export const RUNTIME_DRIFT_KEY_GROUPS: readonly {
    state: RuntimeDriftKeyState
    label: string
    hint: string
}[] = [
    {
        state: 'added',
        label: 'Added',
        hint: 'Saved on this service, absent from the running release.',
    },
    {
        state: 'removed',
        label: 'Removed',
        hint: 'In the running release, absent from the saved keys.',
    },
    {
        state: 'changed',
        label: 'Changed',
        hint: 'In both; the saved value differs from the running release.',
    },
    {
        state: 'unchanged',
        label: 'Unchanged',
        hint: 'In both; the running release has the saved value.',
    },
    {
        state: 'unknown',
        label: 'Unknown',
        hint: 'The runtime does not report this key — never assumed equal.',
    },
]

export interface RuntimeDriftKeyGroup {
    state: RuntimeDriftKeyState
    label: string
    hint: string
    keys: ServiceRuntimeDriftKey[]
}

/** Group per-key states in display order, dropping empty groups. */
export function groupRuntimeDriftKeys(
    keys: readonly ServiceRuntimeDriftKey[] | undefined
): RuntimeDriftKeyGroup[] {
    if (!keys || keys.length === 0) return []
    return RUNTIME_DRIFT_KEY_GROUPS.flatMap((group) => {
        const grouped = keys
            .filter((row) => row.state === group.state)
            .sort((a, b) => a.key.localeCompare(b.key))
        return grouped.length === 0 ? [] : [{ ...group, keys: grouped }]
    })
}

/** Total drift rows across both legs, for a tab badge. */
export function driftCount(
    drift:
        | {
              repository: readonly unknown[]
              runtime: { items: readonly unknown[] }
          }
        | undefined
): number {
    if (drift === undefined) return 0
    return drift.repository.length + drift.runtime.items.length
}
