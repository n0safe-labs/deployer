'use client'

import { orpc } from '@/lib/orpc'

/**
 * The backups oRPC procedures, flat by operation.
 *
 * `remove` is the server's `delete` procedure.
 */
export const backupsEndpoints = {
    list: orpc.backups.list,
    schedule: orpc.backups.schedule,
    runs: orpc.backups.runs,
    updateSchedule: orpc.backups.updateSchedule,
    create: orpc.backups.create,
    restore: orpc.backups.restore,
    copy: orpc.backups.copy,
    drill: orpc.backups.drill,
    remove: orpc.backups.delete,
    download: orpc.backups.download,
} as const

export type BackupsEndpoints = typeof backupsEndpoints
