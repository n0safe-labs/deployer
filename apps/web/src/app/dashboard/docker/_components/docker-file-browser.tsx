'use client'

import {
    File as FileIcon,
    FolderOpen,
    Maximize2,
    Minimize2,
    X,
} from 'lucide-react'
import { Fragment, type ReactNode, useMemo, useState } from 'react'

import type { DockerFileEntry } from '@deployer/contracts-entities'
import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    ContextMenu,
    ContextMenuContent,
    ContextMenuTrigger,
} from '@n0safe-labs/ui/components/shadcn/context-menu'

import { DockerCopyButton } from './docker-copy-button'
import {
    getFilesInDirectory,
    getPathBreadcrumb,
    getParentPath,
} from './docker-filesystem-utils'

interface DockerFileBrowserProps {
    files: DockerFileEntry[]
    currentPath: string
    selectedFilePath: string | null
    modeRootPath?: string
    notice?: string | null
    emptyMessage?: string
    onCurrentPathChange: (path: string) => void
    onSelectedFilePathChange: (path: string | null) => void
    getFilePreviewContent: (file: DockerFileEntry) => string
    renderRowActions?: (entry: {
        path: string
        type: DockerFileEntry['type']
    }) => ReactNode
    renderRowContextMenu?: (entry: {
        path: string
        type: DockerFileEntry['type']
        name: string
    }) => ReactNode
    onDropUploadFiles?: (files: FileList) => void
}

export function DockerFileBrowser({
    files,
    currentPath,
    selectedFilePath,
    modeRootPath = '/',
    notice,
    emptyMessage = 'This directory is empty.',
    onCurrentPathChange,
    onSelectedFilePathChange,
    getFilePreviewContent,
    renderRowActions,
    renderRowContextMenu,
    onDropUploadFiles,
}: DockerFileBrowserProps) {
    const [isPreviewOpen, setIsPreviewOpen] = useState(true)
    const [isPreviewFullTab, setIsPreviewFullTab] = useState(false)
    const [dragActive, setDragActive] = useState(false)

    const filesInCurrentDirectory = useMemo(
        () => getFilesInDirectory(currentPath, files),
        [currentPath, files]
    )
    const filePathBreadcrumb = useMemo(
        () => getPathBreadcrumb(currentPath),
        [currentPath]
    )
    const selectedFile = useMemo(() => {
        if (!selectedFilePath) return null
        return (
            files.find(
                (entry) =>
                    entry.path === selectedFilePath && entry.type === 'file'
            ) ?? null
        )
    }, [files, selectedFilePath])

    return (
        <div className="min-h-0 flex-1 overflow-hidden rounded border">
            <div
                className={`grid h-full min-h-0 grid-cols-1 ${isPreviewOpen && !isPreviewFullTab ? 'lg:grid-cols-[1.15fr_1fr]' : ''}`}
                onDragOver={(event) => {
                    if (!onDropUploadFiles) return
                    event.preventDefault()
                    if (!dragActive) setDragActive(true)
                }}
                onDragLeave={(event) => {
                    if (!onDropUploadFiles) return
                    event.preventDefault()
                    if (
                        event.currentTarget.contains(
                            event.relatedTarget as Node
                        )
                    )
                        return
                    setDragActive(false)
                }}
                onDrop={(event) => {
                    if (!onDropUploadFiles) return
                    event.preventDefault()
                    setDragActive(false)
                    onDropUploadFiles(event.dataTransfer.files)
                }}
            >
                {!isPreviewFullTab ? (
                    <div className="relative min-h-0 divide-y overflow-auto">
                        {dragActive ? (
                            <div className="border-primary/50 bg-primary/10 pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded border-2 border-dashed">
                                <p className="text-primary text-sm font-medium">
                                    Drop files here to upload
                                </p>
                            </div>
                        ) : null}
                        <div className="bg-background/95 sticky top-0 z-10 border-b px-3 py-2">
                            <p className="text-muted-foreground text-xs">
                                Full path
                            </p>
                            <p className="flex items-center gap-1 font-mono text-xs break-all">
                                {currentPath}
                                <DockerCopyButton
                                    value={currentPath}
                                    label="path"
                                />
                            </p>
                            {notice ? (
                                <p className="text-muted-foreground mt-1 text-xs">
                                    {notice}
                                </p>
                            ) : null}
                        </div>

                        <div className="border-b px-3 py-2">
                            <div className="flex min-w-0 items-center gap-1 overflow-x-auto text-xs">
                                {filePathBreadcrumb.map((crumb, index) => {
                                    const isLast =
                                        index === filePathBreadcrumb.length - 1
                                    const targetPath =
                                        crumb === '/'
                                            ? '/'
                                            : `/${filePathBreadcrumb.slice(1, index + 1).join('/')}`
                                    return (
                                        <Fragment
                                            key={`${crumb}-${String(index)}`}
                                        >
                                            <button
                                                type="button"
                                                className={`font-mono ${isLast ? 'text-foreground' : 'text-muted-foreground hover:text-foreground underline-offset-4 hover:underline'}`}
                                                onClick={() => {
                                                    if (
                                                        !targetPath.startsWith(
                                                            modeRootPath
                                                        )
                                                    )
                                                        return
                                                    onCurrentPathChange(
                                                        targetPath
                                                    )
                                                    onSelectedFilePathChange(
                                                        null
                                                    )
                                                }}
                                                disabled={isLast}
                                            >
                                                {crumb}
                                            </button>
                                            {!isLast ? (
                                                <span className="text-muted-foreground">
                                                    /
                                                </span>
                                            ) : null}
                                        </Fragment>
                                    )
                                })}
                            </div>
                        </div>

                        {currentPath !== '/' ? (
                            <button
                                type="button"
                                className="hover:bg-muted/40 w-full px-3 py-2 text-left font-mono text-xs"
                                aria-label="Go to parent directory"
                                onClick={() => {
                                    const candidate = getParentPath(currentPath)
                                    const clampedPath = !candidate.startsWith(
                                        modeRootPath
                                    )
                                        ? modeRootPath
                                        : candidate
                                    onCurrentPathChange(clampedPath)
                                    onSelectedFilePathChange(null)
                                }}
                            >
                                ..
                            </button>
                        ) : null}

                        {filesInCurrentDirectory.map((entry) => {
                            const row = (
                                <div
                                    className={`hover:bg-muted/40 grid cursor-pointer grid-cols-[auto_1fr_auto_auto] items-center gap-2 px-3 py-2 ${selectedFilePath === entry.path ? 'bg-muted/30' : ''}`}
                                    onClick={() => {
                                        if (entry.type === 'dir') {
                                            onCurrentPathChange(entry.path)
                                            onSelectedFilePathChange(null)
                                            return
                                        }
                                        onSelectedFilePathChange(entry.path)
                                        setIsPreviewOpen(true)
                                    }}
                                    role="button"
                                    tabIndex={0}
                                    onKeyDown={(event) => {
                                        if (
                                            event.key !== 'Enter' &&
                                            event.key !== ' '
                                        )
                                            return
                                        event.preventDefault()
                                        if (entry.type === 'dir') {
                                            onCurrentPathChange(entry.path)
                                            onSelectedFilePathChange(null)
                                            return
                                        }
                                        onSelectedFilePathChange(entry.path)
                                        setIsPreviewOpen(true)
                                    }}
                                >
                                    <span
                                        className="text-sm"
                                        aria-hidden="true"
                                    >
                                        {entry.type === 'dir' ? (
                                            <FolderOpen className="text-muted-foreground h-4 w-4" />
                                        ) : (
                                            <FileIcon className="text-muted-foreground h-4 w-4" />
                                        )}
                                    </span>
                                    <span className="text-left font-mono text-xs break-all">
                                        {entry.name}
                                    </span>
                                    <Badge
                                        variant="outline"
                                        className="justify-self-end"
                                    >
                                        {entry.type}
                                    </Badge>
                                    <div className="flex items-center justify-end gap-1">
                                        {renderRowActions
                                            ? renderRowActions({
                                                  path: entry.path,
                                                  type: entry.type,
                                              })
                                            : null}
                                    </div>
                                </div>
                            )

                            if (!renderRowContextMenu) {
                                return (
                                    <Fragment key={entry.path}>{row}</Fragment>
                                )
                            }

                            return (
                                <ContextMenu key={entry.path}>
                                    <ContextMenuTrigger asChild>
                                        {row}
                                    </ContextMenuTrigger>
                                    <ContextMenuContent className="w-56">
                                        {renderRowContextMenu({
                                            path: entry.path,
                                            type: entry.type,
                                            name: entry.name,
                                        })}
                                    </ContextMenuContent>
                                </ContextMenu>
                            )
                        })}

                        {filesInCurrentDirectory.length === 0 ? (
                            <p className="text-muted-foreground px-3 py-6 text-xs">
                                {emptyMessage}
                            </p>
                        ) : null}
                    </div>
                ) : null}

                {isPreviewOpen ? (
                    <div
                        className={`flex min-h-0 flex-col ${isPreviewFullTab ? '' : 'border-t lg:border-t-0 lg:border-l'}`}
                    >
                        <div className="bg-muted/20 flex items-center justify-between gap-2 border-b px-3 py-2">
                            <div className="min-w-0">
                                <p className="text-muted-foreground text-xs">
                                    Preview
                                </p>
                                <p className="font-mono text-xs break-all">
                                    {selectedFile
                                        ? selectedFile.path
                                        : 'Select a file to preview its content'}
                                </p>
                            </div>
                            <div className="flex items-center gap-1">
                                <button
                                    type="button"
                                    title={
                                        isPreviewFullTab
                                            ? 'Exit full tab preview'
                                            : 'Open preview in full tab'
                                    }
                                    aria-label={
                                        isPreviewFullTab
                                            ? 'Exit full tab preview'
                                            : 'Open preview in full tab'
                                    }
                                    className="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex h-8 w-8 items-center justify-center rounded-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                                    onClick={() => {
                                        setIsPreviewFullTab(
                                            (previous) => !previous
                                        )
                                    }}
                                    disabled={!selectedFile}
                                >
                                    {isPreviewFullTab ? (
                                        <Minimize2 className="h-4 w-4" />
                                    ) : (
                                        <Maximize2 className="h-4 w-4" />
                                    )}
                                </button>
                                <button
                                    type="button"
                                    title="Close preview"
                                    aria-label="Close preview"
                                    className="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex h-8 w-8 items-center justify-center rounded-sm transition-colors"
                                    onClick={() => {
                                        setIsPreviewOpen(false)
                                        setIsPreviewFullTab(false)
                                    }}
                                >
                                    <X className="h-4 w-4" />
                                </button>
                            </div>
                        </div>
                        <div className="min-h-0 flex-1 overflow-auto p-3">
                            {selectedFile ? (
                                <pre className="font-mono text-xs wrap-break-word whitespace-pre-wrap">
                                    {getFilePreviewContent(selectedFile)}
                                </pre>
                            ) : (
                                <p className="text-muted-foreground text-sm">
                                    Choose a file from the directory pane to see
                                    its details.
                                </p>
                            )}
                        </div>
                    </div>
                ) : (
                    <div className="hidden lg:flex lg:items-center lg:justify-center lg:border-l">
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                                setIsPreviewOpen(true)
                            }}
                        >
                            Open preview panel
                        </Button>
                    </div>
                )}
            </div>
        </div>
    )
}
