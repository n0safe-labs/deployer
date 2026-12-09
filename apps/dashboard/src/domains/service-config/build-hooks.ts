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

import { keepPreviousData } from '@tanstack/react-query'

import type {
    ServiceBuildOverview,
    ServiceBuildSaveInput,
    ServiceBuildTriggerPatchInput,
    ServiceBuildTriggerWriteInput,
} from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { normalizeBuilder } from './model'

import type { BuildConfig } from './model'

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
        // ponytail: internal defaults keep the shared validator happy. The screen neither
        // renders nor saves them; add real fields here when the service row stores them.
        timeoutMinutes: 20,
        buildCpu: 2,
        buildMemoryMiB: 4096,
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
    }
}

export function useServiceBuildOverview(serviceId: string) {
    return useQuery({
        ...orpc.serviceBuild.overview.queryOptions({
            input: { params: { serviceId } },
        }),
    })
}

export function useServiceBuildRuns(serviceId: string, limit = 20) {
    return useQuery({
        ...orpc.serviceBuild.runs.queryOptions({
            input: { params: { serviceId }, query: { limit } },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useSaveServiceBuild(serviceId: string) {
    return useMutationToast({
        label: 'Save build settings',
        success: 'Build settings saved. They apply on the next build.',
        mutationFn: (input: ServiceBuildSaveInput) =>
            orpcClient.serviceBuild.save({
                params: { serviceId },
                body: input,
            }),
        invalidate: [orpc.serviceBuild.key()],
    })
}

export function useCreateServiceBuildTrigger(serviceId: string) {
    return useMutationToast({
        label: 'Create deployment rule',
        success:
            'Deployment rule created. It applies to the next matching event.',
        mutationFn: (input: ServiceBuildTriggerWriteInput) =>
            orpcClient.serviceBuild.createTrigger({
                params: { serviceId },
                body: input,
            }),
        invalidate: [orpc.serviceBuild.key()],
    })
}

export function useUpdateServiceBuildTrigger(serviceId: string) {
    return useMutationToast({
        label: 'Save deployment rule',
        success: 'Deployment rule saved.',
        mutationFn: (input: {
            triggerId: string
            patch: ServiceBuildTriggerPatchInput
        }) =>
            orpcClient.serviceBuild.updateTrigger({
                params: { serviceId, triggerId: input.triggerId },
                body: input.patch,
            }),
        invalidate: [orpc.serviceBuild.key()],
    })
}

export function useDeleteServiceBuildTrigger(serviceId: string) {
    return useMutationToast({
        label: 'Delete deployment rule',
        success: 'Deployment rule deleted.',
        mutationFn: (triggerId: string) =>
            orpcClient.serviceBuild.deleteTrigger({
                params: { serviceId, triggerId },
            }),
        invalidate: [orpc.serviceBuild.key()],
    })
}
