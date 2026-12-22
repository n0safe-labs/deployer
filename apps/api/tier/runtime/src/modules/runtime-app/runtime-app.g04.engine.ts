import { Context, Effect } from 'effect'

import {
    DockerConflict,
    DockerInvalid,
    DockerNotFound,
    DockerUnavailable,
    type DockerEngineShape,
    type DockerError,
} from '@deployer/docker'

import {
    truncateUtf8Bytes,
    type HardenedProcessSpec,
    type ProcessContainerSummary,
} from './runtime-app.g04.rules'
import {
    verifyProcessInspectHardening,
    type ProcessInspectHardening,
} from './runtime-app.process-hardening'

export type ProcessEngineErrorKind =
    'unavailable' | 'not_found' | 'conflict' | 'invalid' | 'ownership_mismatch'

export class ProcessEngineError extends Error {
    readonly kind: ProcessEngineErrorKind
    readonly reason: string | undefined
    constructor(
        kind: ProcessEngineErrorKind,
        message = 'Process engine error',
        reason?: string
    ) {
        super(message)
        this.name = 'ProcessEngineError'
        this.kind = kind
        this.reason = reason
    }
}

export function processEngineErrorReason(cause: unknown): string | undefined {
    if (
        typeof cause === 'object' &&
        cause !== null &&
        'reason' in cause &&
        typeof (cause as { reason?: unknown }).reason === 'string'
    ) {
        return (cause as { reason: string }).reason
    }
    return undefined
}

export function processEngineErrorKind(cause: unknown): ProcessEngineErrorKind {
    if (
        typeof cause === 'object' &&
        cause !== null &&
        'kind' in cause &&
        typeof (cause as { kind?: unknown }).kind === 'string'
    ) {
        const kind = (cause as { kind: string }).kind
        if (
            kind === 'unavailable' ||
            kind === 'not_found' ||
            kind === 'conflict' ||
            kind === 'invalid' ||
            kind === 'ownership_mismatch'
        ) {
            return kind
        }
    }
    return 'unavailable'
}

export type ProcessLogEntry = {
    readonly at: Date | string
    readonly stream: 'stdout' | 'stderr'
    readonly text: string
}

export type ProcessExecResult = {
    readonly exitCode: number
    readonly output: string
    readonly truncated: boolean
    readonly timedOut: boolean
    readonly durationMs: number
}

export type ProcessTaskRunResult = ProcessExecResult & {
    readonly containerId: string | null
}

export type ProcessInspectInfo = ProcessInspectHardening & {
    readonly id: string
    readonly status: string
    readonly labels: Record<string, string>
}

export type ProcessEnginePortShape = {
    readonly createProcess: (input: {
        readonly spec: HardenedProcessSpec
        readonly name: string
    }) => Promise<{ readonly containerId: string }>
    readonly startProcess: (containerId: string) => Promise<void>
    readonly signalProcess: (
        containerId: string,
        signal:
            | 'SIGTERM'
            | 'SIGKILL'
            | 'SIGHUP'
            | 'SIGINT'
            | 'SIGUSR1'
            | 'SIGUSR2'
            | 'SIGSTOP'
            | 'SIGCONT'
    ) => Promise<void>
    readonly inspectProcess: (
        containerId: string
    ) => Promise<ProcessInspectInfo>
    readonly removeProcess: (
        containerId: string,
        options?: { readonly force?: boolean }
    ) => Promise<void>
    readonly listChildProcesses: () => Promise<ProcessContainerSummary[]>
    readonly execProcess: (
        containerId: string,
        input: {
            readonly command: readonly string[]
            readonly timeoutMs: number
            readonly maxOutputBytes: number
            readonly user?: string
        }
    ) => Promise<ProcessExecResult>
    readonly logsProcess: (
        containerId: string,
        input: { readonly tail: number }
    ) => Promise<AsyncIterable<ProcessLogEntry>>
    readonly runTask: (input: {
        readonly spec: HardenedProcessSpec
        readonly timeoutMs: number
        readonly maxOutputBytes: number
    }) => Promise<ProcessTaskRunResult>
    readonly findPortConflicts: (input: {
        readonly nodeId: string
        readonly port: number
        readonly protocol: 'tcp' | 'udp'
    }) => Promise<boolean>
}

function mapDockerError(cause: unknown): ProcessEngineError {
    if (cause instanceof ProcessEngineError) return cause
    if (cause instanceof DockerNotFound) {
        return new ProcessEngineError('not_found', 'Container not found')
    }
    if (cause instanceof DockerInvalid) {
        return new ProcessEngineError('invalid', 'Engine rejected the request')
    }
    if (cause instanceof DockerUnavailable) {
        return new ProcessEngineError('unavailable', 'Engine is unavailable')
    }
    if (cause instanceof DockerConflict) {
        return new ProcessEngineError('conflict', 'Engine conflict')
    }
    return new ProcessEngineError('unavailable', 'Engine is unavailable')
}

function runEffect<T>(effect: Effect.Effect<T, DockerError>): Promise<T> {
    return Effect.runPromise(
        effect.pipe(Effect.mapError((cause) => mapDockerError(cause)))
    )
}

function labelsOf(info: {
    readonly Config?: { readonly Labels?: Record<string, string> | null } | null
}): Record<string, string> {
    return info.Config?.Labels ?? {}
}

/** Live ProcessEnginePort backed by the shared DockerEngine Effect service. */
export class ProcessEnginePortLive implements ProcessEnginePortShape {
    constructor(private readonly engine: DockerEngineShape) {}

    async createProcess(input: {
        readonly spec: HardenedProcessSpec
        readonly name: string
    }): Promise<{ readonly containerId: string }> {
        try {
            // The top-level seccompProfile marker is runtime metadata for
            // inspect verification, not a Docker Engine create field.
            const { seccompProfile: _seccompProfile, ...dockerSpec } =
                input.spec as HardenedProcessSpec & {
                    readonly seccompProfile?: string
                }
            const created = await runEffect(
                this.engine.containers.create({
                    ...dockerSpec,
                    name: input.name,
                } as never)
            )
            return { containerId: created.id }
        } catch (cause) {
            const mapped = mapDockerError(cause)
            if (mapped.kind !== 'conflict') throw mapped
            let existingLabels: Record<string, string> = {}
            try {
                const existing = await runEffect(
                    this.engine.containers.inspect(input.name)
                )
                existingLabels = labelsOf(existing)
            } catch {
                throw new ProcessEngineError(
                    'ownership_mismatch',
                    'Existing container ownership could not be verified'
                )
            }
            const expected = Object.entries(input.spec.Labels)
            const matches = expected.every(
                ([key, value]) => existingLabels[key] === value
            )
            if (!matches) {
                throw new ProcessEngineError(
                    'ownership_mismatch',
                    'Existing container has foreign or missing ownership labels'
                )
            }
            throw new ProcessEngineError(
                'conflict',
                'Container name already exists'
            )
        }
    }

    async startProcess(containerId: string): Promise<void> {
        await runEffect(this.engine.containers.start(containerId))
    }

    async signalProcess(
        containerId: string,
        signal:
            | 'SIGTERM'
            | 'SIGKILL'
            | 'SIGHUP'
            | 'SIGINT'
            | 'SIGUSR1'
            | 'SIGUSR2'
            | 'SIGSTOP'
            | 'SIGCONT'
    ): Promise<void> {
        if (signal === 'SIGTERM') {
            try {
                await runEffect(this.engine.containers.stop(containerId))
                return
            } catch (cause) {
                throw mapDockerError(cause)
            }
        }
        if (signal === 'SIGKILL') {
            try {
                await runEffect(this.engine.containers.kill(containerId))
                return
            } catch (cause) {
                throw mapDockerError(cause)
            }
        }
        throw new ProcessEngineError(
            'invalid',
            `Signal ${signal} is not supported by the Docker engine adapter`
        )
    }

    async inspectProcess(containerId: string): Promise<ProcessInspectInfo> {
        const info = await runEffect(
            this.engine.containers.inspect(containerId)
        )
        const healthStatus = info.State?.Health?.Status
        const health: 'healthy' | 'unhealthy' | 'unknown' =
            healthStatus === 'healthy'
                ? 'healthy'
                : healthStatus === 'unhealthy'
                  ? 'unhealthy'
                  : 'unknown'
        const hostConfig = info.HostConfig
        const config = info.Config
        const securityOptRaw = Array.isArray(hostConfig?.SecurityOpt)
            ? [...hostConfig.SecurityOpt]
            : undefined
        const seccompProfile: ProcessInspectInfo['seccompProfile'] =
            securityOptRaw === undefined
                ? 'unknown'
                : securityOptRaw.some((item) =>
                        /seccomp\s*[=:]\s*unconfined/i.test(item)
                    )
                  ? 'unconfined'
                  : securityOptRaw.some((item) => /seccomp\s*[=:]/i.test(item))
                    ? 'unknown'
                    : 'RuntimeDefault'
        return {
            id: info.Id ?? containerId,
            status: info.State?.Status ?? 'unknown',
            labels: labelsOf(info),
            health,
            user: typeof config?.User === 'string' ? config.User : undefined,
            privileged:
                typeof hostConfig?.Privileged === 'boolean'
                    ? hostConfig.Privileged
                    : undefined,
            readonlyRootfs:
                typeof hostConfig?.ReadonlyRootfs === 'boolean'
                    ? hostConfig.ReadonlyRootfs
                    : undefined,
            capDrop: Array.isArray(hostConfig?.CapDrop)
                ? [...hostConfig.CapDrop]
                : undefined,
            capAdd: Array.isArray(hostConfig?.CapAdd)
                ? [...hostConfig.CapAdd]
                : undefined,
            securityOpt: securityOptRaw,
            seccompProfile,
            networkMode:
                typeof hostConfig?.NetworkMode === 'string'
                    ? hostConfig.NetworkMode
                    : undefined,
            image: typeof config?.Image === 'string' ? config.Image : undefined,
        }
    }

    async removeProcess(
        containerId: string,
        options?: { readonly force?: boolean }
    ): Promise<void> {
        await runEffect(
            options?.force === false
                ? this.engine.containers.remove(containerId)
                : this.engine.containers.removeIfExists(containerId, {
                      removeVolumes: true,
                  })
        )
    }

    async listChildProcesses(): Promise<ProcessContainerSummary[]> {
        const containers = await runEffect(
            this.engine.containers.list({
                all: true,
                filters: {
                    label: [
                        'deployer.child=true',
                        'deployer.managed_reason=runtime_app_child',
                    ],
                },
            })
        )
        return containers.map((info) => ({
            id: info.Id,
            name: (info.Names?.[0] ?? info.Id).replace(/^\//, ''),
            labels: info.Labels ?? {},
            status: info.State ?? 'unknown',
        }))
    }

    async execProcess(
        containerId: string,
        input: {
            readonly command: readonly string[]
            readonly timeoutMs: number
            readonly maxOutputBytes: number
            readonly user?: string
        }
    ): Promise<ProcessExecResult> {
        const startedAt = Date.now()
        const captured = await Effect.runPromise(
            this.engine.exec.capture(containerId, [...input.command]).pipe(
                Effect.timeoutOrElse({
                    duration: input.timeoutMs,
                    orElse: () =>
                        Effect.succeed({
                            exitCode: -1,
                            output: '',
                        }),
                })
            )
        ).catch((cause: unknown) => {
            const mapped = mapDockerError(cause)
            if (mapped.kind === 'not_found') throw mapped
            throw new ProcessEngineError('unavailable', 'Exec failed')
        })
        const durationMs = Math.max(0, Date.now() - startedAt)
        const timedOut =
            captured.exitCode === -1 && durationMs >= input.timeoutMs
        const limited = truncateUtf8Bytes(captured.output, input.maxOutputBytes)
        return {
            exitCode: captured.exitCode,
            output: limited.text,
            truncated: limited.truncated,
            timedOut,
            durationMs,
        }
    }

    async logsProcess(
        containerId: string,
        input: { readonly tail: number }
    ): Promise<AsyncIterable<ProcessLogEntry>> {
        const raw = await runEffect(
            this.engine.logs.read(containerId, {
                stdout: true,
                stderr: true,
                tail: input.tail,
                timestamps: true,
            })
        )
        const entries: ProcessLogEntry[] = []
        for (const line of raw.split('\n')) {
            if (line.length === 0) continue
            const match = /^(\d{4}-\d\d-\d\dT[^\s]+)\s?(.*)$/.exec(line)
            const at =
                match?.[1] !== undefined ? new Date(match[1]) : new Date()
            entries.push({
                at: Number.isFinite(at.getTime()) ? at : new Date(),
                stream: 'stdout',
                text: match?.[2] ?? line,
            })
        }
        return {
            async *[Symbol.asyncIterator]() {
                for (const entry of entries) yield entry
            },
        }
    }

    async runTask(input: {
        readonly spec: HardenedProcessSpec
        readonly timeoutMs: number
        readonly maxOutputBytes: number
    }): Promise<ProcessTaskRunResult> {
        const startedAt = Date.now()
        let containerId: string | null = null
        try {
            const created = await this.createProcess({
                spec: input.spec,
                name: input.spec.name,
            })
            containerId = created.containerId
            let inspected: ProcessInspectInfo
            try {
                inspected = await this.inspectProcess(containerId)
            } catch {
                throw new ProcessEngineError(
                    'unavailable',
                    'Process engine inspect failed',
                    'process_engine_unavailable'
                )
            }
            const userMatch = /^(\d+)(?::(\d+))?$/.exec(input.spec.User)
            const verification = verifyProcessInspectHardening({
                inspect: inspected,
                policy: {
                    runAsUid: Number(userMatch?.[1] ?? 0),
                    runAsGid: Number(userMatch?.[2] ?? userMatch?.[1] ?? 0),
                },
                expectedNetwork: input.spec.HostConfig.NetworkMode,
            })
            if (!verification.ok) {
                throw new ProcessEngineError(
                    'invalid',
                    verification.message,
                    verification.kind === 'unavailable'
                        ? 'process_engine_unavailable'
                        : 'hardening_not_applied'
                )
            }
            await this.startProcess(containerId)
            const exitCode = await Effect.runPromise(
                this.engine.containers.wait(containerId).pipe(
                    Effect.timeoutOrElse({
                        duration: input.timeoutMs,
                        orElse: () => Effect.succeed(null),
                    }),
                    Effect.catch(() => Effect.succeed(null))
                )
            )
            const timedOut = exitCode === null
            if (timedOut) {
                await Effect.runPromise(
                    this.engine.containers
                        .stop(containerId)
                        .pipe(Effect.catch(() => Effect.void))
                )
            }
            let output = ''
            try {
                output = await runEffect(
                    this.engine.logs.read(containerId, {
                        stdout: true,
                        stderr: true,
                    })
                )
            } catch {
                output = ''
            }
            const limited = truncateUtf8Bytes(output, input.maxOutputBytes)
            return {
                containerId,
                exitCode: timedOut ? -1 : (exitCode ?? -1),
                output: limited.text,
                truncated: limited.truncated,
                timedOut,
                durationMs: Math.max(0, Date.now() - startedAt),
            }
        } finally {
            if (containerId !== null) {
                await Effect.runPromise(
                    this.engine.containers
                        .removeIfExists(containerId, { removeVolumes: true })
                        .pipe(Effect.catch(() => Effect.void))
                )
            }
        }
    }

    async findPortConflicts(input: {
        readonly nodeId: string
        readonly port: number
        readonly protocol: 'tcp' | 'udp'
    }): Promise<boolean> {
        const containers = await runEffect(
            this.engine.containers.list({ all: true })
        )
        for (const container of containers) {
            for (const mapping of container.Ports ?? []) {
                if (
                    mapping.PublicPort === input.port &&
                    (mapping.Type === input.protocol ||
                        mapping.Type === undefined)
                ) {
                    return true
                }
            }
        }
        return false
    }
}

export class ProcessEnginePort extends Context.Service<
    ProcessEnginePort,
    ProcessEnginePortShape
>()('runtime/ProcessEnginePort') {}

export function liveProcessEnginePort(
    engine: DockerEngineShape
): ProcessEnginePortShape {
    return new ProcessEnginePortLive(engine)
}
