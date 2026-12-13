'use client'

import { LayoutTemplate } from 'lucide-react'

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

import { useTemplateCatalogue } from '@/domains/templates/hooks'
import { versionPickerOptions } from '@/domains/templates/model'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { TemplatesTemplateId } from '@/routes'
import { usePush } from '@/routes/hooks'

const LIST = {
    q: param.string(),
    kind: param.oneOf(['all', 'app', 'database'] as const, 'all'),
}

const KIND_OPTIONS = [
    { value: 'all', label: 'Every kind' },
    { value: 'app', label: 'Applications' },
    { value: 'database', label: 'Databases' },
] as const

/**
 * The built-in catalogue. Every card is one stored key with its real version
 * rows; the newest stored row is the badge, and the picker opens the chosen
 * row's own URL. Nothing on this screen advertises a transform target.
 */
export default function TemplatesPage() {
    const pushTemplate = usePush(TemplatesTemplateId)
    const { state, set, reset } = useUrlState(LIST)
    const templates = useTemplateCatalogue()

    const rows = (templates.data?.data ?? []).filter((entry) => {
        if (state.kind !== 'all' && entry.kind !== state.kind) return false
        if (state.q.trim() === '') return true
        const needle = state.q.trim().toLowerCase()
        return (
            entry.name.toLowerCase().includes(needle) ||
            entry.key.toLowerCase().includes(needle) ||
            entry.description.toLowerCase().includes(needle) ||
            entry.tags.some((tag) => tag.toLowerCase().includes(needle))
        )
    })
    const filtered = state.q !== '' || state.kind !== 'all'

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
                        set({ q: value })
                    }}
                    debounceMs={200}
                    placeholder="Search templates"
                    className="w-full sm:max-w-xs"
                />
                <Select
                    value={state.kind}
                    onValueChange={(value) => {
                        set({
                            kind: value as (typeof KIND_OPTIONS)[number]['value'],
                        })
                    }}
                    options={KIND_OPTIONS}
                    aria-label="Template kind"
                />
                {filtered ? (
                    <Button variant="quiet" onClick={reset}>
                        Clear filters
                    </Button>
                ) : null}
            </Cluster>

            {templates.isPending ? (
                <Grid cols={3}>
                    {Array.from({ length: 6 }, (_, index) => (
                        <SkeletonCard key={index} lines={3} />
                    ))}
                </Grid>
            ) : templates.isError && templates.data === undefined ? (
                <Panel>
                    <ReadError
                        what="the template catalogue"
                        onRetry={() => void templates.refetch()}
                    />
                </Panel>
            ) : rows.length === 0 ? (
                <Panel>
                    <EmptyState
                        icon={LayoutTemplate}
                        title={
                            filtered
                                ? 'No template matches those filters'
                                : 'No templates in the catalogue'
                        }
                        hint={
                            filtered
                                ? 'Clear the search or choose another kind.'
                                : 'The catalogue is seeded at boot; check that the project service applied its migrations.'
                        }
                        action={
                            filtered ? (
                                <Button onClick={reset}>Clear filters</Button>
                            ) : undefined
                        }
                    />
                </Panel>
            ) : (
                <Grid cols={3}>
                    {rows.map((entry) => {
                        const versions = entry.versions
                        const newest = versions[0]
                        return (
                            <Panel
                                key={entry.id}
                                title={
                                    <AppLink
                                        href={TemplatesTemplateId({
                                            templateId:
                                                newest?.templateId ?? entry.id,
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
                                    <p className="text-muted-foreground line-clamp-3">
                                        {entry.about}
                                    </p>
                                    <Cluster gap={2}>
                                        <Badge>
                                            {entry.kind === 'database'
                                                ? 'Database'
                                                : 'Application'}
                                        </Badge>
                                        <Badge>
                                            {entry.official
                                                ? 'Platform'
                                                : 'Custom'}
                                        </Badge>
                                        {entry.tags.slice(0, 3).map((tag) => (
                                            <Badge key={tag}>{tag}</Badge>
                                        ))}
                                    </Cluster>
                                    <Cluster gap={2}>
                                        <StatusMark
                                            tone={
                                                versions.length === 1
                                                    ? 'live'
                                                    : 'idle'
                                            }
                                            word={
                                                versions.length === 0
                                                    ? 'Version not checked'
                                                    : versions.length === 1
                                                      ? 'Latest'
                                                      : `${String(versions.length)} versions`
                                            }
                                        />
                                        {entry.requires === null ? null : (
                                            <span className="text-muted-foreground">
                                                node requirements declared
                                            </span>
                                        )}
                                    </Cluster>
                                    {versions.length > 0 ? (
                                        <Select
                                            value={entry.latestVersion}
                                            onValueChange={(value) => {
                                                const chosen = versions.find(
                                                    (version) =>
                                                        version.version ===
                                                        value
                                                )
                                                if (chosen === undefined) return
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
            )}
        </PageFrame>
    )
}
