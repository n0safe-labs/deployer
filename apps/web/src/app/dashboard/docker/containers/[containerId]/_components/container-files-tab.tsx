'use client'

import { ArrowUp, Download, File, Folder, X } from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import type { DockerContainerInspectDetail } from '@deployer/contracts-entities'

import { useCan } from '@/lib/access/permissions'

import {
    getEntryName,
    getFilesInDirectory,
    getParentPath,
} from '../../../_components/docker-filesystem-utils'
import { useContainerFiles } from '../../../_hooks/use-container-files'


/**
 * Files — browse the container filesystem and read/download a file. Listing
 * works on stopped containers too. Write operations (upload, rename, chmod,
 * delete, mkdir) have contracts but no audited UI yet; the panel states that
 * instead of offering controls it cannot complete.
 */
export function ContainerFilesTab({
    id,
    inspectDetail,
}: {
    id: string
    inspectDetail: DockerContainerInspectDetail | null
}) {
    const canWrite = useCan('container:write')
    const files = useContainerFiles({ id, active: true, inspectDetail })
    const entries = getFilesInDirectory(
        files.currentFilePath,
        files.effectiveFiles
    )
    const parent = getParentPath(files.currentFilePath)

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={files.currentFilePath === '/'}
                    onClick={() => {
                        files.setCurrentFilePath(parent)
                        files.setSelectedFilePath(null)
                    }}
                >
                    <ArrowUp aria-hidden />
                    Up
                </Button>
                <span className="font-mono text-xs break-all">
                    {files.currentFilePath}
                </span>
                <div className="ml-auto flex items-center gap-1.5">
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={files.selectedFilePath === null}
                        onClick={() => {
                            if (files.selectedFilePath)
                                files.download(files.selectedFilePath)
                        }}
                    >
                        <Download aria-hidden />
                        Download
                    </Button>
                </div>
            </div>

            {files.listError ? (
                <div className="space-y-2 text-sm" role="alert">
                    <p>Could not read this directory.</p>
                    <p className="text-muted-foreground">
                        {files.listError instanceof Error
                            ? files.listError.message
                            : 'The Docker engine rejected the read.'}
                    </p>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                            void files.refetchList()
                        }}
                    >
                        Try again
                    </Button>
                </div>
            ) : files.isListLoading ? (
                <p className="text-muted-foreground text-sm">
                    Reading {files.currentFilePath}…
                </p>
            ) : entries.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    This directory is empty or not readable.
                </p>
            ) : (
                <ul className="divide-border/60 divide-y text-sm">
                    {entries.map((entry) => (
                        <li key={entry.path}>
                            <button
                                type="button"
                                className="hover:bg-muted/40 flex w-full items-center gap-2 px-2 py-1.5 text-left"
                                onClick={() => {
                                    if (entry.type === 'dir') {
                                        files.setCurrentFilePath(entry.path)
                                        files.setSelectedFilePath(null)
                                    } else {
                                        files.setSelectedFilePath(entry.path)
                                    }
                                }}
                            >
                                {entry.type === 'dir' ? (
                                    <Folder aria-hidden className="size-4" />
                                ) : (
                                    <File
                                        aria-hidden
                                        className="size-4 shrink-0"
                                    />
                                )}
                                <span className="truncate">
                                    {entry.name || getEntryName(entry.path)}
                                </span>
                                <span className="text-muted-foreground ml-auto text-xs">
                                    {entry.type === 'dir' ? 'Directory' : 'File'}
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            )}

            {files.selectedFilePath !== null ? (
                <section className="space-y-2">
                    <div className="flex items-center gap-2">
                        <h2 className="font-mono text-xs break-all">
                            {files.selectedFilePath}
                        </h2>
                        <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label="Close file"
                            className="ml-auto"
                            onClick={() => {
                                files.setSelectedFilePath(null)
                            }}
                        >
                            <X aria-hidden />
                        </Button>
                    </div>
                    <pre className="max-h-[360px] overflow-auto rounded-lg border p-3 font-mono text-xs whitespace-pre-wrap">
                        {files.selectedFileContent === ''
                            ? 'No content to show. The file may be binary or empty.'
                            : files.selectedFileContent}
                    </pre>
                    {files.fileActionNotice ? (
                        <p className="text-muted-foreground text-xs">
                            {files.fileActionNotice}
                        </p>
                    ) : null}
                </section>
            ) : null}

            <p className="text-muted-foreground text-xs">
                {canWrite
                    ? 'Write operations (upload, rename, chmod, delete, mkdir) are not exposed from this page yet. Use the engine host or a command session.'
                    : 'This is a read-only view: browsing and downloading need no write capability.'}{' '}
                Which paths this container changed since it started is not
                collected: the engine offers a filesystem diff, the API exposes
                no contract for it.
            </p>
        </div>
    )
}
