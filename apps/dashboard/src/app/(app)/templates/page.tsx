'use client'

import { LayoutTemplate } from 'lucide-react'

import type {
    TemplateBrowseCatalogueInput,
    TemplateMarketplaceCard,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    Cluster,
    EmptyState,
    Grid,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SearchInput,
    Select,
    SkeletonCard,
    Stack,
    StatusMark,
} from '@deployer/ui/dashboard'

import { useTemplateBrowseCatalogue } from '@/domains/templates/hooks'
import {
    createsLines,
    verifiedBadgeView,
    versionPickerOptions,
} from '@/domains/templates/model'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { TemplatesTemplateId } from '@/routes'
import { usePush } from '@/routes/hooks'

import { RegistrySourcesPanel } from './_components/registry-sources-panel'
import { TemplateAuthoringPanel } from './_components/template-authoring-panel'

const LIST = {
    q: param.string(),
    category: param.string('all'),
    kind: param.oneOf(['all', 'app', 'database'] as const, 'all'),
    provider: param.string('all'),
    runtime: param.string('all'),
    sort: param.oneOf(['popular', 'newest', 'name'] as const, 'popular'),
    verifiedOnly: param.oneOf(['all', 'verified'] as const, 'all'),
    page: param.int(1, { min: 1 }),
}

const SORT_OPTIONS = [
    { value: 'popular', label: 'Most popular' },
    { value: 'newest', label: 'Newest' },
    { value: 'name', label: 'Name' },
] as const

const VERIFIED_OPTIONS = [
    { value: 'all', label: 'All templates' },
    { value: 'verified', label: 'Verified only' },
] as const

interface FacetOption {
    value: string
    label: string
    count: number
}

/**
 * Options for a faceted select: the "all" choice, then every facet the
 * server returned, and finally the current URL value when the facets do
 * not carry it (so a shared link never renders a blank select).
 */
function facetOptions(
    facets: readonly FacetOption[] | undefined,
    allLabel: string,
    current: string
): { value: string; label: string }[] {
    const options: { value: string; label: string }[] = [
        { value: 'all', label: allLabel },
    ]
    for (const facet of facets ?? []) {
        if (facet.value === 'all') continue
        if (options.some((option) => option.value === facet.value)) continue
        options.push({ value: facet.value, label: facet.label })
    }
    if (
        current !== 'all' &&
        !options.some((option) => option.value === current)
    ) {
        options.push({ value: current, label: current })
    }
    return options
}

/**
 * The marketplace gallery. Every filter, sort and the page live in the URL;
 * the server searches, categorizes, sorts and pages, and the cards render
 * the returned items exactly as they arrive.
 */
export default function TemplatesPage() {
    const pushTemplate = usePush(TemplatesTemplateId)
    const { state, set, reset } = useUrlState(LIST)

    const input: TemplateBrowseCatalogueInput = {
        ...(state.q.trim() === '' ? {} : { q: state.q.trim() }),
        ...(state.category === 'all' ? {} : { category: state.category }),
        ...(state.kind === 'all' ? {} : { kind: state.kind }),
        ...(state.provider === 'all'
            ? {}
            : {
                  provider: state.provider as NonNullable<
                      TemplateBrowseCatalogueInput['provider']
                  >,
              }),
        ...(state.runtime === 'all' ? {} : { runtime: state.runtime }),
        ...(state.verifiedOnly === 'verified' ? { verifiedOnly: true } : {}),
        sort: state.sort,
        page: state.page,
        pageSize: 12,
    }
    const catalogue = useTemplateBrowseCatalogue(input)
    const data = catalogue.data
    const items = data?.items ?? []
    const facets = data?.facets
    const total = data?.total ?? 0
    const totalPages = data?.totalPages ?? 1
    const filtered =
        state.q !== '' ||
        state.category !== 'all' ||
        state.kind !== 'all' ||
        state.provider !== 'all' ||
        state.runtime !== 'all' ||
        state.verifiedOnly !== 'all'

    return (
        <PageFrame>
            <PageHeader
                title="Templates"
                description="One-click applications and databases with their validation, requirements and version history."
            />

            <Cluster gap={2}>
                <SearchInput
                    value={state.q}
                    onValueChange={(value) => {
                        set({ q: value, page: 1 })
                    }}
                    debounceMs={200}
                    placeholder="Search templates"
                    className="w-full sm:max-w-xs"
                />
                <Select
                    value={state.category}
                    onValueChange={(value) => {
                        set({ category: value, page: 1 })
                    }}
                    options={facetOptions(
                        facets?.categories,
                        'Every category',
                        state.category
                    )}
                    aria-label="Template category"
                />
                <Select
                    value={state.kind}
                    onValueChange={(value) => {
                        set({
                            kind: value as 'all' | 'app' | 'database',
                            page: 1,
                        })
                    }}
                    options={facetOptions(
                        facets?.kinds,
                        'Every kind',
                        state.kind
                    )}
                    aria-label="Template kind"
                />
                <Select
                    value={state.provider}
                    onValueChange={(value) => {
                        set({ provider: value, page: 1 })
                    }}
                    options={facetOptions(
                        facets?.providers,
                        'Every provider',
                        state.provider
                    )}
                    aria-label="Template provider"
                />
                <Select
                    value={state.runtime}
                    onValueChange={(value) => {
                        set({ runtime: value, page: 1 })
                    }}
                    options={facetOptions(
                        facets?.runtimes,
                        'Every runtime',
                        state.runtime
                    )}
                    aria-label="Template runtime"
                />
                <Select
                    value={state.sort}
                    onValueChange={(value) => {
                        set({
                            sort: value as 'popular' | 'newest' | 'name',
                            page: 1,
                        })
                    }}
                    options={SORT_OPTIONS}
                    aria-label="Sort templates"
                />
                <Select
                    value={state.verifiedOnly}
                    onValueChange={(value) => {
                        set({
                            verifiedOnly: value as 'all' | 'verified',
                            page: 1,
                        })
                    }}
                    options={VERIFIED_OPTIONS}
                    aria-label="Verification"
                />
                {filtered ? (
                    <Button variant="quiet" onClick={reset}>
                        Clear filters
                    </Button>
                ) : null}
            </Cluster>

            {catalogue.isPending ? (
                <Grid cols={3}>
                    {Array.from({ length: 6 }, (_, index) => (
                        <SkeletonCard key={index} lines={3} />
                    ))}
                </Grid>
            ) : catalogue.isError && data === undefined ? (
                <Panel>
                    <ReadError
                        what="the template catalogue"
                        onRetry={() => void catalogue.refetch()}
                    />
                </Panel>
            ) : items.length === 0 ? (
                <Panel>
                    <EmptyState
                        icon={LayoutTemplate}
                        title={
                            filtered
                                ? 'No templates match those filters'
                                : 'No templates yet'
                        }
                        hint={
                            filtered
                                ? 'No templates match those filters. Templates appear here when a stored active app/database template matches the search, category, provider, runtime and verification filters — clear filters to browse the whole catalogue.'
                                : 'No templates in the catalogue yet. Templates appear here once the catalogue is seeded with an active app or database template.'
                        }
                        action={
                            filtered ? (
                                <Button onClick={reset}>Clear filters</Button>
                            ) : undefined
                        }
                    />
                </Panel>
            ) : (
                <>
                    <Grid cols={3}>
                        {items.map((entry: TemplateMarketplaceCard) => {
                            const versions = entry.versions
                            const created = createsLines(entry.creates)
                            const verified = verifiedBadgeView(entry.verified)
                            const parameters = entry.parameters
                            return (
                                <Panel
                                    key={entry.templateId}
                                    title={
                                        <AppLink
                                            href={TemplatesTemplateId({
                                                templateId:
                                                    versions[0]?.templateId ??
                                                    entry.templateId,
                                            })}
                                            className="hover:underline"
                                        >
                                            {entry.name}
                                        </AppLink>
                                    }
                                    meta={<Badge>v{entry.latestVersion}</Badge>}
                                    description={entry.description}
                                    padded
                                >
                                    <Stack gap={3}>
                                        {entry.about &&
                                        entry.about !== entry.description ? (
                                            <p className="text-muted-foreground line-clamp-3">
                                                {entry.about}
                                            </p>
                                        ) : null}
                                        {created.length > 0 ? (
                                            <ul className="text-muted-foreground list-disc space-y-1 ps-5 text-sm">
                                                {created.map((line) => (
                                                    <li key={line}>{line}</li>
                                                ))}
                                            </ul>
                                        ) : null}
                                        <Cluster gap={2}>
                                            <Badge>
                                                {entry.kind === 'database'
                                                    ? 'Database'
                                                    : 'Application'}
                                            </Badge>
                                            <Badge>
                                                {entry.provider.label}
                                            </Badge>
                                            <StatusMark
                                                tone={verified.tone}
                                                word={verified.word}
                                            />
                                            {entry.installCount > 0 ? (
                                                <Badge>
                                                    {entry.installCount} install
                                                    {entry.installCount === 1
                                                        ? ''
                                                        : 's'}
                                                </Badge>
                                            ) : null}
                                        </Cluster>
                                        <Cluster gap={2}>
                                            {entry.categories.map(
                                                (category) => (
                                                    <Badge key={category}>
                                                        {category}
                                                    </Badge>
                                                )
                                            )}
                                            {entry.tags
                                                .slice(0, 3)
                                                .map((tag) => (
                                                    <Badge key={tag}>
                                                        {tag}
                                                    </Badge>
                                                ))}
                                        </Cluster>
                                        {parameters.total > 0 ? (
                                            <p className="text-muted-foreground text-sm">
                                                {parameters.required} required
                                                parameter
                                                {parameters.required === 1
                                                    ? ''
                                                    : 's'}
                                                {parameters.hasSecrets
                                                    ? ' · includes secrets'
                                                    : ''}
                                            </p>
                                        ) : null}
                                        {versions.length > 0 ? (
                                            <Select
                                                value={entry.latestVersion}
                                                onValueChange={(value) => {
                                                    const chosen =
                                                        versions.find(
                                                            (version) =>
                                                                version.version ===
                                                                value
                                                        )
                                                    if (chosen === undefined)
                                                        return
                                                    pushTemplate({
                                                        templateId:
                                                            chosen.templateId,
                                                    })
                                                }}
                                                options={versionPickerOptions(
                                                    versions
                                                )}
                                                aria-label={`${entry.name} version`}
                                            />
                                        ) : null}
                                    </Stack>
                                </Panel>
                            )
                        })}
                    </Grid>
                    <Cluster gap={2}>
                        <Button
                            variant="secondary"
                            disabled={state.page <= 1}
                            onClick={() => {
                                set({ page: state.page - 1 })
                            }}
                        >
                            Previous
                        </Button>
                        <span className="text-muted-foreground text-sm">
                            Page {state.page} of {totalPages} · {total}{' '}
                            templates
                        </span>
                        <Button
                            variant="secondary"
                            disabled={state.page >= totalPages}
                            onClick={() => {
                                set({ page: state.page + 1 })
                            }}
                        >
                            Next
                        </Button>
                    </Cluster>
                </>
            )}

            <TemplateAuthoringPanel />
            <RegistrySourcesPanel />
        </PageFrame>
    )
}
