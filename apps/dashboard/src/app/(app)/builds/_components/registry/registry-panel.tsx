'use client'

import { useCallback, useMemo, useState } from 'react'

import type {
    BuildRegistryCredential,
    BuildRegistryImage,
    BuildVulnerabilitySummary,
} from '@deployer/bff-contracts'
import {
    Button,
    Bytes,
    ConfirmDialog,
    DataTable,
    EmptyState,
    InlineAlert,
    Panel,
    ReadError,
    Select,
    SkeletonRows,
    StatusMark,
    Time,
    type ActionMenuItem,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import {
    useDeleteRegistryTag,
    useRegistryCredentials,
    useRegistryImages,
    useRemoveRegistryCredential,
} from '@/domains/builds/hooks'
import {
    credentialState,
    isAccessDenied,
    registryImageReference,
    scanSummary,
    shortDigest,
} from '@/domains/builds/model'
import { AppLink } from '@/lib/nav/app-link'
import { ReleasesReleaseId } from '@/routes'

import { RegistryCredentialSheet } from './registry-credential-sheet'
import { RegistryGcDialog } from './registry-gc-dialog'
import { RegistryImageSheet } from './registry-image-sheet'

interface DeleteTagTarget {
    repository: string
    tag: string
}

/**
 * The project's registry: its push/pull credentials and the images the registry
 * holds for it.
 *
 * The image list is the registry's own listing when the registry answers, and the
 * build ledger's knowledge with the server's `registryError` when it does not.
 * Scan verdicts are read per digest on demand; a row that has not been inspected
 * says so instead of inventing a summary.
 */
export function RegistryPanel({
    projectId,
    repository,
    onRepositoryChange,
}: {
    projectId: string
    repository: string
    onRepositoryChange: (repository: string) => void
}) {
    const credentials = useRegistryCredentials(projectId)
    const images = useRegistryImages({
        projectId,
        ...(repository === '' ? {} : { repository }),
    })
    const remove = useRemoveRegistryCredential()
    const deleteTag = useDeleteRegistryTag()

    // `undefined` is closed, `null` adds a credential, a credential edits it.
    const [credentialSheet, setCredentialSheet] = useState<
        BuildRegistryCredential | null | undefined
    >(undefined)
    const [doomed, setDoomed] = useState<BuildRegistryCredential | null>(null)
    const [selectedImage, setSelectedImage] =
        useState<BuildRegistryImage | null>(null)
    const [deleteTarget, setDeleteTarget] = useState<DeleteTagTarget | null>(
        null
    )
    const [gcOpen, setGcOpen] = useState(false)
    const [scans, setScans] = useState<
        Record<string, BuildVulnerabilitySummary>
    >({})

    const rememberScan = useCallback(
        (digest: string, summary: BuildVulnerabilitySummary) => {
            setScans((current) => {
                const existing = current[digest]
                if (
                    existing?.status === summary.status &&
                    existing.scannedAt === summary.scannedAt
                ) {
                    return current
                }
                return { ...current, [digest]: summary }
            })
        },
        []
    )

    const pages = images.data?.pages ?? []
    const imageRows = pages.flatMap((page) => page.images)
    const registryError =
        pages.find((page) => page.registryError !== null)?.registryError ?? null
    const repositoryOptions = useMemo(() => {
        const available = images.data?.pages[0]?.repositories ?? []
        const options = [
            { value: 'all', label: 'All repositories' },
            ...available.map((name) => ({ value: name, label: name })),
        ]
        if (repository !== '' && !available.includes(repository)) {
            options.push({ value: repository, label: repository })
        }
        return options
    }, [images.data, repository])

    if (projectId === '') {
        return (
            <EmptyState
                title="Choose a project"
                hint="Registry credentials and images belong to a project. Pick one in the filter above to read its registry."
            />
        )
    }

    const denied =
        (credentials.isError &&
            credentials.data === undefined &&
            isAccessDenied(credentials.error)) ||
        (images.isError &&
            images.data === undefined &&
            isAccessDenied(images.error))

    if (denied) {
        return (
            <InlineAlert tone="warn" title="Not available to your role">
                Your role cannot read this project’s registry. This is a
                refusal, not an empty registry. Ask an administrator for access
                to the project.
            </InlineAlert>
        )
    }

    const credentialRows = credentials.data?.credentials ?? []

    const columns: DataTableColumn<BuildRegistryImage>[] = [
        {
            id: 'reference',
            header: 'Image',
            primary: true,
            cell: (image) => {
                const reference = registryImageReference(image)
                return (
                    <span className="flex min-w-0 flex-col gap-0.5">
                        <span
                            className="truncate font-mono text-sm"
                            title={image.reference}
                        >
                            {image.reference}
                        </span>
                        <span className="text-muted-foreground text-xs">
                            {image.repository}
                            {reference.tag === null ? '' : `:${reference.tag}`}
                            {image.resolved ? '' : ' · manifest not reported'}
                        </span>
                    </span>
                )
            },
        },
        {
            id: 'tag',
            header: 'Tag',
            hideBelow: 'sm',
            cell: (image) => {
                const reference = registryImageReference(image)
                return reference.tag === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <span className="font-mono text-sm">{reference.tag}</span>
                )
            },
        },
        {
            id: 'digest',
            header: 'Digest',
            hideBelow: 'md',
            cell: (image) => {
                const reference = registryImageReference(image)
                return reference.digest === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <span
                        className="font-mono text-sm"
                        title={reference.digest}
                    >
                        {shortDigest(reference.digest)}
                    </span>
                )
            },
        },
        {
            id: 'size',
            header: 'Size',
            align: 'end',
            hideBelow: 'lg',
            cell: (image) => <Bytes value={image.sizeBytes} />,
        },
        {
            id: 'updated',
            header: 'Updated',
            hideBelow: 'md',
            cell: (image) =>
                image.updatedAt === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <Time value={image.updatedAt} />
                ),
        },
        {
            id: 'scan',
            header: 'Scan',
            hideBelow: 'lg',
            cell: (image) => {
                const reference = registryImageReference(image)
                const summary =
                    reference.digest === null
                        ? undefined
                        : scans[reference.digest]
                if (summary === undefined) {
                    return (
                        <span className="text-muted-foreground text-sm">
                            Open to check
                        </span>
                    )
                }
                const scan = scanSummary(summary)
                return (
                    <span className="flex min-w-0 flex-col gap-0.5">
                        <StatusMark
                            tone={scan.available ? 'live' : 'idle'}
                            word={scan.available ? 'Scanned' : 'Not scanned'}
                        />
                        <span className="text-muted-foreground max-w-48 truncate text-xs">
                            {scan.words}
                        </span>
                    </span>
                )
            },
        },
        {
            id: 'deployment',
            header: 'Deployment',
            hideBelow: 'lg',
            cell: (image) =>
                image.deploymentId === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <AppLink
                        href={ReleasesReleaseId({
                            releaseId: image.deploymentId,
                        })}
                        className="hover:underline"
                    >
                        Open
                    </AppLink>
                ),
        },
    ]

    const rowActions = (image: BuildRegistryImage): ActionMenuItem[] => {
        const reference = registryImageReference(image)
        return [
            {
                label: 'Inspect',
                onSelect: () => {
                    setSelectedImage(image)
                },
            },
            {
                label: 'Delete tag',
                tone: 'danger',
                separatorBefore: true,
                disabled: reference.tag === null,
                onSelect: () => {
                    if (reference.tag === null) return
                    setDeleteTarget({
                        repository: image.repository,
                        tag: reference.tag,
                    })
                },
            },
        ]
    }

    return (
        <div className="space-y-4">
            {credentials.isError && credentials.data !== undefined ? (
                <InlineAlert
                    tone="warn"
                    title="Showing the last successful credential read"
                >
                    The refresh failed, so these credentials may be out of date.
                </InlineAlert>
            ) : null}
            {images.isError && images.data !== undefined ? (
                <InlineAlert
                    tone="warn"
                    title="Showing the last successful image read"
                >
                    The refresh failed, so these rows may be out of date.
                </InlineAlert>
            ) : null}
            <Panel
                title="Registry credentials"
                description="Push and pull credentials for this project. The password is write-only; only whether one is saved is returned."
                actions={
                    <Button
                        size="sm"
                        variant="primary"
                        onClick={() => {
                            setCredentialSheet(null)
                        }}
                    >
                        Add credential
                    </Button>
                }
            >
                {credentials.isError && credentials.data === undefined ? (
                    <ReadError
                        what="the registry credentials"
                        onRetry={() => void credentials.refetch()}
                    />
                ) : credentials.isPending ? (
                    <SkeletonRows rows={3} />
                ) : credentialRows.length === 0 ? (
                    <EmptyState
                        title="No credential for this project"
                        hint="Add one to push builds and pull private images from this host. Without it, pushes refuse and private pulls fall back to anonymous access."
                        action={
                            <Button
                                variant="primary"
                                onClick={() => {
                                    setCredentialSheet(null)
                                }}
                            >
                                Add credential
                            </Button>
                        }
                    />
                ) : (
                    <ul className="divide-border divide-y">
                        {credentialRows.map((credential) => {
                            const state = credentialState(credential)
                            return (
                                <li
                                    key={credential.id}
                                    className="flex flex-wrap items-start justify-between gap-3 px-4 py-3"
                                >
                                    <div className="min-w-0">
                                        <p className="font-medium">
                                            {credential.name}
                                        </p>
                                        <p className="text-muted-foreground font-mono text-xs break-all">
                                            {credential.host} ·{' '}
                                            {credential.username}
                                        </p>
                                        <p className="text-muted-foreground text-xs">
                                            {credential.hasPassword
                                                ? 'Password saved'
                                                : 'No password saved'}
                                            {credential.lastUsedAt === null
                                                ? ' · never used'
                                                : ''}
                                        </p>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="flex flex-col items-end gap-0.5">
                                            <StatusMark
                                                tone={state.tone}
                                                word={state.word}
                                            />
                                            {state.note === null ? null : (
                                                <span className="text-muted-foreground max-w-56 text-right text-xs">
                                                    {state.note}
                                                </span>
                                            )}
                                            {credential.lastUsedAt ===
                                            null ? null : (
                                                <span className="text-muted-foreground text-xs">
                                                    last used{' '}
                                                    <Time
                                                        value={
                                                            credential.lastUsedAt
                                                        }
                                                    />
                                                </span>
                                            )}
                                        </span>
                                        <Button
                                            size="sm"
                                            variant="quiet"
                                            onClick={() => {
                                                setCredentialSheet(credential)
                                            }}
                                        >
                                            Edit
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="quiet"
                                            onClick={() => {
                                                setDoomed(credential)
                                            }}
                                        >
                                            Remove
                                        </Button>
                                    </div>
                                </li>
                            )
                        })}
                    </ul>
                )}
            </Panel>

            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-muted-foreground text-sm">
                    Images the registry holds for this project.
                </p>
                <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                        setGcOpen(true)
                    }}
                >
                    Collect tags…
                </Button>
            </div>

            {registryError === null ? null : (
                <InlineAlert
                    tone="warn"
                    title="The registry could not be listed"
                >
                    {registryError} The rows below, if any, are what the build
                    ledger knows; this is not the registry’s own listing, and an
                    empty list is not proof that the project has no images. Add
                    or repair a credential for this host, then Refresh, or use
                    the registry’s own web UI or CLI.
                </InlineAlert>
            )}

            <DataTable
                caption="Registry images"
                rows={imageRows}
                getRowId={(image) => `${image.repository}:${image.reference}`}
                columns={columns}
                pending={images.isFetching}
                error={
                    images.isError && images.data === undefined ? (
                        <ReadError
                            what="the registry images"
                            onRetry={() => void images.refetch()}
                        />
                    ) : undefined
                }
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <Select
                            aria-label="Repository"
                            className="w-64"
                            value={repository === '' ? 'all' : repository}
                            onValueChange={(next) => {
                                onRepositoryChange(next === 'all' ? '' : next)
                            }}
                            options={repositoryOptions}
                        />
                        <Button
                            size="sm"
                            variant="secondary"
                            loading={images.isFetching}
                            onClick={() => void images.refetch()}
                        >
                            Refresh
                        </Button>
                    </div>
                }
                empty={
                    registryError !== null ? (
                        <EmptyState
                            title="The registry did not return images"
                            hint="This is not an empty registry: the listing failed. The server’s sentence is above; the build ledger may still know tags that are not shown here."
                        />
                    ) : (
                        <EmptyState
                            title={
                                repository === ''
                                    ? 'No images yet'
                                    : 'No images in this repository'
                            }
                            hint={
                                repository === ''
                                    ? 'An image appears once a build pushes it to this project’s registry and the registry lists it.'
                                    : 'Clear the repository filter to see every repository.'
                            }
                        />
                    )
                }
                footer={
                    images.hasNextPage ? (
                        <div className="flex justify-end px-4 py-3">
                            <Button
                                size="sm"
                                variant="secondary"
                                loading={images.isFetchingNextPage}
                                onClick={() => void images.fetchNextPage()}
                            >
                                Load more
                            </Button>
                        </div>
                    ) : undefined
                }
                rowActions={rowActions}
                rowActionsLabel={(image) => `Actions for ${image.reference}`}
                onRowClick={(image) => {
                    setSelectedImage(image)
                }}
            />

            {credentialSheet === undefined ? null : (
                <RegistryCredentialSheet
                    key={credentialSheet?.id ?? 'new'}
                    projectId={projectId}
                    credential={credentialSheet}
                    onClose={() => {
                        setCredentialSheet(undefined)
                    }}
                />
            )}

            {selectedImage === null ? null : (
                <RegistryImageSheet
                    key={`${selectedImage.repository}:${selectedImage.reference}`}
                    projectId={projectId}
                    image={selectedImage}
                    onClose={() => {
                        setSelectedImage(null)
                    }}
                    onScanRead={rememberScan}
                />
            )}

            {gcOpen ? (
                <RegistryGcDialog
                    projectId={projectId}
                    open
                    onOpenChange={(open) => {
                        if (!open) setGcOpen(false)
                    }}
                />
            ) : null}

            <ConfirmDialog
                open={doomed !== null}
                onOpenChange={(open) => {
                    if (!open) setDoomed(null)
                }}
                title={`Remove ${doomed?.name ?? 'credential'}?`}
                consequence="The saved password is deleted. Builds and pulls that used it fall back to the platform credential or anonymous access."
                confirmLabel="Remove credential"
                confirmPhrase={doomed?.name}
                pending={remove.pending}
                onConfirm={() =>
                    doomed === null
                        ? undefined
                        : remove
                              .mutateAsync({
                                  id: doomed.id,
                                  projectId,
                              })
                              .then(() => {
                                  setDoomed(null)
                              })
                }
            />

            <ConfirmDialog
                open={deleteTarget !== null}
                onOpenChange={(open) => {
                    if (!open) setDeleteTarget(null)
                }}
                title={
                    deleteTarget === null
                        ? 'Delete tag?'
                        : `Delete ${deleteTarget.repository}:${deleteTarget.tag}?`
                }
                consequence={
                    deleteTarget === null
                        ? ''
                        : `The registry deletes the tag ${deleteTarget.tag} from ${deleteTarget.repository}. The underlying digest stays pullable only while another tag or a digest reference points at it.`
                }
                confirmLabel="Delete tag"
                confirmPhrase={
                    deleteTarget === null
                        ? undefined
                        : `${deleteTarget.repository}:${deleteTarget.tag}`
                }
                pending={deleteTag.pending}
                onConfirm={() =>
                    deleteTarget === null
                        ? undefined
                        : deleteTag
                              .mutateAsync({
                                  projectId,
                                  repository: deleteTarget.repository,
                                  tag: deleteTarget.tag,
                              })
                              .then(() => {
                                  setDeleteTarget(null)
                              })
                }
            />
        </div>
    )
}
