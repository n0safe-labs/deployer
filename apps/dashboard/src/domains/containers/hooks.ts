'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'

import type {
    ContainerMetricSample,
    ContainerProcessSignal,
    ContainerTerminalSession,
} from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { containersEndpoints } from './endpoints'
import { containersInvalidations } from './invalidations'
import { prepareContainerUpload } from './models'

/**
 * Data hooks for the container detail page. Every read and write is real: the BFF composes the
 * runtime's container procedures. The live metrics and the shell are event streams, consumed here
 * as they arrive.
 */

const MAX_METRIC_SAMPLES = 180
const MAX_TERMINAL_LINES = 500

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

/** The engine's shell allocates a TTY, so its output carries colour and cursor escapes. */
// eslint-disable-next-line no-control-regex -- matching the ESC byte is exactly the job here.
const ANSI_ESCAPE = /\u001B\[[0-?]*[ -/]*[@-~]/g

function stripAnsi(value: string): string {
    return value.replace(ANSI_ESCAPE, '')
}

// ─── The container ──────────────────────────────────────────────────────────

export function useContainer(containerId: string) {
    const query = useQuery({
        ...containersEndpoints.detail.queryOptions({
            input: { query: { containerId } },
        }),
        placeholderData: keepPreviousData,
    })
    return {
        query,
        detail: query.data,
        container: query.data?.container ?? undefined,
    }
}

// ─── Metrics ────────────────────────────────────────────────────────────────

export interface ContainerMetrics {
    /** Oldest first; capped, so the chart shows the window since this tab opened. */
    samples: readonly ContainerMetricSample[]
    error: string | null
}

/**
 * The engine's live container-stats stream, accumulated in the tab. Persisted history is read
 * separately by `useContainerMetricHistory`; nothing is invented before a stream starts.
 */
export function useContainerMetrics(
    containerId: string,
    enabled: boolean
): ContainerMetrics {
    const [samples, setSamples] = useState<readonly ContainerMetricSample[]>([])
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        if (!enabled) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- the metrics/terminal stream resets its buffer when the subscription key changes
            setSamples([])
            setError(null)
            return
        }
        const controller = new AbortController()
        let stop: (() => void) | null = null
        setSamples([])
        setError(null)
        void (async () => {
            try {
                const samples = await orpcClient.containers.metrics(
                    { query: { containerId } },
                    { signal: controller.signal }
                )
                const subscription = samples.subscribe({
                    next: (sample) => {
                        if (controller.signal.aborted) return
                        setSamples((current) =>
                            [...current, sample].slice(-MAX_METRIC_SAMPLES)
                        )
                    },
                    error: (cause: unknown) => {
                        if (!controller.signal.aborted)
                            setError(messageOf(cause))
                    },
                })
                stop = () => {
                    subscription.unsubscribe()
                }
            } catch (cause) {
                if (!controller.signal.aborted) setError(messageOf(cause))
            }
        })()
        return () => {
            controller.abort()
            stop?.()
        }
    }, [containerId, enabled])

    return { samples, error }
}

export function useContainerMetricHistory(containerId: string, enabled = true) {
    return useQuery({
        ...containersEndpoints.metricHistory.queryOptions({
            input: { query: { containerId } },
        }),
        enabled,
        placeholderData: keepPreviousData,
    })
}

// ─── Processes ──────────────────────────────────────────────────────────────

export function useContainerProcesses(containerId: string, enabled: boolean) {
    return useQuery({
        ...containersEndpoints.processes.queryOptions({
            input: { query: { containerId } },
        }),
        enabled,
        placeholderData: keepPreviousData,
    })
}

export function useContainerProcessSignal(containerId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        containersEndpoints,
        containersInvalidations,
        qc
    )
    return useMutationToast<
        { ok: boolean },
        Error,
        { pid: number; signal: ContainerProcessSignal }
    >({
        label: 'Send process signal',
        success: (_data, variables) =>
            `${variables.signal} sent to process ${String(variables.pid)}`,
        mutationFn: (input) =>
            containersEndpoints.processSignal.call({
                containerId,
                pid: input.pid,
                signal: input.signal,
            }),
        onSuccess: enhanced.processSignal.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

// ─── Files ──────────────────────────────────────────────────────────────────

export function useContainerFiles(
    containerId: string,
    path: string,
    enabled = true
) {
    return useQuery({
        ...containersEndpoints.files.queryOptions({
            input: {
                query: {
                    containerId,
                    ...(path === '' ? {} : { path }),
                },
            },
        }),
        enabled,
        placeholderData: keepPreviousData,
    })
}

export function useContainerFile(containerId: string, path: string) {
    return useQuery({
        ...containersEndpoints.fileRead.queryOptions({
            input: { query: { containerId, path } },
        }),
        enabled: path !== '',
        placeholderData: keepPreviousData,
    })
}

export function useContainerFileWrite(containerId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        containersEndpoints,
        containersInvalidations,
        qc
    )
    return useMutationToast<
        { ok: boolean },
        Error,
        {
            path: string
            content: string
            createParents?: boolean
            encoding?: 'utf8' | 'base64'
        }
    >({
        label: 'Write file',
        success: 'File written',
        mutationFn: (input) =>
            containersEndpoints.fileWrite.call({ containerId, ...input }),
        onSuccess: enhanced.fileWrite.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useDeleteContainerEntry(containerId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        containersEndpoints,
        containersInvalidations,
        qc
    )
    return useMutationToast<{ ok: boolean }, Error, string>({
        label: 'Delete from container',
        success: 'Deleted from the container',
        mutationFn: (path) =>
            containersEndpoints.fileDelete.call({ containerId, path }),
        onSuccess: enhanced.fileDelete.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useCreateContainerFolder(containerId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        containersEndpoints,
        containersInvalidations,
        qc
    )
    return useMutationToast<{ ok: boolean }, Error, string>({
        label: 'Create folder',
        success: 'Folder created',
        mutationFn: (path) =>
            containersEndpoints.fileCreateDirectory.call({
                containerId,
                path,
            }),
        onSuccess: enhanced.fileCreateDirectory.withInvalidationOnSuccess(
            () => {
                /* noop */
            }
        ),
    })
}

/**
 * Uploads text (utf8) or binary (base64) files through the runtime's binary-safe file-write
 * procedure. Size/name guards are checked before any byte reaches the container; failures name
 * the file and reason.
 */
export function useUploadContainerFiles(containerId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        containersEndpoints,
        containersInvalidations,
        qc
    )
    return useMutationToast<number, Error, { dir: string; files: File[] }>({
        label: 'Upload files',
        success: (count) =>
            count === 1 ? 'File uploaded' : `${String(count)} files uploaded`,
        mutationFn: async ({ dir, files }) => {
            let written = 0
            for (const file of files) {
                const upload = await prepareContainerUpload(file)
                const path = dir.endsWith('/')
                    ? `${dir}${file.name}`
                    : `${dir}/${file.name}`
                await containersEndpoints.fileWrite.call({
                    containerId,
                    path,
                    content: upload.content,
                    encoding: upload.encoding,
                    createParents: true,
                })
                written += 1
            }
            return written
        },
        // Composite upload: every file lands through `fileWrite`, so its
        // invalidation entry covers the whole batch on success.
        onSuccess: enhanced.fileWrite.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

// ─── Terminal ───────────────────────────────────────────────────────────────

export interface TerminalLine {
    id: number
    kind: 'input' | 'output' | 'error'
    text: string
}

export interface TerminalState {
    session: ContainerTerminalSession | null
    lines: readonly TerminalLine[]
    history: readonly string[]
    error: string | null
    resizeError: string | null
    opening: boolean
    sendLine: (line: string) => void
    resize: (cols: number, rows: number) => void
    clear: () => void
}

export function useTerminal(
    containerId: string,
    enabled: boolean
): TerminalState {
    const [session, setSession] = useState<ContainerTerminalSession | null>(
        null
    )
    const [lines, setLines] = useState<readonly TerminalLine[]>([])
    const [history, setHistory] = useState<readonly string[]>([])
    const [error, setError] = useState<string | null>(null)
    const [resizeError, setResizeError] = useState<string | null>(null)
    const [opening, setOpening] = useState(false)
    const nextId = useRef(0)

    const append = useCallback((line: Omit<TerminalLine, 'id'>) => {
        nextId.current += 1
        const id = nextId.current
        setLines((current) =>
            [...current, { ...line, id }].slice(-MAX_TERMINAL_LINES)
        )
    }, [])

    useEffect(() => {
        if (!enabled) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- the metrics/terminal stream resets its buffer when the subscription key changes
            setSession(null)
            setLines([])
            setError(null)
            setResizeError(null)
            setOpening(false)
            return
        }
        const controller = new AbortController()
        let opened: ContainerTerminalSession | null = null
        let stop: (() => void) | null = null
        setSession(null)
        setLines([])
        setError(null)
        setResizeError(null)
        setOpening(true)

        void (async () => {
            try {
                opened = await orpcClient.containers.terminalOpen(
                    { containerId },
                    { signal: controller.signal }
                )
                if (controller.signal.aborted) return
                setSession(opened)
                setOpening(false)
                const events = await orpcClient.containers.terminalStream(
                    { query: { sessionId: opened.sessionId } },
                    { signal: controller.signal }
                )
                const subscription = events.subscribe({
                    next: (event) => {
                        if (controller.signal.aborted) return
                        if (event.type === 'output')
                            append({
                                kind: 'output',
                                text: stripAnsi(event.data),
                            })
                        else if (event.type === 'error')
                            append({
                                kind: 'error',
                                text: stripAnsi(event.data),
                            })
                    },
                    error: (cause: unknown) => {
                        if (!controller.signal.aborted)
                            append({ kind: 'error', text: messageOf(cause) })
                    },
                })
                stop = () => {
                    subscription.unsubscribe()
                }
            } catch (cause) {
                if (!controller.signal.aborted) {
                    setOpening(false)
                    setError(messageOf(cause))
                }
            }
        })()

        return () => {
            controller.abort()
            stop?.()
            if (opened !== null) {
                void orpcClient.containers
                    .terminalClose({ sessionId: opened.sessionId })
                    .catch(() => undefined)
            }
        }
    }, [append, containerId, enabled])

    function clear() {
        setLines([])
    }

    function sendLine(line: string) {
        if (session === null) return
        const text = line.trimEnd()
        const trimmed = line.trim()
        if (trimmed !== '') {
            setHistory((current) =>
                current[current.length - 1] === trimmed
                    ? current
                    : [...current, trimmed].slice(-100)
            )
        }
        void orpcClient.containers
            .terminalInput({ sessionId: session.sessionId, input: `${text}\n` })
            .catch((cause: unknown) => {
                append({ kind: 'error', text: messageOf(cause) })
            })
    }

    function resize(cols: number, rows: number) {
        if (session === null) return
        setResizeError(null)
        void orpcClient.containers
            .terminalResize({ sessionId: session.sessionId, cols, rows })
            .catch((cause: unknown) => {
                const message = messageOf(cause)
                setResizeError(message)
                append({ kind: 'error', text: message })
            })
    }

    return {
        session,
        lines,
        history,
        error,
        resizeError,
        opening,
        sendLine,
        resize,
        clear,
    }
}

export function useContainerTerminalSessions(
    containerId: string,
    enabled = true
) {
    return useQuery({
        ...containersEndpoints.terminalSessions.queryOptions({
            input: { query: { containerId } },
        }),
        enabled,
        placeholderData: keepPreviousData,
    })
}

export function useContainerTerminalHistory(sessionId: string, enabled = true) {
    return useQuery({
        ...containersEndpoints.terminalHistory.queryOptions({
            input: { query: { sessionId } },
        }),
        enabled: enabled && sessionId !== '',
        placeholderData: keepPreviousData,
    })
}
