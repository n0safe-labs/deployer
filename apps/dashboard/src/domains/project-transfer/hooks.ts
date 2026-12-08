'use client'

import type {
    ProjectTransferCloneInput,
    ProjectTransferConflictPolicy,
    ProjectTransferExportBundle,
    ProjectTransferFormat,
    ProjectTransferMoveGroupInput,
    ProjectTransferMoveServiceInput,
    ProjectTransferReport,
} from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { downloadTransferBundle, transferSummary } from './model'

/**
 * Data hooks for export/import, clone and move.
 *
 * Nothing polls. An export is a one-shot download; a preview and an import are
 * explicit button presses. A successful write invalidates the tree, the project
 * list and the services index because a move or import changes all three.
 */
const INVALIDATE = [
    orpc.projects.key(),
    orpc.groups.key(),
    orpc.services.key(),
] as const

export function useExportProjectTransfer() {
    return useMutationToast<
        ProjectTransferExportBundle,
        Error,
        { projectId: string; format: ProjectTransferFormat }
    >({
        label: 'Export project',
        success: (bundle) => `${bundle.filename} downloaded`,
        mutationFn: (input) =>
            orpcClient.projects.transfer.export({
                params: { projectId: input.projectId },
                query: { format: input.format },
            }),
        onSuccess: (bundle) => {
            downloadTransferBundle(bundle)
        },
    })
}

export function usePreviewProjectTransfer() {
    return useMutationToast<
        ProjectTransferReport,
        Error,
        {
            content: string
            conflictPolicy: ProjectTransferConflictPolicy
            targetProjectId?: string
            targetProjectName?: string
        }
    >({
        label: 'Preview import',
        success: (report) => transferSummary(report),
        mutationFn: (input) =>
            orpcClient.projects.transfer.previewImport({
                content: input.content,
                conflictPolicy: input.conflictPolicy,
                ...(input.targetProjectId === undefined
                    ? {}
                    : { targetProjectId: input.targetProjectId }),
                ...(input.targetProjectName === undefined
                    ? {}
                    : { targetProjectName: input.targetProjectName }),
            }),
    })
}

export function useImportProjectTransfer() {
    return useMutationToast<
        ProjectTransferReport,
        Error,
        {
            content: string
            conflictPolicy: ProjectTransferConflictPolicy
            targetProjectId?: string
            targetProjectName?: string
            domainSuffix?: string
        }
    >({
        label: 'Import project',
        success: (report) => transferSummary(report),
        mutationFn: (input) =>
            orpcClient.projects.transfer.import({
                content: input.content,
                conflictPolicy: input.conflictPolicy,
                ...(input.targetProjectId === undefined
                    ? {}
                    : { targetProjectId: input.targetProjectId }),
                ...(input.targetProjectName === undefined
                    ? {}
                    : { targetProjectName: input.targetProjectName }),
                ...(input.domainSuffix === undefined
                    ? {}
                    : { domainSuffix: input.domainSuffix }),
            }),
        invalidate: INVALIDATE,
    })
}

export function useCloneProjectTransfer() {
    return useMutationToast<
        ProjectTransferReport,
        Error,
        { projectId: string; body: ProjectTransferCloneInput }
    >({
        label: 'Clone project',
        success: (report) => transferSummary(report),
        mutationFn: (input) =>
            orpcClient.projects.transfer.clone({
                params: { projectId: input.projectId },
                body: input.body,
            }),
        invalidate: INVALIDATE,
    })
}

export function useMoveServiceProjectTransfer() {
    return useMutationToast<
        ProjectTransferReport,
        Error,
        { serviceId: string; body: ProjectTransferMoveServiceInput }
    >({
        label: 'Move service',
        success: 'Service moved',
        mutationFn: (input) =>
            orpcClient.projects.transfer.moveService({
                params: { serviceId: input.serviceId },
                body: input.body,
            }),
        invalidate: INVALIDATE,
    })
}

export function useMoveGroupProjectTransfer() {
    return useMutationToast<
        ProjectTransferReport,
        Error,
        { groupId: string; body: ProjectTransferMoveGroupInput }
    >({
        label: 'Move group',
        success: 'Group moved',
        mutationFn: (input) =>
            orpcClient.projects.transfer.moveGroup({
                params: { groupId: input.groupId },
                body: input.body,
            }),
        invalidate: INVALIDATE,
    })
}
