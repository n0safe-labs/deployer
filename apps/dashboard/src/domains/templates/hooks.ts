'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type {
    TemplateBrowseCatalogueInput,
    TemplateInstallInput,
    TemplateListInput,
    TemplateListRolloutsInput,
    TemplateParametersValidationResult,
    TemplateRegistryCreateSourceInput,
    TemplateRegistryEventListInput,
    TemplateRegistryEventListResult,
    TemplateRegistryManifestImportInput,
    TemplateRegistryManifestImportResult,
    TemplateRegistryPublishInput,
    TemplateRegistryPublishResult,
    TemplateRegistrySourceListResult,
    TemplateRegistrySourceRecord,
    TemplateRegistrySyncSourceInput,
    TemplateRegistrySyncSourceResult,
    TemplateRegistryUpdateSourceInput,
    TemplateRegistryVerifyInput,
    TemplateRegistryVerifyResult,
    TemplateRolloutInput,
    TemplateRolloutResult,
    TemplateVerificationRecord,
} from '@deployer/bff-contracts'
import type {
    TemplateCreateInput,
    TemplateInstallation,
    TemplateNodeFacts,
    TemplateUpdateInput,
    TemplateVersionMigrationApplyInput,
    TemplateVersionMigrationApplyResult,
} from '@deployer/contracts-entities'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { templatesEndpoints } from './endpoints'
import { templatesInvalidations } from './invalidations'
import { toTemplateEntry, withTemplateVersions } from './model'

/**
 * Only the installable catalogue is offered: an `app` or `database` template creates a
 * service, while the other kinds (provider, build, deploy, route, preview, dependency)
 * configure an existing one and cannot be launched on their own. An inactive row is a
 * catalogue draft or a retired version, not a starter.
 */
const CATALOGUE_QUERY = {
    // The catalogue stores one row per version; ~50 keys × 3 rows must fit in
    // ONE page so the edge can group every key's timeline.
    limit: 250,
    offset: 0,
    sortBy: 'name',
    sortDirection: 'asc',
    filter: {
        kind: { operator: 'in', value: ['app', 'database'] },
        status: { operator: 'eq', value: 'active' },
    },
} satisfies TemplateListInput

/**
 * The catalogue page read: one representative row per key plus that key's whole
 * version timeline, in one composed edge call.
 *
 * `latestVersions` is still returned, but the cards never compare against it: a
 * kind-wide transform ceiling is not the key's own latest stored row.
 */
export function useTemplateCatalogue() {
    return useQuery({
        ...templatesEndpoints.catalogue.queryOptions({
            input: { query: CATALOGUE_QUERY },
        }),
        select: (answer) => {
            const versionsByKey = new Map(
                answer.entries.map(
                    (entry) => [entry.key, entry.versions] as const
                )
            )
            return {
                data: answer.data.flatMap((row) => {
                    const entry = toTemplateEntry(row)
                    return entry === null
                        ? []
                        : [
                              withTemplateVersions(
                                  entry,
                                  versionsByKey.get(entry.key) ?? []
                              ),
                          ]
                }),
                latestVersions: answer.latestVersions,
                entries: answer.entries,
            }
        },
        placeholderData: keepPreviousData,
    })
}

/**
 * The selectable templates for the create-service flow.
 *
 * `select` maps the launch shape once per response and drops rows that are not
 * installable or whose config no longer matches. It reads the same cached
 * catalogue response as `useTemplateCatalogue`.
 */
export function useTemplates() {
    return useQuery({
        ...templatesEndpoints.catalogue.queryOptions({
            input: { query: CATALOGUE_QUERY },
        }),
        select: (answer) =>
            answer.data.flatMap((row) => {
                const entry = toTemplateEntry(row)
                return entry === null ? [] : [entry]
            }),
        placeholderData: keepPreviousData,
    })
}

/**
 * One template's detail screen: the row, its installations, the version registry,
 * validation and compatibility in ONE read. Passing `target` is a what-if preview
 * of the facts panel; it never gates the install.
 */
export function useTemplateDetail(
    templateId: string,
    target?: TemplateNodeFacts
) {
    return useQuery({
        ...templatesEndpoints.detail.queryOptions({
            input: {
                params: { templateId },
                body: target === undefined ? {} : { target },
            },
        }),
        placeholderData: keepPreviousData,
        enabled: templateId !== '',
    })
}

/**
 * The marketplace gallery read. The server filters, sorts and pages; the
 * client renders items as returned and never filters or sorts them itself.
 */
export function useTemplateBrowseCatalogue(
    input: TemplateBrowseCatalogueInput
) {
    return useQuery({
        ...templatesEndpoints.browseCatalogue.queryOptions({
            input: { query: input },
        }),
        placeholderData: keepPreviousData,
    })
}

export interface TemplateValidateParametersInput {
    templateId: string
    version: string
    values: Record<string, string>
}

/**
 * Server validation of parameter values before install. A raw mutation with
 * no success toast and no invalidation: validation changes nothing, and the
 * caller renders `fieldErrors` next to the fields.
 */
export function useValidateTemplateParameters() {
    return useMutation<
        TemplateParametersValidationResult,
        Error,
        TemplateValidateParametersInput
    >({
        mutationFn: (input) =>
            templatesEndpoints.validateParameters.call(input),
    })
}

export interface TemplateRunVerificationInput {
    templateId: string
    version: string
    mode?: 'install-shape' | 'deploy-smoke'
    serviceId?: string
    environment?: string
}

/** Run the platform verification for one exact version (operators only). */
export function useRunTemplateVerification() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        templatesEndpoints,
        templatesInvalidations,
        qc
    )
    return useMutationToast<
        TemplateVerificationRecord,
        Error,
        TemplateRunVerificationInput
    >({
        label: 'Run template verification',
        success: 'Template verification run',
        mutationFn: (input: TemplateRunVerificationInput) =>
            templatesEndpoints.runVerification.call({
                ...input,
                mode: input.mode ?? 'install-shape',
            }),
        onSuccess: enhanced.runVerification.withInvalidationOnSuccess(),
    })
}

/** A preview is a read: nothing is written until the apply is confirmed. */
export function usePreviewTemplateMigration() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        templatesEndpoints,
        templatesInvalidations,
        qc
    )
    return useMutation({
        ...enhanced.previewVersionMigration.mutationOptions(),
    })
}

export function useApplyTemplateMigration(
    onApplied?: (result: TemplateVersionMigrationApplyResult) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        templatesEndpoints,
        templatesInvalidations,
        qc
    )
    return useMutationToast<
        TemplateVersionMigrationApplyResult,
        Error,
        TemplateVersionMigrationApplyInput
    >({
        label: 'Update template installation',
        success: (result) =>
            `Installation updated from ${result.previousVersion} to ${result.nextVersion}; running service unchanged`,
        mutationFn: (input) =>
            templatesEndpoints.applyVersionMigration.call(input),
        onSuccess: enhanced.applyVersionMigration.withInvalidationOnSuccess(
            (result) => {
                onApplied?.(result)
            }
        ),
    })
}

export function useInstallTemplate(
    onInstalled?: (installation: TemplateInstallation) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        templatesEndpoints,
        templatesInvalidations,
        qc
    )
    return useMutationToast<TemplateInstallation, Error, TemplateInstallInput>({
        label: 'Install template',
        success: (installation) => `${installation.name} installed`,
        mutationFn: (input) => templatesEndpoints.install.call(input),
        onSuccess: enhanced.install.withInvalidationOnSuccess(
            (installation) => {
                onInstalled?.(installation)
            }
        ),
    })
}

export interface TemplateProjectOption {
    value: string
    label: string
    archived: boolean
}

/** Existing projects for the install sheet; installing without one creates a project. */
export function useTemplateProjectChoices() {
    const projects = useQuery({
        ...templatesEndpoints.projectsList.queryOptions({
            input: { query: { limit: 100, offset: 0 } },
        }),
        placeholderData: keepPreviousData,
    })
    return {
        options: (projects.data?.items ?? []).map(
            (project): TemplateProjectOption => ({
                value: project.id,
                label: project.name,
                archived: project.archived,
            })
        ),
        loading: projects.isPending,
        failed: projects.isError && projects.data === undefined,
        error: projects.error,
    }
}

// ── G07-F5: authoring, registry trust, deploy-smoke and rollouts ───────────

export function useCreateTemplate(onCreated?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        templatesEndpoints,
        templatesInvalidations,
        qc
    )
    return useMutationToast<unknown, Error, TemplateCreateInput>({
        label: 'Create template',
        success: 'Template created',
        mutationFn: (input) => templatesEndpoints.create.call(input as never),
        onSuccess: enhanced.create.withInvalidationOnSuccess(() => {
            onCreated?.()
        }),
    })
}

export function useUpdateTemplate(onUpdated?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        templatesEndpoints,
        templatesInvalidations,
        qc
    )
    return useMutationToast<unknown, Error, TemplateUpdateInput>({
        label: 'Update template',
        success: 'Template updated',
        mutationFn: (input) => templatesEndpoints.update.call(input as never),
        onSuccess: enhanced.update.withInvalidationOnSuccess(() => {
            onUpdated?.()
        }),
    })
}

export function useDeleteTemplate(onDeleted?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        templatesEndpoints,
        templatesInvalidations,
        qc
    )
    return useMutationToast<unknown, Error, { id: string }>({
        label: 'Delete template',
        success: 'Template deleted',
        mutationFn: ({ id }) =>
            templatesEndpoints.delete.call({ params: { id } } as never),
        onSuccess: enhanced.delete.withInvalidationOnSuccess(() => {
            onDeleted?.()
        }),
    })
}

export function useTemplateRollout(
    onRolled?: (result: TemplateRolloutResult) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        templatesEndpoints,
        templatesInvalidations,
        qc
    )
    return useMutationToast<TemplateRolloutResult, Error, TemplateRolloutInput>(
        {
            label: 'Roll out template update',
            success: (result) =>
                result.rollout.state === 'applied'
                    ? `Template update rolled out to service (deployment ${result.rollout.deploymentId ?? 'pending'})`
                    : result.rollout.state === 'config-pending'
                      ? 'Records updated; rollout is config-pending'
                      : `Rollout ${result.rollout.state}`,
            mutationFn: (input) =>
                templatesEndpoints.rolloutVersion.call(input as never),
            onSuccess: enhanced.rolloutVersion.withInvalidationOnSuccess(
                (result) => {
                    onRolled?.(result)
                }
            ),
        }
    )
}

export function useTemplateRollouts(input: TemplateListRolloutsInput) {
    return useQuery({
        ...templatesEndpoints.listRollouts.queryOptions({
            input: { query: input },
        }),
        placeholderData: keepPreviousData,
        enabled:
            input.installationId !== undefined || input.projectId !== undefined,
    })
}

export function useRegistrySources() {
    return useQuery({
        ...templatesEndpoints.listRegistrySources.queryOptions({
            input: {},
        }),
        placeholderData: keepPreviousData,
    })
}

export function useRegistryEvents(input: TemplateRegistryEventListInput = {}) {
    return useQuery({
        ...templatesEndpoints.listRegistryEvents.queryOptions({
            input: { query: input },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useCreateRegistrySource(onCreated?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        templatesEndpoints,
        templatesInvalidations,
        qc
    )
    return useMutationToast<
        TemplateRegistrySourceRecord,
        Error,
        TemplateRegistryCreateSourceInput
    >({
        label: 'Add registry source',
        success: 'Registry source added',
        mutationFn: (input) =>
            templatesEndpoints.createRegistrySource.call(input as never),
        onSuccess: enhanced.createRegistrySource.withInvalidationOnSuccess(
            () => {
                onCreated?.()
            }
        ),
    })
}

export function useUpdateRegistrySource(onUpdated?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        templatesEndpoints,
        templatesInvalidations,
        qc
    )
    return useMutationToast<
        TemplateRegistrySourceRecord,
        Error,
        TemplateRegistryUpdateSourceInput
    >({
        label: 'Update registry source',
        success: 'Registry source updated',
        mutationFn: (input) =>
            templatesEndpoints.updateRegistrySource.call(input as never),
        onSuccess: enhanced.updateRegistrySource.withInvalidationOnSuccess(
            () => {
                onUpdated?.()
            }
        ),
    })
}

export function useDeleteRegistrySource(onDeleted?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        templatesEndpoints,
        templatesInvalidations,
        qc
    )
    return useMutationToast<{ success: boolean }, Error, { sourceId: string }>({
        label: 'Delete registry source',
        success: 'Registry source deleted',
        mutationFn: (input) =>
            templatesEndpoints.deleteRegistrySource.call(input as never),
        onSuccess: enhanced.deleteRegistrySource.withInvalidationOnSuccess(
            () => {
                onDeleted?.()
            }
        ),
    })
}

export function useImportRegistryManifest() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        templatesEndpoints,
        templatesInvalidations,
        qc
    )
    return useMutationToast<
        TemplateRegistryManifestImportResult,
        Error,
        TemplateRegistryManifestImportInput
    >({
        label: 'Import registry manifest',
        success: (result) =>
            `Imported ${String(result.versions)} version(s) from ${result.sourceId}`,
        mutationFn: (input) =>
            templatesEndpoints.importRegistryManifest.call(input as never),
        onSuccess: enhanced.importRegistryManifest.withInvalidationOnSuccess(),
    })
}

export function useSyncRegistrySource() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        templatesEndpoints,
        templatesInvalidations,
        qc
    )
    return useMutationToast<
        TemplateRegistrySyncSourceResult,
        Error,
        TemplateRegistrySyncSourceInput
    >({
        label: 'Sync registry source',
        success: (result) =>
            `Synced ${result.source.name} (${result.event.status})`,
        mutationFn: (input) =>
            templatesEndpoints.syncRegistrySource.call({
                ...input,
                allowUntrusted: input.allowUntrusted ?? false,
            } as never),
        onSuccess: enhanced.syncRegistrySource.withInvalidationOnSuccess(),
    })
}

export function usePublishRegistryManifest() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        templatesEndpoints,
        templatesInvalidations,
        qc
    )
    return useMutationToast<
        TemplateRegistryPublishResult,
        Error,
        TemplateRegistryPublishInput
    >({
        label: 'Publish registry manifest',
        success: 'Registry manifest signed and published',
        mutationFn: (input) =>
            templatesEndpoints.publishRegistryManifest.call(input as never),
        onSuccess: enhanced.publishRegistryManifest.withInvalidationOnSuccess(),
    })
}

export function useVerifyRegistrySignature() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        templatesEndpoints,
        templatesInvalidations,
        qc
    )
    return useMutationToast<
        TemplateRegistryVerifyResult,
        Error,
        TemplateRegistryVerifyInput
    >({
        label: 'Verify registry signature',
        success: (result) =>
            `Signature ${result.signatureStatus} (${result.valid ? 'valid' : 'not valid'})`,
        mutationFn: (input) =>
            templatesEndpoints.verifyRegistrySignature.call(input as never),
        onSuccess: enhanced.verifyRegistrySignature.withInvalidationOnSuccess(),
    })
}
