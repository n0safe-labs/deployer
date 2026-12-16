'use client'

import { ChevronRight, File as FileIcon, Folder, RefreshCw } from 'lucide-react'
import { Fragment, useEffect, useMemo, useState } from 'react'

import type { ContainerFileEntry } from '@deployer/bff-contracts'
import {
    Button,
    CodeBlock,
    ConfirmDialog,
    DataTable,
    EmptyState,
    errorMessage,
    Field,
    FileDrop,
    FormSheet,
    InlineAlert,
    Panel,
    rules,
    Textarea,
    TextInput,
    Time,
    useFormState,
    type SortState,
} from '@deployer/ui/dashboard'

import {
    useContainerFile,
    useContainerFileWrite,
    useContainerFiles,
    useCreateContainerFolder,
    useDeleteContainerEntry,
    useUploadContainerFiles,
} from '@/domains/containers/hooks'
import {
    applyContainerFileEditDraft,
    containerFileEditFromContent,
    isContainerFileEditDirty,
    markContainerFileEditSaved,
    resetContainerFileEdit,
    type ContainerFileEditState,
} from '@/domains/containers/models'
import {
    containerPathCrumbs,
    joinContainerPath,
} from '@/domains/containers/paths'

function sortNodes(
    nodes: readonly ContainerFileEntry[],
    sort: SortState | null
): ContainerFileEntry[] {
    if (sort === null) return [...nodes]
    const factor = sort.direction === 'asc' ? 1 : -1
    return [...nodes].sort((a, b) => {
        if (sort.id === 'size')
            return (Number(a.size) - Number(b.size)) * factor
        if (sort.id === 'modified')
            return a.updatedAt.localeCompare(b.updatedAt) * factor
        return a.path.localeCompare(b.path) * factor
    })
}

function NewFolderSheet({
    open,
    onOpenChange,
    containerId,
    dir,
    taken,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    containerId: string
    dir: string
    taken: ReadonlySet<string>
}) {
    const form = useFormState({
        initial: { name: '' },
        rules: {
            name: [
                rules.required('Enter a folder name'),
                rules.matches(
                    /^[^/]+$/,
                    'A folder name cannot contain a slash'
                ),
            ],
        },
        validate: (values) =>
            taken.has(values.name.trim())
                ? { name: 'Something with this name is already here' }
                : {},
    })
    const create = useCreateContainerFolder(containerId)
    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) form.reset()
                onOpenChange(next)
            }}
            title="New folder"
            description={`Creates a folder in ${dir}.`}
            submitLabel="Create folder"
            pending={create.pending}
            onSubmit={form.submit((values) => {
                create.mutate(joinContainerPath(dir, values.name.trim()), {
                    onSuccess: () => {
                        form.reset()
                        onOpenChange(false)
                    },
                })
            })}
        >
            <Field label="Folder name" error={form.error('name')} required>
                <TextInput {...form.bind('name')} mono autoComplete="off" />
            </Field>
        </FormSheet>
    )
}

export function FilesTab({
    containerId,
    name,
    dir,
    openPath,
    onDirChange,
    onOpenChange,
}: {
    containerId: string
    name: string
    /** The directory shown (from the URL). */
    dir: string
    /** The file being read, or empty. */
    openPath: string
    onDirChange: (dir: string) => void
    onOpenChange: (path: string) => void
}) {
    const listing = useContainerFiles(containerId, dir)
    const fileQuery = useContainerFile(containerId, openPath)
    const [sort, setSort] = useState<SortState | null>(null)
    const [folderOpen, setFolderOpen] = useState(false)
    const [doomed, setDoomed] = useState<ContainerFileEntry | null>(null)
    const upload = useUploadContainerFiles(containerId)
    const write = useContainerFileWrite(containerId)
    const remove = useDeleteContainerEntry(containerId)
    const [editing, setEditing] = useState(false)
    const [editState, setEditState] = useState<ContainerFileEditState | null>(
        null
    )

    const entries = useMemo(
        () => sortNodes(listing.data?.entries ?? [], sort),
        [listing.data, sort]
    )
    const taken = useMemo(
        () =>
            new Set(entries.map((entry) => entry.path.split('/').pop() ?? '')),
        [entries]
    )
    const denied = (listing.data?.denied ?? []).includes('files')
    const unread =
        (listing.isError && !listing.data) ||
        listing.data?.notChecked.includes('files')
    const file = openPath === '' ? undefined : fileQuery.data
    const filePath = file?.path
    const fileContent = file?.content

    useEffect(() => {
        setEditing(false)
        setEditState(
            filePath === undefined || fileContent === undefined
                ? null
                : containerFileEditFromContent(fileContent)
        )
    }, [filePath, fileContent])

    const crumbs = containerPathCrumbs(dir)

    function activate(node: ContainerFileEntry) {
        if (node.type === 'dir') onDirChange(node.path)
        else onOpenChange(node.path)
    }

    return (
        <div className="space-y-4">
            <Panel
                title="Files"
                meta={`${String(entries.length)} ${entries.length === 1 ? 'item' : 'items'}`}
                actions={
                    <>
                        <Button
                            size="sm"
                            variant="secondary"
                            loading={listing.isFetching}
                            onClick={() => void listing.refetch()}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                                setFolderOpen(true)
                            }}
                            disabled={unread}
                        >
                            New folder
                        </Button>
                    </>
                }
            >
                <nav
                    aria-label="Folder path"
                    className="border-border border-b px-4 py-2"
                >
                    <ol className="flex flex-wrap items-center gap-1 text-sm">
                        {crumbs.map((crumb, index) => {
                            const last = index === crumbs.length - 1
                            return (
                                <Fragment key={crumb.path}>
                                    {index > 0 ? (
                                        <li
                                            aria-hidden
                                            className="text-muted-foreground"
                                        >
                                            <ChevronRight className="size-3.5" />
                                        </li>
                                    ) : null}
                                    <li>
                                        {last ? (
                                            <span
                                                aria-current="page"
                                                className="font-mono text-xs font-medium"
                                            >
                                                {crumb.label}
                                            </span>
                                        ) : (
                                            <button
                                                type="button"
                                                className="text-primary font-mono text-xs underline-offset-2 hover:underline"
                                                onClick={() => {
                                                    onDirChange(crumb.path)
                                                }}
                                            >
                                                {crumb.label}
                                            </button>
                                        )}
                                    </li>
                                </Fragment>
                            )
                        })}
                    </ol>
                </nav>
                <DataTable
                    caption={`Files in ${name}, ${dir}`}
                    rows={entries}
                    getRowId={(node) => node.path}
                    maxHeight="26rem"
                    columns={[
                        {
                            id: 'name',
                            header: 'Name',
                            primary: true,
                            sortable: true,
                            cell: (node) => (
                                <button
                                    type="button"
                                    className="flex items-center gap-2 text-left hover:underline"
                                    onClick={() => {
                                        activate(node)
                                    }}
                                >
                                    {node.type === 'dir' ? (
                                        <Folder
                                            aria-hidden
                                            className="text-muted-foreground size-4 shrink-0"
                                        />
                                    ) : (
                                        <FileIcon
                                            aria-hidden
                                            className="text-muted-foreground size-4 shrink-0"
                                        />
                                    )}
                                    <span className="font-mono text-xs break-all">
                                        {node.path.split('/').pop()}
                                    </span>
                                    <span className="sr-only">
                                        {node.type === 'dir'
                                            ? ', folder'
                                            : ', file'}
                                    </span>
                                </button>
                            ),
                        },
                        {
                            id: 'size',
                            header: 'Size',
                            align: 'end',
                            sortable: true,
                            cell: (node) =>
                                node.type === 'dir' ? '—' : node.size,
                        },
                        {
                            id: 'modified',
                            header: 'Modified',
                            align: 'end',
                            sortable: true,
                            hideBelow: 'sm',
                            cell: (node) => <Time value={node.updatedAt} />,
                        },
                        {
                            id: 'mode',
                            header: 'Mode',
                            hideBelow: 'md',
                            cell: (node) => (
                                <span className="font-mono text-xs">
                                    {node.permissions}
                                </span>
                            ),
                        },
                    ]}
                    sort={sort}
                    onSortChange={setSort}
                    loading={listing.isPending}
                    error={
                        denied ? (
                            <EmptyState
                                title="You may not read this folder"
                                hint="This caller was refused the container filesystem. Ask an administrator for access."
                            />
                        ) : unread ? (
                            <EmptyState
                                title="This folder could not be read"
                                hint="It was deleted, or the path in the address is wrong."
                                action={
                                    <div className="flex gap-2">
                                        <Button
                                            variant="secondary"
                                            onClick={() =>
                                                void listing.refetch()
                                            }
                                        >
                                            Try again
                                        </Button>
                                        <Button
                                            variant="secondary"
                                            onClick={() => {
                                                onDirChange('/')
                                            }}
                                        >
                                            Go to the root folder
                                        </Button>
                                    </div>
                                }
                            />
                        ) : undefined
                    }
                    empty={
                        denied || unread ? undefined : (
                            <EmptyState
                                title="This folder is empty"
                                hint="Upload files below, or create a folder to organise them."
                            />
                        )
                    }
                    rowActions={(node) => [
                        node.type === 'dir'
                            ? {
                                  label: 'Open folder',
                                  onSelect: () => {
                                      activate(node)
                                  },
                              }
                            : {
                                  label: 'View file',
                                  onSelect: () => {
                                      activate(node)
                                  },
                              },
                        {
                            label: 'Delete',
                            onSelect: () => {
                                setDoomed(node)
                            },
                            tone: 'danger',
                            separatorBefore: true,
                        },
                    ]}
                    rowActionsLabel={(node) => `Actions for ${node.path}`}
                />
            </Panel>

            {file ? (
                <Panel
                    title={file.path.split('/').pop() ?? file.path}
                    meta={file.path}
                    actions={
                        <>
                            {editing ? (
                                <>
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        disabled={write.pending}
                                        onClick={() => {
                                            setEditState((state) =>
                                                state === null
                                                    ? state
                                                    : resetContainerFileEdit(
                                                          state
                                                      )
                                            )
                                            setEditing(false)
                                        }}
                                    >
                                        Cancel
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="primary"
                                        loading={write.pending}
                                        disabled={
                                            editState === null ||
                                            !isContainerFileEditDirty(editState)
                                        }
                                        onClick={() => {
                                            if (editState === null) return
                                            void write
                                                .mutateAsync({
                                                    path: file.path,
                                                    content: editState.draft,
                                                })
                                                .then(() => {
                                                    setEditState((state) =>
                                                        state === null
                                                            ? state
                                                            : markContainerFileEditSaved(
                                                                  state
                                                              )
                                                    )
                                                    setEditing(false)
                                                })
                                                .catch(() => undefined)
                                        }}
                                    >
                                        Save file
                                    </Button>
                                </>
                            ) : (
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => {
                                        setEditState(
                                            containerFileEditFromContent(
                                                file.content
                                            )
                                        )
                                        setEditing(true)
                                    }}
                                >
                                    Edit file
                                </Button>
                            )}
                            <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                    onOpenChange('')
                                }}
                            >
                                Close file
                            </Button>
                        </>
                    }
                    padded
                >
                    {write.error !== null ? (
                        <InlineAlert tone="warn" title="File was not saved">
                            <p>{errorMessage(write.error)}</p>
                        </InlineAlert>
                    ) : null}
                    {editing && editState !== null ? (
                        <div className="space-y-2">
                            <Textarea
                                aria-label={`Edit ${file.path}`}
                                mono
                                rows={16}
                                value={editState.draft}
                                onChange={(event) => {
                                    setEditState((state) =>
                                        state === null
                                            ? state
                                            : applyContainerFileEditDraft(
                                                  state,
                                                  event.target.value
                                              )
                                    )
                                }}
                            />
                            <p className="text-muted-foreground text-xs">
                                {isContainerFileEditDirty(editState)
                                    ? 'Unsaved changes'
                                    : 'No changes yet'}
                            </p>
                        </div>
                    ) : (
                        <CodeBlock
                            code={file.content}
                            label={`Contents of ${file.path}`}
                            maxHeight="22rem"
                        />
                    )}
                </Panel>
            ) : openPath !== '' ? (
                fileQuery.isError ? (
                    <InlineAlert tone="warn" title="Could not read this file">
                        <p>
                            {openPath} could not be read. It may be binary, or
                            it may have been removed.
                        </p>
                    </InlineAlert>
                ) : (
                    <Panel
                        title={openPath.split('/').pop() ?? openPath}
                        meta={openPath}
                        padded
                    >
                        <p className="text-muted-foreground text-sm">
                            Reading the file…
                        </p>
                    </Panel>
                )
            ) : null}

            <Panel
                title="Upload"
                description={`Writes text or binary files (up to 5 MB each) into ${dir}.`}
                padded
            >
                {upload.error !== null ? (
                    <InlineAlert tone="warn" title="Upload failed">
                        <p>{errorMessage(upload.error)}</p>
                    </InlineAlert>
                ) : null}
                <FileDrop
                    multiple
                    label="Choose files or drop them here"
                    hint="Text files are written as utf8; binary files are encoded as base64. Files above 5 MB are refused with an error."
                    disabled={unread ?? upload.pending}
                    onFiles={(files) => {
                        upload.mutate({ dir, files })
                    }}
                />
            </Panel>

            <NewFolderSheet
                open={folderOpen}
                onOpenChange={setFolderOpen}
                containerId={containerId}
                dir={dir}
                taken={taken}
            />

            <ConfirmDialog
                open={doomed !== null}
                onOpenChange={(open) => {
                    if (!open) setDoomed(null)
                }}
                title={`Delete ${doomed?.path.split('/').pop() ?? ''}?`}
                consequence={
                    doomed?.type === 'dir'
                        ? 'The folder and everything in it are removed from the container. This cannot be undone.'
                        : 'The file is removed from the container. This cannot be undone.'
                }
                confirmLabel={
                    doomed?.type === 'dir' ? 'Delete folder' : 'Delete file'
                }
                destructive
                pending={remove.pending}
                onConfirm={() => {
                    if (!doomed) return undefined
                    if (
                        openPath === doomed.path ||
                        openPath.startsWith(`${doomed.path}/`)
                    )
                        onOpenChange('')
                    return remove.mutateAsync(doomed.path)
                }}
            />
        </div>
    )
}
