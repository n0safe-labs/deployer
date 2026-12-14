'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    BackupsDownload,
    BackupsScheduleUpdate,
} from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { backupsEndpoints } from './endpoints'
import { backupsInvalidations } from './invalidations'
import { scheduleIntervalLabel } from './model'

/**
 * The `/backups` screen's data.
 *
 * The runtime owns the dump, the archive volume and every refusal. These hooks
 * only fetch the screen shape and turn a downloaded base64 archive back into a
 * file; nothing here ever receives the database password.
 */
export function useBackups() {
    return useQuery({
        ...backupsEndpoints.list.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

/** The stored schedule; the panel never infers it from the archive list. */
export function useBackupSchedule() {
    return useQuery({
        ...backupsEndpoints.schedule.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

/** The control plane's attempt ledger, newest first. */
export function useBackupRuns(limit = 20) {
    return useQuery({
        ...backupsEndpoints.runs.queryOptions({ input: { query: { limit } } }),
        placeholderData: keepPreviousData,
    })
}

/**
 * Save the schedule.
 *
 * The list is invalidated too: a new retention count changes which archives the
 * next tick prunes, and a drill-after toggle changes the drill facts shown on
 * the platform panel. The schedule and the ledger are the direct answers.
 */
export function useUpdateBackupSchedule() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        backupsEndpoints,
        backupsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Save backup schedule',
        success: (schedule) =>
            schedule.enabled
                ? `Scheduled platform backups every ${scheduleIntervalLabel(schedule.intervalSeconds)}`
                : 'Scheduled platform backups disabled',
        mutationFn: (input: BackupsScheduleUpdate) =>
            backupsEndpoints.updateSchedule.call(input),
        onSuccess: enhanced.updateSchedule.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useCreatePlatformBackup() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        backupsEndpoints,
        backupsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Back up platform database',
        success: (backup) =>
            `Platform database backup ${backup.id.slice(0, 8)} created`,
        mutationFn: () => backupsEndpoints.create.call({}),
        onSuccess: enhanced.create.withInvalidationOnSuccess(() => undefined),
    })
}

export function useRestorePlatformBackup() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        backupsEndpoints,
        backupsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Restore platform database',
        success: (result) => result.message,
        mutationFn: (input: { backupId: string; confirm: boolean }) =>
            backupsEndpoints.restore.call({
                params: { backupId: input.backupId },
                body: { confirm: input.confirm },
            }),
        onSuccess: enhanced.restore.withInvalidationOnSuccess(() => undefined),
    })
}

export function useCopyPlatformBackupToDestination() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        backupsEndpoints,
        backupsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Copy backup to destination',
        success: (result) => result.message,
        mutationFn: async (backupId: string) => {
            const result = await backupsEndpoints.copy.call({
                params: { backupId },
            })
            // A resolved copy is not a success when no configured destination
            // answered "ok", and an unverified upload is reported as a warning
            // even when another destination verified: that checksum was not
            // proven.
            const statuses = [
                result.backup.remote.status,
                result.backup.secondary.status,
            ].filter((status) => status !== 'not-configured')
            const verified = statuses.filter((status) => status === 'ok').length
            if (verified === 0 || statuses.includes('unverified')) {
                throw new Error(result.message)
            }
            return result
        },
        onError: () => {
            // The throw above skips `onSuccess`; refresh the row states anyway.
            // Error-path invalidation only: the enhanced success wrapper does
            // not run on this path, so this manual refresh is preserved.
            for (const queryKey of [
                backupsEndpoints.list.key(),
                backupsEndpoints.schedule.key(),
                backupsEndpoints.runs.key(),
            ]) {
                void qc.invalidateQueries({ queryKey })
            }
        },
        onSuccess: enhanced.copy.withInvalidationOnSuccess(() => undefined),
    })
}

/**
 * A restore drill is non-destructive: the runtime restores into a scratch
 * database and drops it. No confirmation flag is required or sent.
 */
export function useDrillPlatformBackup() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        backupsEndpoints,
        backupsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Run restore drill',
        success: (result) => result.message,
        mutationFn: (backupId: string) =>
            backupsEndpoints.drill.call({
                params: { backupId },
            }),
        onSuccess: enhanced.drill.withInvalidationOnSuccess(() => undefined),
    })
}

export function useDeletePlatformBackup() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        backupsEndpoints,
        backupsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Delete platform database backup',
        // The runtime stops reporting once the local archive is gone and
        // ignores a destination delete failure, so this must not claim that
        // every off-host copy was removed. A remote-only row has no local
        // archive, and the runtime says so in its message.
        success: (result) =>
            result.message.includes('off-host destination')
                ? 'Archive deleted from the off-host destination. Other configured copies are deleted only when the destination answers; check the destination.'
                : 'Local archive deleted. Configured off-host copies are deleted only when the destination answers; check the destination.',
        mutationFn: (backupId: string) =>
            backupsEndpoints.remove.call({ params: { backupId } }),
        onSuccess: enhanced.remove.withInvalidationOnSuccess(() => undefined),
    })
}

/**
 * Download the custom-format archive. The procedure returns base64 inside its
 * JSON body (there is no object store yet), so the browser turns it back into
 * bytes before saving it.
 */
export function useDownloadPlatformBackup() {
    return useMutationToast({
        label: 'Download platform database backup',
        success: (file) => `Downloaded ${file.filename}`,
        mutationFn: async (backupId: string) => {
            const file = await backupsEndpoints.download.call({
                params: { backupId },
            })
            saveBackupFile(file)
            return file
        },
    })
}

function saveBackupFile(file: BackupsDownload) {
    const binary = atob(file.content)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index)
    }
    const blob = new Blob([bytes], { type: file.contentType })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = file.filename
    link.rel = 'noopener'
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => {
        URL.revokeObjectURL(url)
    }, 1000)
}
