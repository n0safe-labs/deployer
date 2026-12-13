'use client'

import { Select } from '@deployer/ui/dashboard'

import { previewStatusLabel } from '@/domains/previews/pr-previews/model'

import type {
    GitProvider,
    PullRequestPreviewStatus,
} from '@deployer/bff-contracts/modules/previews'

export type ProviderFilter = 'all' | GitProvider
export type StatusFilter = 'all' | PullRequestPreviewStatus

export const PROVIDER_FILTERS = [
    'all',
    'github',
    'gitlab',
    'bitbucket',
    'gitea',
] as const

export const STATUS_FILTERS = [
    'all',
    'queued',
    'provisioning',
    'ready',
    'failed',
    'destroying',
    'destroyed',
    'skipped',
] as const

const PROVIDER_LABELS: Record<ProviderFilter, string> = {
    all: 'Every provider',
    github: 'GitHub',
    gitlab: 'GitLab',
    bitbucket: 'Bitbucket',
    gitea: 'Gitea',
}

/**
 * The list's three filters. They live in the URL (the page owns the schema);
 * this component only renders the choice and hands the next value back.
 */
export function PreviewsFilters({
    provider,
    status,
    project,
    projects,
    onProvider,
    onStatus,
    onProject,
}: {
    provider: ProviderFilter
    status: StatusFilter
    project: string
    projects: readonly { id: string; name: string }[]
    onProvider: (value: ProviderFilter) => void
    onStatus: (value: StatusFilter) => void
    onProject: (value: string) => void
}) {
    return (
        <div className="flex flex-wrap items-center gap-2">
            <Select
                aria-label="Filter by git provider"
                className="w-40"
                value={provider}
                onValueChange={(value) => {
                    onProvider(value as ProviderFilter)
                }}
                options={PROVIDER_FILTERS.map((value) => ({
                    value,
                    label: PROVIDER_LABELS[value],
                }))}
            />
            <Select
                aria-label="Filter by preview status"
                className="w-44"
                value={status}
                onValueChange={(value) => {
                    onStatus(value as StatusFilter)
                }}
                options={STATUS_FILTERS.map((value) => ({
                    value,
                    label:
                        value === 'all'
                            ? 'Every status'
                            : previewStatusLabel(value),
                }))}
            />
            <Select
                aria-label="Filter by project"
                className="w-48"
                value={project === '' ? 'all' : project}
                onValueChange={(value) => {
                    onProject(value === 'all' ? '' : value)
                }}
                options={[
                    { value: 'all', label: 'Every project' },
                    ...projects.map((entry) => ({
                        value: entry.id,
                        label: entry.name,
                    })),
                ]}
            />
        </div>
    )
}
