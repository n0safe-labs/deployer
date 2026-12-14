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
 * ── WHAT IT DELIBERATELY DOES NOT EXPOSE ────────────────────────────────────
 * There is no process-signal procedure, no terminal resize procedure, no file upload endpoint and
 * no metric history store in the runtime contract. The screen renders those as unavailable
 * instead of inventing a payload for them. Adding one is a runtime contract change first.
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

export const containerProcessesContract = standard
    .zod(containerProcessesSchema, 'containerProcesses')
    .list()
    .path('/containers/processes')
    .input((b) => b.query(containerIdQuerySchema))
    .output(containerProcessesSchema)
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

export const containersContract = oc.router({
    detail: containerDetailContract,
    metrics: containerMetricsStreamContract,
    processes: containerProcessesContract,
    files: containerFilesContract,
    fileRead: containerReadFileContract,
    fileWrite: containerWriteFileContract,
    fileDelete: containerDeletePathContract,
    fileCreateDirectory: containerCreateDirectoryContract,
    terminalOpen: containerTerminalOpenContract,
    terminalStream: containerTerminalStreamContract,
    terminalInput: containerTerminalInputContract,
    terminalClose: containerTerminalCloseContract,
})

export type ContainersContract = typeof containersContract
