'use client'

import { useState, useSyncExternalStore } from 'react'

import { FileDrop, InlineAlert, formatBytes } from '@deployer/ui/dashboard'

import {
    UPLOAD_ARCHIVE_MAX_BYTES,
    archivesSnapshot,
    putArchive,
    subscribeArchives,
    uploadArchive,
    type ArchiveMetadata,
} from './archive-store'

import type { SourceDecl } from '../model'

function useTabArchives(): readonly ArchiveMetadata[] {
    return useSyncExternalStore(
        subscribeArchives,
        archivesSnapshot,
        archivesSnapshot
    )
}

/**
 * The `upload` source: choose an archive, validate it, keep it, and try the
 * platform's preview store.
 *
 * The source is written as soon as the file is accepted (`location` for the name
 * the existing checks read, `ref` for the stable id). Nothing in this component
 * decides whether the service can use it: it only reports what happened to the
 * bytes, including "preview only", so the form never claims a durability the
 * project API does not have.
 */
export function UploadArchiveField({
    source,
    onChange,
}: {
    source: SourceDecl
    onChange: (patch: Partial<SourceDecl>) => void
}) {
    const archives = useTabArchives()
    const [uploading, setUploading] = useState<string | null>(null)
    const [problem, setProblem] = useState<string | null>(null)
    const selected =
        archives.find((entry) => entry.archiveId === source.ref) ?? null

    function choose(file: File): void {
        const result = putArchive(file)
        if ('problem' in result) {
            setProblem(result.problem)
            return
        }
        setProblem(null)
        onChange({
            location: result.archive.fileName,
            ref: result.archive.archiveId,
        })
        setUploading(result.archive.archiveId)
        void uploadArchive(result.archive.archiveId).finally(() => {
            setUploading((current) =>
                current === result.archive.archiveId ? null : current
            )
        })
    }

    return (
        <div className="space-y-2">
            <FileDrop
                accept=".zip,.tar,.tgz,.gz,application/zip,application/gzip,application/x-tar"
                label="Choose an archive or drop it here"
                onFiles={(files) => {
                    const file = files[0]
                    if (file !== undefined) choose(file)
                }}
            />

            {problem !== null ? (
                <InlineAlert tone="warn" title="That file cannot be used">
                    {problem}
                </InlineAlert>
            ) : null}

            {selected !== null ? (
                <p className="text-sm">
                    Selected:{' '}
                    <span className="font-mono">{selected.fileName}</span>{' '}
                    <span className="text-muted-foreground">
                        · {formatBytes(selected.fileSize)} · {selected.mimeType}
                    </span>
                </p>
            ) : source.ref !== '' ? (
                <p className="text-muted-foreground text-sm">
                    Reference <span className="font-mono">{source.ref}</span> is
                    set, but its file is not in this tab any more. Choose the
                    archive again to keep the bytes here.
                </p>
            ) : source.location !== '' ? (
                <p className="text-muted-foreground text-sm">
                    <span className="font-mono">{source.location}</span> is
                    named but its bytes were not kept. Choose the archive again.
                </p>
            ) : null}

            {uploading !== null && uploading === source.ref ? (
                <p className="text-muted-foreground text-xs">
                    Sending the archive to the platform…
                </p>
            ) : null}

            {uploading === null && selected?.remote === true ? (
                <p className="text-sm">
                    Kept by the platform under{' '}
                    <span className="font-mono">{selected.archiveId}</span>. The
                    service record cannot reference an archive yet, so this is
                    still a preview of the path.
                </p>
            ) : null}

            {uploading === null &&
            selected !== null &&
            !selected.remote &&
            selected.serverProblem !== null ? (
                <InlineAlert
                    tone="warn"
                    title="Preview only — kept in this tab"
                >
                    {selected.serverProblem} The archive cannot be attached to
                    the service record yet, so this form keeps it in the tab:
                    the create-service call still sends a placeholder image
                    instead of the archive.
                </InlineAlert>
            ) : null}

            <p className="text-muted-foreground text-xs">
                A .zip, .tar, .tgz or .tar.gz, up to{' '}
                {formatBytes(UPLOAD_ARCHIVE_MAX_BYTES)}. The file stays in this
                tab until the tab closes; a reload means choosing it again.
            </p>
        </div>
    )
}
