'use client'

import { useQueryClient } from '@tanstack/react-query'

import type {
    ProjectTransferCloneInput,
    ProjectTransferConflictPolicy,
    ProjectTransferExportBundle,
    ProjectTransferFormat,
    ProjectTransferMoveGroupInput,
    ProjectTransferMoveServiceInput,
    ProjectTransferReport,
} from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { projectTransferEndpoints } from './endpoints'
import { projectTransferInvalidations } from './invalidations'
import { downloadTransferBundle, transferSummary } from './model'

/**
 * Data hooks for export/import, clone and move.
 *
 * Nothing polls. An export is a one-shot download; a preview and an import are
 * explicit button presses. A successful write invalidates the tree, the project
 * list and the services index because a move or import changes all three.
 */
export function useExportProjectTransfer() {
    return useMutationToast<
        ProjectTransferExportBundle,
        Error,
        { projectId: string; format: ProjectTransferFormat }
    >({
        label: 'Export project',
        success: (bundle) => `${bundle.filename} downloaded`,
        mutationFn: (input) =>
            projectTransferEndpoints.transferExport.call({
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
            projectTransferEndpoints.transferPreviewImport.call({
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
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        projectTransferEndpoints,
        projectTransferInvalidations,
        qc
    )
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
            projectTransferEndpoints.transferImport.call({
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
        onSuccess: enhanced.transferImport.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useCloneProjectTransfer() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        projectTransferEndpoints,
        projectTransferInvalidations,
        qc
    )
    return useMutationToast<
        ProjectTransferReport,
        Error,
        { projectId: string; body: ProjectTransferCloneInput }
    >({
        label: 'Clone project',
        success: (report) => transferSummary(report),
        mutationFn: (input) =>
            projectTransferEndpoints.transferClone.call({
                params: { projectId: input.projectId },
                body: input.body,
            }),
        onSuccess: enhanced.transferClone.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useMoveServiceProjectTransfer() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        projectTransferEndpoints,
        projectTransferInvalidations,
        qc
    )
    return useMutationToast<
        ProjectTransferReport,
        Error,
        { serviceId: string; body: ProjectTransferMoveServiceInput }
    >({
        label: 'Move service',
        success: 'Service moved',
        mutationFn: (input) =>
            projectTransferEndpoints.transferMoveService.call({
                params: { serviceId: input.serviceId },
                body: input.body,
            }),
        onSuccess: enhanced.transferMoveService.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useMoveGroupProjectTransfer() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        projectTransferEndpoints,
        projectTransferInvalidations,
        qc
    )
    return useMutationToast<
        ProjectTransferReport,
        Error,
        { groupId: string; body: ProjectTransferMoveGroupInput }
    >({
        label: 'Move group',
        success: 'Group moved',
        mutationFn: (input) =>
            projectTransferEndpoints.transferMoveGroup.call({
                params: { groupId: input.groupId },
                body: input.body,
            }),
        onSuccess: enhanced.transferMoveGroup.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}
