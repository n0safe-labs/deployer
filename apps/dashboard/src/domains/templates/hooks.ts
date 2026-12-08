'use client'

import { keepPreviousData, useMutation } from '@tanstack/react-query'

import type { TemplateListInput } from '@deployer/bff-contracts'
import type {
    DeploymentTemplate,
    TemplateCompatibilityValidationInput,
    TemplateInstallInput,
    TemplateInstallation,
    TemplateVersionMigrationApplyInput,
    TemplateVersionMigrationApplyResult,
    TemplateVersionMigrationPreviewInput,
    TemplateVersionMigrationPreviewResult,
} from '@deployer/contracts-entities'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { toTemplateEntry, toTemplateValidationInput } from './model'

/**
 * Only the installable catalogue is offered: an `app` or `database` template creates a
 * service, while the other kinds (provider, build, deploy, route, preview, dependency)
 * configure an existing one and cannot be launched on their own. An inactive row is a
 * catalogue draft or a retired version, not a starter.
 */
const CATALOGUE_QUERY = {
    limit: 100,
    offset: 0,
    sortBy: 'name',
    sortDirection: 'asc',
    filter: {
        kind: { operator: 'in', value: ['app', 'database'] },
        status: { operator: 'eq', value: 'active' },
    },
} satisfies TemplateListInput

/**
 * The selectable templates, read from the project service through the BFF.
 *
 * The query returns whole stored rows; `select` maps them to the launch shape once per
 * response and drops rows that are not installable or whose config no longer matches.
 */
export function useTemplates() {
    return useQuery({
        ...orpc.template.list.queryOptions({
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

/** One stored template row; the detail page renders its real config and provenance. */
export function useTemplate(templateId: string) {
    return useQuery({
        ...orpc.template.findById.queryOptions({
            input: { params: { id: templateId } },
        }),
        placeholderData: keepPreviousData,
        enabled: templateId !== '',
    })
}

/** The registry: every transform plus the newest version each kind reaches. */
export function useVersionMigrations() {
    return useQuery({
        ...orpc.template.listVersionMigrations.queryOptions({
            input: { query: {} },
        }),
        placeholderData: keepPreviousData,
    })
}

/** Install provenance for one template, newest first. */
export function useTemplateInstallations(templateId: string) {
    return useQuery({
        ...orpc.template.listInstallations.queryOptions({
            input: { query: { templateId } },
        }),
        placeholderData: keepPreviousData,
        enabled: templateId !== '',
    })
}

/**
 * The stored row as `template.validate` sees it. The row is already schema-valid
 * (the store parses it); this asks the service for its semantic rules too.
 */
export function useTemplateValidation(row: DeploymentTemplate | undefined) {
    return useQuery({
        ...orpc.template.validate.queryOptions({
            input: {
                template:
                    row === undefined ? {} : toTemplateValidationInput(row),
            },
        }),
        enabled: row !== undefined,
    })
}

/** Compatibility against the target node; absent facts come back `unknown`. */
export function useTemplateCompatibility(
    input: TemplateCompatibilityValidationInput,
    options: { enabled?: boolean } = {}
) {
    return useQuery({
        ...orpc.template.validateCompatibility.queryOptions({ input }),
        enabled: options.enabled ?? true,
    })
}

/** A preview is a read: nothing is written until the apply is confirmed. */
export function usePreviewTemplateMigration() {
    return useMutation<
        TemplateVersionMigrationPreviewResult,
        Error,
        TemplateVersionMigrationPreviewInput
    >({
        mutationFn: (input) =>
            orpcClient.template.previewVersionMigration(input),
    })
}

export function useApplyTemplateMigration(
    onApplied?: (result: TemplateVersionMigrationApplyResult) => void
) {
    return useMutationToast<
        TemplateVersionMigrationApplyResult,
        Error,
        TemplateVersionMigrationApplyInput
    >({
        label: 'Apply template migration',
        success: (result) =>
            `Template migrated from ${result.previousVersion} to ${result.nextVersion}`,
        invalidate: [orpc.template.key()],
        mutationFn: (input) => orpcClient.template.applyVersionMigration(input),
        onSuccess: (result) => {
            onApplied?.(result)
        },
    })
}

export function useInstallTemplate(
    onInstalled?: (installation: TemplateInstallation) => void
) {
    return useMutationToast<TemplateInstallation, Error, TemplateInstallInput>({
        label: 'Install template',
        success: (installation) => `${installation.name} installed`,
        invalidate: [
            orpc.template.key(),
            orpc.projects.key(),
            orpc.services.key(),
            orpc.groups.key(),
        ],
        mutationFn: (input) => orpcClient.template.install(input),
        onSuccess: (installation) => {
            onInstalled?.(installation)
        },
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
        ...orpc.projects.list.queryOptions({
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
