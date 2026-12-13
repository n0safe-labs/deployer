'use client'

import { orpc } from '@/lib/orpc'

/**
 * The containers oRPC procedures, flat by operation.
 *
 * The metrics and terminal streams are aliased here for completeness; the
 * hooks still consume them imperatively through the client in their
 * effects (they are subscriptions, not React Query reads/writes).
 */
export const containersEndpoints = {
    detail: orpc.containers.detail,
    metrics: orpc.containers.metrics,
    processes: orpc.containers.processes,
    files: orpc.containers.files,
    fileRead: orpc.containers.fileRead,
    fileWrite: orpc.containers.fileWrite,
    fileDelete: orpc.containers.fileDelete,
    fileCreateDirectory: orpc.containers.fileCreateDirectory,
    terminalOpen: orpc.containers.terminalOpen,
    terminalStream: orpc.containers.terminalStream,
    terminalInput: orpc.containers.terminalInput,
    terminalClose: orpc.containers.terminalClose,
} as const

export type ContainersEndpoints = typeof containersEndpoints
