'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type { BackupsDownload } from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

/**
 * The `/backups` screen's data.
 *
 * The runtime owns the dump, the archive volume and every refusal. These hooks
 * only fetch the screen shape and turn a downloaded base64 archive back into a
 * file; nothing here ever receives the database password.
 */
export function useBackups() {
    return useQuery({
        ...orpc.backups.list.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
        refetchInterval: 15_000,
    })
}

export function useCreatePlatformBackup() {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Back up platform database',
        success: (backup) =>
            `Platform database backup ${backup.id.slice(0, 8)} created`,
        mutationFn: () => orpcClient.backups.create({}),
        invalidate: [orpc.backups.key()],
        onSuccess: () => {
            void queryClient.invalidateQueries({
                queryKey: orpc.backups.key(),
            })
        },
    })
}

export function useRestorePlatformBackup() {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Restore platform database',
        success: (result) => result.message,
        mutationFn: (input: { backupId: string; confirm: boolean }) =>
            orpcClient.backups.restore({
                params: { backupId: input.backupId },
                body: { confirm: input.confirm },
            }),
        invalidate: [orpc.backups.key()],
        onSuccess: () => {
            void queryClient.invalidateQueries({
                queryKey: orpc.backups.key(),
            })
        },
    })
}

export function useCopyPlatformBackupToDestination() {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Copy backup to destination',
        success: (result) => result.message,
        mutationFn: (backupId: string) =>
            orpcClient.backups.copy({ params: { backupId } }),
        invalidate: [orpc.backups.key()],
        onSuccess: () => {
            void queryClient.invalidateQueries({
                queryKey: orpc.backups.key(),
            })
        },
    })
}

/**
 * A restore drill is non-destructive: the runtime restores into a scratch
 * database and drops it. No confirmation flag is required or sent.
 */
export function useDrillPlatformBackup() {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Run restore drill',
        success: (result) => result.message,
        mutationFn: (backupId: string) =>
            orpcClient.backups.drill({
                params: { backupId },
            }),
        invalidate: [orpc.backups.key()],
        onSuccess: () => {
            void queryClient.invalidateQueries({
                queryKey: orpc.backups.key(),
            })
        },
    })
}

export function useDeletePlatformBackup() {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Delete platform database backup',
        success: (result) => result.message,
        mutationFn: (backupId: string) =>
            orpcClient.backups.delete({ params: { backupId } }),
        invalidate: [orpc.backups.key()],
        onSuccess: () => {
            void queryClient.invalidateQueries({
                queryKey: orpc.backups.key(),
            })
        },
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
            const file = await orpcClient.backups.download({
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
