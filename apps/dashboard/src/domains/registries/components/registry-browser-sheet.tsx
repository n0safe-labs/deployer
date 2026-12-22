'use client'

import { useState } from 'react'

import {
    Bytes,
    Button,
    cn,
    DataTable,
    EmptyState,
    errorMessage,
    Field,
    InlineAlert,
    KeyValueList,
    SearchInput,
    Sheet,
    SheetContent,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import {
    useRegistryManifest,
    useRegistryRepositories,
    useRegistryTags,
} from '@/domains/registries/hooks'

import {
    filterTags,
    imageForTag,
    type RegistryBrowserTarget,
    shortDigest,
    tagManifestNote,
} from '../models/browse-model'
import { mutationsCopy } from '../models/mutations-copy'

/**
 * FEAT-042 — browse one registry without pulling or mutating anything.
 *
 * ── WHY A CATALOG CAN BE "UNSUPPORTED" ──────────────────────────────────────
 * `_catalog` is optional in the Registry v2 API; Docker Hub and GHCR do not expose it. The sheet
 * renders the registry's own reason and keeps the repository field usable, because tags and
 * manifests work even when the catalog does not. It never draws an empty list for that case.
 *
 * ── WHAT IT DOES NOT DO ─────────────────────────────────────────────────────
 * It lists repositories and tags, resolves a manifest, and prefills an image reference. It has
 * no push, delete, retag or visibility action itself; when the caller passes
 * `onManageMutations`, the footer opens the separate mutations sheet instead.
 */
export function RegistryBrowserSheet({
    registry,
    open,
    onOpenChange,
    onUseImage,
    onManageMutations,
}: {
    registry: RegistryBrowserTarget
    open: boolean
    onOpenChange: (open: boolean) => void
    /** Prefills the caller's image source; absent when the browser is read-only. */
    onUseImage?: (image: string) => void
    /** Opens the sibling mutations sheet for this registry; absent without write access. */
    onManageMutations?: (registry: RegistryBrowserTarget) => void
}) {
    const [search, setSearch] = useState('')
    const [typedRepository, setTypedRepository] = useState('')
    const [repository, setRepository] = useState('')
    const [tagFilter, setTagFilter] = useState('')
    const [selectedTag, setSelectedTag] = useState<string | null>(null)

    const catalog = useRegistryRepositories(registry.id, search)
    const tags = useRegistryTags(registry.id, repository)
    const manifest = useRegistryManifest(registry.id, repository, selectedTag)

    const catalogFeatures = catalog.data?.pages[0]
    const repositories = [
        ...new Set(
            (catalog.data?.pages ?? []).flatMap((page) => page.repositories)
        ),
    ]
    const tagRows = (tags.data?.pages ?? []).flatMap((page) => page.tags)
    const visibleTags = filterTags(tagRows, tagFilter)
    const image =
        selectedTag === null
            ? null
            : (manifest.data?.image ??
              imageForTag(registry.host, repository, selectedTag))

    function chooseRepository(next: string) {
        const value = next.trim()
        if (value === '') return
        setRepository(value)
        setTypedRepository(value)
        setTagFilter('')
        setSelectedTag(null)
    }

    function applyImage(reference: string) {
        if (onUseImage === undefined) return
        onUseImage(imageForTag(registry.host, repository, reference))
        onOpenChange(false)
    }

    return (
        <Sheet
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    setSearch('')
                    setTypedRepository('')
                    setRepository('')
                    setTagFilter('')
                    setSelectedTag(null)
                }
                onOpenChange(next)
            }}
        >
            <SheetContent
                title={`${registry.name} images`}
                description={`Browse ${registry.host} without pulling an image. Read-only: nothing here pushes, retags or deletes.`}
                size="xl"
                footer={
                    <>
                        {onManageMutations === undefined ? null : (
                            <Button
                                variant="secondary"
                                onClick={() => {
                                    onOpenChange(false)
                                    onManageMutations(registry)
                                }}
                            >
                                {mutationsCopy.manageActionLabel}
                            </Button>
                        )}
                        <Button
                            onClick={() => {
                                onOpenChange(false)
                            }}
                        >
                            Close
                        </Button>
                        {image !== null && onUseImage !== undefined ? (
                            <Button
                                variant="primary"
                                onClick={() => {
                                    onUseImage(image)
                                    onOpenChange(false)
                                }}
                            >
                                Use this image
                            </Button>
                        ) : null}
                    </>
                }
            >
                <div className="space-y-5">
                    <Field
                        label="Repository"
                        hint="Type namespace/repository. This works even when the registry does not expose a catalog."
                    >
                        <div className="flex gap-2">
                            <TextInput
                                value={typedRepository}
                                onChange={(event) => {
                                    setTypedRepository(event.target.value)
                                }}
                                onKeyDown={(event) => {
                                    if (event.key === 'Enter') {
                                        event.preventDefault()
                                        chooseRepository(typedRepository)
                                    }
                                }}
                                placeholder="acme/api"
                                mono
                                autoComplete="off"
                            />
                            <Button
                                disabled={typedRepository.trim() === ''}
                                onClick={() => {
                                    chooseRepository(typedRepository)
                                }}
                            >
                                List tags
                            </Button>
                        </div>
                    </Field>

                    <div className="grid gap-5 md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]">
                        <section
                            aria-labelledby="registry-repositories-heading"
                            className="min-w-0 space-y-2"
                        >
                            <h3
                                id="registry-repositories-heading"
                                className="text-sm font-medium"
                            >
                                Repositories
                            </h3>
                            <SearchInput
                                aria-label="Search repositories"
                                placeholder="Search repositories"
                                value={search}
                                onValueChange={setSearch}
                                debounceMs={300}
                            />
                            <div className="max-h-72 space-y-1 overflow-y-auto">
                                {catalog.isPending ? (
                                    <p className="text-muted-foreground px-1 py-2">
                                        Reading the catalog…
                                    </p>
                                ) : catalog.isError && !catalog.data ? (
                                    <InlineAlert
                                        tone="danger"
                                        title="The registry catalog could not be read"
                                        action={
                                            <Button
                                                size="sm"
                                                onClick={() => {
                                                    void catalog.refetch()
                                                }}
                                            >
                                                Try again
                                            </Button>
                                        }
                                    >
                                        {errorMessage(catalog.error)}
                                    </InlineAlert>
                                ) : catalogFeatures?.supported === false ? (
                                    <InlineAlert
                                        tone="info"
                                        title="This registry has no catalog"
                                    >
                                        {catalogFeatures.reason ??
                                            'The registry did not explain why. Type a repository name above.'}
                                    </InlineAlert>
                                ) : repositories.length === 0 ? (
                                    <EmptyState
                                        title={
                                            search.trim() === ''
                                                ? 'The registry listed no repository'
                                                : 'No repository matches'
                                        }
                                        hint={
                                            search.trim() === ''
                                                ? 'Type a repository name above to list its tags.'
                                                : 'Clear the search, or load more if the catalog is longer.'
                                        }
                                    />
                                ) : (
                                    repositories.map((name) => {
                                        const active = repository === name
                                        return (
                                            <button
                                                key={name}
                                                type="button"
                                                aria-pressed={active}
                                                onClick={() => {
                                                    chooseRepository(name)
                                                }}
                                                className={cn(
                                                    'hover:bg-muted w-full rounded-md px-2 py-1.5 text-left font-mono text-xs break-all',
                                                    active && 'bg-muted'
                                                )}
                                            >
                                                {name}
                                            </button>
                                        )
                                    })
                                )}
                            </div>
                            {catalogFeatures?.supported === true ? (
                                <div className="text-muted-foreground space-y-1 text-xs">
                                    <p>
                                        Searched{' '}
                                        {(catalog.data?.pages ?? []).reduce(
                                            (count, page) =>
                                                count + page.scanned,
                                            0
                                        )}{' '}
                                        repositories.
                                    </p>
                                    {catalogFeatures.truncated ? (
                                        <p>
                                            More may exist beyond this scan.
                                            Refine the search or load more.
                                        </p>
                                    ) : null}
                                </div>
                            ) : null}
                            {catalog.hasNextPage ? (
                                <Button
                                    size="sm"
                                    variant="quiet"
                                    loading={catalog.isFetchingNextPage}
                                    onClick={() => {
                                        void catalog.fetchNextPage()
                                    }}
                                >
                                    Load more repositories
                                </Button>
                            ) : null}
                        </section>

                        <section
                            aria-labelledby="registry-tags-heading"
                            className="min-w-0 space-y-2"
                        >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h3
                                    id="registry-tags-heading"
                                    className="text-sm font-medium"
                                >
                                    {repository === ''
                                        ? 'Tags'
                                        : `Tags of ${repository}`}
                                </h3>
                                {repository === '' ? null : (
                                    <SearchInput
                                        aria-label="Filter tags on this page"
                                        placeholder="Filter tags"
                                        value={tagFilter}
                                        onValueChange={setTagFilter}
                                        debounceMs={150}
                                        className="max-w-48"
                                    />
                                )}
                            </div>

                            {repository === '' ? (
                                <EmptyState
                                    title="Choose a repository"
                                    hint="Pick one on the left, or type a name above when the registry has no catalog."
                                />
                            ) : tags.isError && !tags.data ? (
                                <InlineAlert
                                    tone="danger"
                                    title={`The tags of ${repository} could not be read`}
                                    action={
                                        <Button
                                            size="sm"
                                            onClick={() => {
                                                void tags.refetch()
                                            }}
                                        >
                                            Try again
                                        </Button>
                                    }
                                >
                                    {errorMessage(tags.error)}
                                </InlineAlert>
                            ) : (
                                <DataTable
                                    caption={`Tags of ${repository}`}
                                    rows={visibleTags}
                                    getRowId={(tag) => tag.name}
                                    loading={tags.isPending && !tags.data}
                                    empty={
                                        <EmptyState
                                            title={
                                                tagFilter.trim() === ''
                                                    ? 'No tag in this repository'
                                                    : 'No tag matches'
                                            }
                                            hint={
                                                tagFilter.trim() === ''
                                                    ? 'The registry listed no tag. It is not the same as the repository being missing.'
                                                    : 'Clear the filter to see every tag on this page.'
                                            }
                                        />
                                    }
                                    onRowClick={(tag) => {
                                        setSelectedTag(tag.name)
                                    }}
                                    rowActions={
                                        onUseImage === undefined
                                            ? undefined
                                            : (tag) => [
                                                  {
                                                      label: 'Use this image',
                                                      onSelect: () => {
                                                          applyImage(tag.name)
                                                      },
                                                  },
                                              ]
                                    }
                                    rowActionsLabel={(tag) =>
                                        `Actions for ${tag.name}`
                                    }
                                    maxHeight="20rem"
                                    columns={[
                                        {
                                            id: 'tag',
                                            header: 'Tag',
                                            primary: true,
                                            cell: (tag) => (
                                                <button
                                                    type="button"
                                                    className="text-left font-mono text-xs hover:underline"
                                                    onClick={() => {
                                                        setSelectedTag(tag.name)
                                                    }}
                                                >
                                                    {tag.name}
                                                </button>
                                            ),
                                        },
                                        {
                                            id: 'digest',
                                            header: 'Digest',
                                            hideBelow: 'sm',
                                            cell: (tag) =>
                                                tag.resolved ? (
                                                    <span
                                                        className="font-mono text-xs"
                                                        title={
                                                            tag.digest ??
                                                            undefined
                                                        }
                                                    >
                                                        {shortDigest(
                                                            tag.digest
                                                        )}
                                                    </span>
                                                ) : (
                                                    <span
                                                        className="text-muted-foreground text-xs"
                                                        title={
                                                            tagManifestNote(
                                                                tag
                                                            ) ?? undefined
                                                        }
                                                    >
                                                        Not reported
                                                    </span>
                                                ),
                                        },
                                        {
                                            id: 'size',
                                            header: 'Manifest size',
                                            align: 'end',
                                            hideBelow: 'md',
                                            cell: (tag) => (
                                                <Bytes value={tag.sizeBytes} />
                                            ),
                                        },
                                        {
                                            id: 'updated',
                                            header: 'Updated',
                                            hideBelow: 'lg',
                                            cell: (tag) =>
                                                tag.updatedAt === null ? (
                                                    <span className="text-muted-foreground">
                                                        Not reported
                                                    </span>
                                                ) : (
                                                    <Time
                                                        value={tag.updatedAt}
                                                    />
                                                ),
                                        },
                                    ]}
                                    footer={
                                        tags.hasNextPage ? (
                                            <div className="px-4 py-3">
                                                <Button
                                                    size="sm"
                                                    variant="quiet"
                                                    loading={
                                                        tags.isFetchingNextPage
                                                    }
                                                    onClick={() => {
                                                        void tags.fetchNextPage()
                                                    }}
                                                >
                                                    Load more tags
                                                </Button>
                                            </div>
                                        ) : undefined
                                    }
                                />
                            )}

                            {selectedTag === null ? null : (
                                <div className="border-border bg-card rounded-lg border p-4">
                                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                                        <h4 className="font-mono text-sm font-medium break-all">
                                            {repository}:{selectedTag}
                                        </h4>
                                        {onUseImage === undefined ? null : (
                                            <Button
                                                size="sm"
                                                variant="secondary"
                                                onClick={() => {
                                                    applyImage(selectedTag)
                                                }}
                                            >
                                                Use this image
                                            </Button>
                                        )}
                                    </div>
                                    {manifest.isPending ? (
                                        <p className="text-muted-foreground">
                                            Resolving the manifest…
                                        </p>
                                    ) : manifest.isError ? (
                                        <InlineAlert
                                            tone="warn"
                                            title="The manifest could not be read"
                                        >
                                            {errorMessage(manifest.error)}
                                        </InlineAlert>
                                    ) : (
                                        <KeyValueList
                                            items={[
                                                {
                                                    label: 'Digest',
                                                    value: (
                                                        <span className="font-mono text-xs break-all">
                                                            {
                                                                manifest.data
                                                                    .digest
                                                            }
                                                        </span>
                                                    ),
                                                },
                                                {
                                                    label: 'Media type',
                                                    value:
                                                        manifest.data
                                                            .mediaType ??
                                                        'Not reported',
                                                    mono: true,
                                                },
                                                {
                                                    label: 'Manifest size',
                                                    value: (
                                                        <Bytes
                                                            value={
                                                                manifest.data
                                                                    .sizeBytes
                                                            }
                                                        />
                                                    ),
                                                },
                                                {
                                                    label: 'Updated',
                                                    value:
                                                        manifest.data
                                                            .updatedAt ===
                                                        null ? (
                                                            'Not reported'
                                                        ) : (
                                                            <Time
                                                                value={
                                                                    manifest
                                                                        .data
                                                                        .updatedAt
                                                                }
                                                            />
                                                        ),
                                                },
                                                {
                                                    label: 'Image',
                                                    value: (
                                                        <span className="font-mono text-xs break-all">
                                                            {
                                                                manifest.data
                                                                    .image
                                                            }
                                                        </span>
                                                    ),
                                                },
                                            ]}
                                        />
                                    )}
                                </div>
                            )}
                        </section>
                    </div>
                </div>
            </SheetContent>
        </Sheet>
    )
}
