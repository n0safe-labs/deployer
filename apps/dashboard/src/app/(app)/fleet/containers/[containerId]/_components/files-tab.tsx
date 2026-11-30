'use client'

import { ChevronRight, File as FileIcon, Folder } from 'lucide-react'
import { Fragment, useMemo, useState } from 'react'

import {
    useContainerFs,
    useDeleteEntry,
    useMakeFolder,
    useUploadFiles,
} from '@/domains/containers/hooks'
import type { ContainerSubject } from '@/domains/containers/mock-data'
import {
    listDir,
    pathCrumbs,
    sortEntries,
    type FsNode,
} from '@/domains/containers/mock-fs'
import { PreviewNote } from '@/mocks/preview-note'

import {
    Bytes,
    Button,
    CodeBlock,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Field,
    FileDrop,
    FormSheet,
    InlineAlert,
    Panel,
    rules,
    TextInput,
    Time,
    useFormState,
    type SortState,
} from '@deployer/ui/dashboard'

function sortNodes(nodes: FsNode[], sort: SortState | null): FsNode[] {
    if (sort === null) return sortEntries(nodes)
    const factor = sort.direction === 'asc' ? 1 : -1
    return [...nodes].sort((a, b) => {
        if (sort.id === 'size') return (a.size - b.size) * factor
        if (sort.id === 'modified') return a.modified.localeCompare(b.modified) * factor
        return a.name.localeCompare(b.name) * factor
    })
}

function NewFolderSheet({
    open,
    onOpenChange,
    subject,
    dir,
    taken,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    subject: ContainerSubject
    dir: string
    taken: ReadonlySet<string>
}) {
    const form = useFormState({
        initial: { name: '' },
        rules: {
            name: [
                rules.required('Enter a folder name'),
                rules.matches(/^[^/]+$/, 'A folder name cannot contain a slash'),
            ],
        },
        validate: (values) =>
            taken.has(values.name.trim()) ? { name: 'Something with this name is already here' } : {},
    })
    const create = useMakeFolder(subject)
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
                create.mutate(
                    { dir, name: values.name.trim() },
                    {
                        onSuccess: () => {
                            form.reset()
                            onOpenChange(false)
                        },
                    }
                )
            })}
        >
            <Field label="Folder name" error={form.error('name')} required>
                <TextInput {...form.bind('name')} mono autoComplete="off" />
            </Field>
        </FormSheet>
    )
}

export function FilesTab({
    subject,
    dir,
    openPath,
    onDirChange,
    onOpenChange,
}: {
    subject: ContainerSubject
    /** The directory shown (from the URL). */
    dir: string
    /** The file being read, or empty. */
    openPath: string
    onDirChange: (dir: string) => void
    onOpenChange: (path: string) => void
}) {
    const fs = useContainerFs(subject)
    const [sort, setSort] = useState<SortState | null>(null)
    const [folderOpen, setFolderOpen] = useState(false)
    const [doomed, setDoomed] = useState<FsNode | null>(null)
    const upload = useUploadFiles(subject)
    const remove = useDeleteEntry(subject)

    const current = fs[dir]
    const dirExists = current?.kind === 'dir'
    const entries = useMemo(() => sortNodes(listDir(fs, dir), sort), [fs, dir, sort])
    const taken = useMemo(() => new Set(entries.map((entry) => entry.name)), [entries])
    const file = openPath === '' ? undefined : fs[openPath]

    const crumbs = pathCrumbs(dir)

    function activate(node: FsNode) {
        if (node.kind === 'dir') onDirChange(node.path)
        else onOpenChange(node.path)
    }

    return (
        <div className="space-y-4">
            <PreviewNote what="The files" />
            <Panel
                title="Files"
                meta={dirExists ? `${String(entries.length)} ${entries.length === 1 ? 'item' : 'items'}` : undefined}
                actions={
                    <Button size="sm" variant="secondary" onClick={() => setFolderOpen(true)} disabled={!dirExists}>
                        New folder
                    </Button>
                }
            >
                <nav aria-label="Folder path" className="border-border border-b px-4 py-2">
                    <ol className="flex flex-wrap items-center gap-1 text-sm">
                        {crumbs.map((crumb, index) => {
                            const last = index === crumbs.length - 1
                            return (
                                <Fragment key={crumb.path}>
                                    {index > 0 ? (
                                        <li aria-hidden className="text-muted-foreground">
                                            <ChevronRight className="size-3.5" />
                                        </li>
                                    ) : null}
                                    <li>
                                        {last ? (
                                            <span aria-current="page" className="font-mono text-xs font-medium">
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
                    caption={`Files in ${dir}`}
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
                                    onClick={() => activate(node)}
                                >
                                    {node.kind === 'dir' ? (
                                        <Folder aria-hidden className="text-muted-foreground size-4 shrink-0" />
                                    ) : (
                                        <FileIcon aria-hidden className="text-muted-foreground size-4 shrink-0" />
                                    )}
                                    <span className="font-mono text-xs break-all">{node.name}</span>
                                    <span className="sr-only">{node.kind === 'dir' ? ', folder' : ', file'}</span>
                                </button>
                            ),
                        },
                        {
                            id: 'size',
                            header: 'Size',
                            align: 'end',
                            sortable: true,
                            cell: (node) => (node.kind === 'dir' ? '—' : <Bytes value={node.size} />),
                        },
                        {
                            id: 'modified',
                            header: 'Modified',
                            align: 'end',
                            sortable: true,
                            hideBelow: 'sm',
                            cell: (node) => <Time value={node.modified} />,
                        },
                        {
                            id: 'mode',
                            header: 'Mode',
                            hideBelow: 'md',
                            cell: (node) => <span className="font-mono text-xs">{node.mode}</span>,
                        },
                    ]}
                    sort={sort}
                    onSortChange={setSort}
                    error={
                        dirExists ? undefined : (
                            <EmptyState
                                title="This folder no longer exists"
                                hint="It was deleted, or the path in the address is wrong."
                                action={
                                    <Button variant="secondary" onClick={() => onDirChange('/')}>
                                        Go to the root folder
                                    </Button>
                                }
                            />
                        )
                    }
                    empty={
                        <EmptyState
                            title="This folder is empty"
                            hint="Upload files below, or create a folder to organise them."
                        />
                    }
                    rowActions={(node) => [
                        node.kind === 'dir'
                            ? { label: 'Open folder', onSelect: () => activate(node) }
                            : { label: 'View file', onSelect: () => activate(node) },
                        {
                            label: 'Delete',
                            onSelect: () => setDoomed(node),
                            tone: 'danger',
                            separatorBefore: true,
                        },
                    ]}
                    rowActionsLabel={(node) => `Actions for ${node.name}`}
                />
            </Panel>

            {file ? (
                <Panel
                    title={file.name}
                    meta={`${file.path}`}
                    actions={
                        <Button size="sm" variant="secondary" onClick={() => onOpenChange('')}>
                            Close file
                        </Button>
                    }
                    padded
                >
                    {file.kind === 'dir' ? null : file.content === undefined ? (
                        <InlineAlert tone="info" title="Not shown">
                            <p>This is a binary file, so there is no text to display.</p>
                        </InlineAlert>
                    ) : (
                        <CodeBlock code={file.content} label={`Contents of ${file.name}`} maxHeight="22rem" />
                    )}
                </Panel>
            ) : openPath !== '' ? (
                <InlineAlert tone="warn" title="File not found">
                    <p>
                        {openPath} is not in the container any more. Pick another file from the list.
                    </p>
                </InlineAlert>
            ) : null}

            <Panel title="Upload" description={`Adds files to ${dir}.`} padded>
                <FileDrop
                    multiple
                    label="Choose files or drop them here"
                    hint="Text files can be read back here and in the terminal. Nothing leaves the browser."
                    disabled={!dirExists || upload.pending}
                    onFiles={(files) => upload.mutate({ dir, files })}
                />
            </Panel>

            <NewFolderSheet
                open={folderOpen}
                onOpenChange={setFolderOpen}
                subject={subject}
                dir={dir}
                taken={taken}
            />

            <ConfirmDialog
                open={doomed !== null}
                onOpenChange={(open) => {
                    if (!open) setDoomed(null)
                }}
                title={`Delete ${doomed?.name ?? ''}?`}
                consequence={
                    doomed?.kind === 'dir'
                        ? 'The folder and everything in it are removed from the container. This cannot be undone.'
                        : 'The file is removed from the container. This cannot be undone.'
                }
                confirmLabel={doomed?.kind === 'dir' ? 'Delete folder' : 'Delete file'}
                destructive
                pending={remove.pending}
                onConfirm={() => {
                    if (!doomed) return undefined
                    if (openPath === doomed.path || openPath.startsWith(`${doomed.path}/`)) onOpenChange('')
                    return remove.mutateAsync(doomed.path)
                }}
            />
        </div>
    )
}
