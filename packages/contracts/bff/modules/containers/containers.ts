import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { fleetContainerSchema } from '../fleet/fleet'

/**
 * Containers — the container detail screen: one container with its configuration, live resource
 * samples, processes, files and a shell.
 *
 * ── WHAT THE RUNTIME ACTUALLY SERVES ────────────────────────────────────────
 * `svc-runtime` owns every container operation. This module composes only the ones that exist:
 * inspect + entity inspect, the container metrics event stream, process list, filesystem
 * list/read/write/delete/mkdir, and terminal open/stream/input/close.
 *
 * ── WHAT IT NOW EXPOSES (G10) ──────────────────────────────────────────────
 * Process signals, terminal resize (honest typed refusal when the runtime transport lacks
 * docker-exec-resize), base64 file writes for binary uploads, persisted metric history,
 * and durable terminal session history/replay.
 *
 * ── WHY `notChecked` AND `denied` ARE TWO LISTS ─────────────────────────────
 * A block the runtime could not answer and a block this caller may not read are different facts.
 * Both leave the block empty; only one means "ask someone with more rights".
 */

// ─── Shared vocabulary ──────────────────────────────────────────────────────

export const containerDetailSourceSchema = z.enum(['container', 'config'])
export type ContainerDetailSource = z.output<typeof containerDetailSourceSchema>

export const containerProcessSourceSchema = z.enum(['processes'])
export type ContainerProcessSource = z.output<
    typeof containerProcessSourceSchema
>

export const containerFilesSourceSchema = z.enum(['files'])
export type ContainerFilesSource = z.output<typeof containerFilesSourceSchema>

// ─── One container ──────────────────────────────────────────────────────────

/**
 * The runtime's inspect detail, reduced to what the detail page shows. Environment values are
 * left out on purpose: the screen never displays them, and an env value is a secret far more
 * often than it is not.
 */
export const containerConfigSchema = z.object({
    command: z.array(z.string()),
    entrypoint: z.array(z.string()),
    user: z.string().nullable(),
    workingDir: z.string().nullable(),
    restartPolicy: z.string(),
    privileged: z.boolean(),
    readOnlyRootFs: z.boolean(),
    networks: z.array(
        z.object({
            name: z.string(),
            ipv4: z.string().nullable(),
            ipv6: z.string().nullable(),
            gateway: z.string().nullable(),
            aliases: z.array(z.string()),
        })
    ),
    mounts: z.array(
        z.object({
            type: z.string(),
            source: z.string(),
            target: z.string(),
            readOnly: z.boolean(),
            mode: z.string().nullable(),
        })
    ),
    labels: z.record(z.string(), z.string()),
})
export type ContainerConfig = z.output<typeof containerConfigSchema>

export const containerDetailSchema = z.object({
    /** Null when the engine does not know this id. */
    container: fleetContainerSchema.nullable(),
    /** Null when the engine answered the entity read but not the inspect read. */
    config: containerConfigSchema.nullable(),
    /** Blocks that did not answer: their field above is null, not empty. */
    notChecked: z.array(containerDetailSourceSchema),
    /** Blocks this caller may not read. */
    denied: z.array(containerDetailSourceSchema),
    generatedAt: z.string(),
})
export type ContainerDetail = z.output<typeof containerDetailSchema>

// ─── Metrics ────────────────────────────────────────────────────────────────

/** One sample from the engine's live container-stats stream. Percentages are 0–100. */
export const containerMetricSampleSchema = z.object({
    at: z.string(),
    cpu: z.number(),
    memory: z.number(),
    networkRxKb: z.number(),
    networkTxKb: z.number(),
    ioReadKb: z.number(),
    ioWriteKb: z.number(),
})
export type ContainerMetricSample = z.output<typeof containerMetricSampleSchema>

export const containerMetricHistoryQuerySchema = z.object({
    containerId: z.string().min(1),
    since: z.iso.datetime().optional(),
    until: z.iso.datetime().optional(),
    limit: z.coerce.number().int().min(1).max(2_000).optional(),
})

export const containerMetricHistorySchema = z.object({
    containerId: z.string(),
    samples: z.array(containerMetricSampleSchema),
    generatedAt: z.string(),
})
export type ContainerMetricHistory = z.output<
    typeof containerMetricHistorySchema
>

// ─── Processes ──────────────────────────────────────────────────────────────

export const containerProcessSchema = z.object({
    pid: z.number().int().nonnegative(),
    user: z.string(),
    cpuPercent: z.number(),
    memoryPercent: z.number(),
    state: z.enum(['running', 'sleeping', 'idle', 'stopped', 'zombie']),
    startedAt: z.string(),
    command: z.string(),
})
export type ContainerProcess = z.output<typeof containerProcessSchema>

export const containerProcessesSchema = z.object({
    items: z.array(containerProcessSchema),
    notChecked: z.array(containerProcessSourceSchema),
    denied: z.array(containerProcessSourceSchema),
    generatedAt: z.string(),
})
export type ContainerProcesses = z.output<typeof containerProcessesSchema>

export const containerProcessSignalSchema = z.enum([
    'SIGTERM',
    'SIGKILL',
    'SIGHUP',
    'SIGINT',
    'SIGUSR1',
    'SIGUSR2',
    'SIGSTOP',
    'SIGCONT',
])
export type ContainerProcessSignal = z.output<
    typeof containerProcessSignalSchema
>

export const containerProcessSignalBodySchema = z.object({
    containerId: z.string().min(1),
    pid: z.number().int().positive(),
    signal: containerProcessSignalSchema,
})

// ─── Files ──────────────────────────────────────────────────────────────────

export const containerFileEntrySchema = z.object({
    path: z.string(),
    type: z.enum(['file', 'dir']),
    /** `ls -la` already formatted it (bytes, or the device note for a node). */
    size: z.string(),
    permissions: z.string(),
    owner: z.string(),
    updatedAt: z.string(),
})
export type ContainerFileEntry = z.output<typeof containerFileEntrySchema>

export const containerFilesSchema = z.object({
    containerId: z.string(),
    path: z.string(),
    entries: z.array(containerFileEntrySchema),
    notChecked: z.array(containerFilesSourceSchema),
    denied: z.array(containerFilesSourceSchema),
    generatedAt: z.string(),
})
export type ContainerFiles = z.output<typeof containerFilesSchema>

export const containerFileSchema = z.object({
    containerId: z.string(),
    path: z.string(),
    encoding: z.literal('utf8'),
    /** Up to `maxBytes`; the engine read is a byte prefix, so a longer file is cut, not refused. */
    content: z.string(),
    notChecked: z.array(containerFilesSourceSchema),
    denied: z.array(containerFilesSourceSchema),
    generatedAt: z.string(),
})
export type ContainerFile = z.output<typeof containerFileSchema>

// ─── Terminal ───────────────────────────────────────────────────────────────

export const containerTerminalSessionSchema = z.object({
    sessionId: z.string(),
    containerId: z.string(),
    shell: z.enum(['bash', 'sh', 'zsh', 'ash']),
    user: z.string(),
    workingDir: z.string(),
    openedAt: z.string(),
})
export type ContainerTerminalSession = z.output<
    typeof containerTerminalSessionSchema
>

export const containerTerminalEventSchema = z.object({
    sessionId: z.string(),
    at: z.string(),
    type: z.enum(['output', 'status', 'error']),
    data: z.string(),
})
export type ContainerTerminalEvent = z.output<
    typeof containerTerminalEventSchema
>

// ─── Inputs ─────────────────────────────────────────────────────────────────

/** The body-less result every file/terminal mutation returns. */
export const containerOkSchema = z.object({ ok: z.boolean() })
export type ContainerOk = z.output<typeof containerOkSchema>

export const containerIdQuerySchema = z.object({
    containerId: z.string().min(1),
})

export const containerFilesQuerySchema = containerIdQuerySchema.extend({
    /** Defaults to the container's `/`. */
    path: z.string().min(1).optional(),
})

export const containerReadFileQuerySchema = containerIdQuerySchema.extend({
    path: z.string().min(1),
    maxBytes: z.number().int().min(1).max(5_000_000).optional(),
})

export const containerWriteFileBodySchema = containerIdQuerySchema.extend({
    path: z.string().min(1),
    content: z.string(),
    createParents: z.boolean().optional(),
    encoding: z.enum(['utf8', 'base64']).optional(),
})

export const containerPathBodySchema = containerIdQuerySchema.extend({
    path: z.string().min(1),
})

export const containerTerminalOpenBodySchema = containerIdQuerySchema.extend({
    shell: z.enum(['bash', 'sh', 'zsh', 'ash']).optional(),
    user: z.string().min(1).optional(),
    workingDir: z.string().min(1).optional(),
})

export const containerTerminalStreamQuerySchema = z.object({
    sessionId: z.string().min(1),
})

export const containerTerminalInputBodySchema =
    containerTerminalStreamQuerySchema.extend({
        input: z.string(),
    })

export const containerTerminalCloseBodySchema =
    containerTerminalStreamQuerySchema

export const containerTerminalResizeBodySchema =
    containerTerminalStreamQuerySchema.extend({
        cols: z.number().int().min(2).max(500),
        rows: z.number().int().min(1).max(200),
    })

export const containerTerminalSessionsQuerySchema =
    containerIdQuerySchema.extend({
        limit: z.coerce.number().int().min(1).max(100).optional(),
    })

export const containerTerminalStoredSessionSchema = z.object({
    sessionId: z.string(),
    containerId: z.string(),
    nodeId: z.string().nullable(),
    shell: z.string(),
    user: z.string(),
    workingDir: z.string(),
    openedByUserId: z.string().nullable(),
    openedAt: z.string(),
    closedAt: z.string().nullable(),
    closeReason: z.string().nullable(),
    status: z.enum(['open', 'closed']),
    latestSequence: z.number().int().nonnegative(),
})
export type ContainerTerminalStoredSession = z.output<
    typeof containerTerminalStoredSessionSchema
>

export const containerTerminalSessionsSchema = z.object({
    containerId: z.string(),
    generatedAt: z.string(),
    sessions: z.array(containerTerminalStoredSessionSchema),
})
export type ContainerTerminalSessions = z.output<
    typeof containerTerminalSessionsSchema
>

export const containerTerminalHistoryQuerySchema = z.object({
    sessionId: z.string().min(1),
    afterSequence: z.coerce.number().int().nonnegative().optional(),
    limit: z.coerce.number().int().min(1).max(500).optional(),
})

export const containerTerminalHistoryEventSchema = z.object({
    sequence: z.number().int().min(1),
    sessionId: z.string(),
    at: z.string(),
    type: z.enum(['output', 'status', 'error', 'input', 'exit']),
    data: z.string(),
    truncated: z.boolean(),
    exitCode: z.number().int().nullable(),
    redacted: z.boolean(),
})
export type ContainerTerminalHistoryEvent = z.output<
    typeof containerTerminalHistoryEventSchema
>

export const containerTerminalHistorySchema = z.object({
    sessionId: z.string(),
    generatedAt: z.string(),
    closed: z.boolean(),
    latestSequence: z.number().int().nonnegative(),
    events: z.array(containerTerminalHistoryEventSchema),
})
export type ContainerTerminalHistory = z.output<
    typeof containerTerminalHistorySchema
>

// ─── Procedures ─────────────────────────────────────────────────────────────

export const containerDetailContract = standard
    .zod(containerDetailSchema, 'containerDetail')
    .list()
    .path('/containers/detail')
    .input((b) => b.query(containerIdQuerySchema))
    .output(containerDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const containerMetricsStreamContract = standard
    .zod(containerMetricSampleSchema, 'containerMetricsStream')
    .list()
    .path('/containers/metrics/stream')
    .input((b) => b.query(containerIdQuerySchema))
    .output((b) => b.observable(containerMetricSampleSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const containerMetricsHistoryContract = standard
    .zod(containerMetricHistorySchema, 'containerMetricHistory')
    .list()
    .path('/containers/metrics/history')
    .input((b) => b.query(containerMetricHistoryQuerySchema))
    .output(containerMetricHistorySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const containerProcessesContract = standard
    .zod(containerProcessesSchema, 'containerProcesses')
    .list()
    .path('/containers/processes')
    .input((b) => b.query(containerIdQuerySchema))
    .output(containerProcessesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const containerProcessSignalContract = standard
    .zod(containerOkSchema, 'containerProcessSignal')
    .create()
    .path('/containers/processes/signal')
    .input((b) => b.body(containerProcessSignalBodySchema))
    .output(containerOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const containerFilesContract = standard
    .zod(containerFilesSchema, 'containerFiles')
    .list()
    .path('/containers/files')
    .input((b) => b.query(containerFilesQuerySchema))
    .output(containerFilesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const containerReadFileContract = standard
    .zod(containerFileSchema, 'containerReadFile')
    .list()
    .path('/containers/files/read')
    .input((b) => b.query(containerReadFileQuerySchema))
    .output(containerFileSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const containerWriteFileContract = standard
    .zod(containerOkSchema, 'containerWriteFile')
    .create()
    .path('/containers/files/write')
    .input((b) => b.body(containerWriteFileBodySchema))
    .output(containerOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const containerDeletePathContract = standard
    .zod(containerOkSchema, 'containerDeletePath')
    .create()
    .path('/containers/files/delete')
    .input((b) => b.body(containerPathBodySchema))
    .output(containerOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const containerCreateDirectoryContract = standard
    .zod(containerOkSchema, 'containerCreateDirectory')
    .create()
    .path('/containers/files/mkdir')
    .input((b) => b.body(containerPathBodySchema))
    .output(containerOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const containerTerminalOpenContract = standard
    .zod(containerTerminalSessionSchema, 'containerTerminalOpen')
    .create()
    .path('/containers/terminal/open')
    .input((b) => b.body(containerTerminalOpenBodySchema))
    .output(containerTerminalSessionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const containerTerminalStreamContract = standard
    .zod(containerTerminalEventSchema, 'containerTerminalStream')
    .list()
    .path('/containers/terminal/stream')
    .input((b) => b.query(containerTerminalStreamQuerySchema))
    .output((b) => b.observable(containerTerminalEventSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const containerTerminalInputContract = standard
    .zod(containerOkSchema, 'containerTerminalInput')
    .create()
    .path('/containers/terminal/input')
    .input((b) => b.body(containerTerminalInputBodySchema))
    .output(containerOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const containerTerminalCloseContract = standard
    .zod(containerOkSchema, 'containerTerminalClose')
    .create()
    .path('/containers/terminal/close')
    .input((b) => b.body(containerTerminalCloseBodySchema))
    .output(containerOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const containerTerminalResizeContract = standard
    .zod(containerOkSchema, 'containerTerminalResize')
    .create()
    .path('/containers/terminal/resize')
    .input((b) => b.body(containerTerminalResizeBodySchema))
    .output(containerOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const containerTerminalSessionsContract = standard
    .zod(containerTerminalSessionsSchema, 'containerTerminalSessions')
    .list()
    .path('/containers/terminal/sessions')
    .input((b) => b.query(containerTerminalSessionsQuerySchema))
    .output(containerTerminalSessionsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const containerTerminalHistoryContract = standard
    .zod(containerTerminalHistorySchema, 'containerTerminalHistory')
    .list()
    .path('/containers/terminal/history')
    .input((b) => b.query(containerTerminalHistoryQuerySchema))
    .output(containerTerminalHistorySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const containersContract = oc.router({
    detail: containerDetailContract,
    metrics: containerMetricsStreamContract,
    metricHistory: containerMetricsHistoryContract,
    processes: containerProcessesContract,
    processSignal: containerProcessSignalContract,
    files: containerFilesContract,
    fileRead: containerReadFileContract,
    fileWrite: containerWriteFileContract,
    fileDelete: containerDeletePathContract,
    fileCreateDirectory: containerCreateDirectoryContract,
    terminalOpen: containerTerminalOpenContract,
    terminalStream: containerTerminalStreamContract,
    terminalInput: containerTerminalInputContract,
    terminalClose: containerTerminalCloseContract,
    terminalResize: containerTerminalResizeContract,
    terminalSessions: containerTerminalSessionsContract,
    terminalHistory: containerTerminalHistoryContract,
})

export type ContainersContract = typeof containersContract
