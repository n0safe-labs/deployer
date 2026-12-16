'use client'

/**
 * Data hooks for a service's Build tab.
 *
 * ── WHAT IS REAL ────────────────────────────────────────────────────────────
 * `overview` is the service row: its saved provider/runner config, the project's
 * deployment rules and the builder/runner on record. `runs` is the runtime's deployment
 * ledger for the service, so every row is a build/release that actually ran. `save`
 * forwards the edited config to the project service, which merges and validates it.
 *
 * ── WHAT IS NOT HERE ────────────────────────────────────────────────────────
 * There is no cache read and no cache-clear mutation: the runtime exposes neither. The
 * screen says "Not reported" and disables the action instead of seeding a size.
 */

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    ServiceBuildOverview,
    ServiceBuildSaveInput,
    ServiceBuildTriggerPatchInput,
    ServiceBuildTriggerWriteInput,
} from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { serviceConfigEndpoints } from '../endpoints'
import { serviceConfigInvalidations } from '../invalidations'
import { normalizeBuilder } from '../model'

import type { BuildConfig } from '../model'

/** The screen's editable model over the values the service row stores. */
export function toBuildConfig(overview: ServiceBuildOverview): BuildConfig {
    const { service, build } = overview
    return {
        builder: normalizeBuilder(service.builderId),
        rootDirectory: build.rootDirectory ?? '',
        dockerfilePath: build.dockerfilePath ?? '',
        installCommand: '',
        buildCommand: '',
        outputDirectory: '',
        buildArgs: Object.entries(build.buildArgs).map(([key, value]) => ({
            id: key,
            key,
            value,
            secret: false,
        })),
        // The service row stores no cache switch; the runtime always seeds its own cache.
        cache: false,
        watchPaths: build.watchPaths,
        autoDeploy: build.autoDeploy ?? false,
        timeoutMinutes: build.timeoutMinutes ?? 20,
        buildCpu: build.buildCpu ?? 2,
        buildMemoryMiB: build.buildMemoryMiB ?? 4096,
    }
}

/** The subset of the draft the service row can actually store. */
export function toSaveInput(build: BuildConfig): ServiceBuildSaveInput {
    return {
        rootDirectory: build.rootDirectory.trim(),
        dockerfilePath: build.dockerfilePath.trim(),
        watchPaths: build.watchPaths.map((path) => path.trim()).filter(Boolean),
        autoDeploy: build.autoDeploy,
        buildArgs: Object.fromEntries(
            build.buildArgs
                .filter((arg) => arg.key.trim() !== '')
                .map((arg) => [arg.key.trim(), arg.value])
        ),
        timeoutMinutes: build.timeoutMinutes,
        buildCpu: build.buildCpu,
        buildMemoryMiB: build.buildMemoryMiB,
    }
}

export function useServiceBuildOverview(serviceId: string) {
    return useQuery({
        ...serviceConfigEndpoints.buildOverview.queryOptions({
            input: { params: { serviceId } },
        }),
    })
}

export function useServiceBuildRuns(serviceId: string, limit = 20) {
    return useQuery({
        ...serviceConfigEndpoints.buildRuns.queryOptions({
            input: { params: { serviceId }, query: { limit } },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useSaveServiceBuild(serviceId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        serviceConfigEndpoints,
        serviceConfigInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Save build settings',
        success: 'Build settings saved. They apply on the next build.',
        mutationFn: (input: ServiceBuildSaveInput) =>
            serviceConfigEndpoints.buildSave.call({
                params: { serviceId },
                body: input,
            }),
        onSuccess: enhanced.buildSave.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useCreateServiceBuildTrigger(serviceId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        serviceConfigEndpoints,
        serviceConfigInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Create deployment rule',
        success:
            'Deployment rule created. It applies to the next matching event.',
        mutationFn: (input: ServiceBuildTriggerWriteInput) =>
            serviceConfigEndpoints.buildCreateTrigger.call({
                params: { serviceId },
                body: input,
            }),
        onSuccess: enhanced.buildCreateTrigger.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useUpdateServiceBuildTrigger(serviceId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        serviceConfigEndpoints,
        serviceConfigInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Save deployment rule',
        success: 'Deployment rule saved.',
        mutationFn: (input: {
            triggerId: string
            patch: ServiceBuildTriggerPatchInput
        }) =>
            serviceConfigEndpoints.buildUpdateTrigger.call({
                params: { serviceId, triggerId: input.triggerId },
                body: input.patch,
            }),
        onSuccess: enhanced.buildUpdateTrigger.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useDeleteServiceBuildTrigger(serviceId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        serviceConfigEndpoints,
        serviceConfigInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Delete deployment rule',
        success: 'Deployment rule deleted.',
        mutationFn: (triggerId: string) =>
            serviceConfigEndpoints.buildDeleteTrigger.call({
                params: { serviceId, triggerId },
            }),
        onSuccess: enhanced.buildDeleteTrigger.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}
