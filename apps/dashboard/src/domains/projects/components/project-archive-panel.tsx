'use client'

import { Archive, RotateCcw } from 'lucide-react'
import { useState } from 'react'

import {
    Button,
    ConfirmDialog,
    InlineAlert,
    Panel,
} from '@deployer/ui/dashboard'

import { useArchiveProject, useRestoreProject } from '../hooks'
import { stopsSummary } from '../model'

const ARCHIVE_CONSEQUENCES = [
    'The project is hidden from default lists.',
    'Project settings, invitations and ownership transfers are refused until it is restored.',
    'Running workloads are not stopped automatically; stop them from the service pages if needed.',
    'Restore brings the project back to the default list and to transfer eligibility; it does not restart stopped work.',
    'Reads still work: members, activity and history stay readable here.',
] as const

/**
 * Archive and restore one project (E02).
 *
 * Archiving asks behind a typed confirmation that lists the consequences,
 * then reports the `stops` the server returned — the effects it lists
 * (refusals and hiding), not stopped work: running workloads are not
 * stopped automatically. While archived, the panel says what still works
 * (reads) and offers Restore.
 */
export function ProjectArchivePanel({
    projectId,
    projectName,
    archived,
}: {
    projectId: string
    projectName?: string
    archived: boolean
}) {
    const [confirmingArchive, setConfirmingArchive] = useState(false)
    const [stops, setStops] = useState<readonly string[] | null>(null)
    const archive = useArchiveProject((result) => {
        setStops(result.stops)
    })
    const restore = useRestoreProject(() => {
        setStops(null)
    })
    const name = projectName?.trim() ? projectName.trim() : undefined

    return (
        <Panel
            title="Project archive"
            description="Archiving hides the project from default lists and refuses settings, invitations and ownership transfers. Restoring brings it back."
            padded
        >
            <div className="space-y-4">
                {archived ? (
                    <>
                        <InlineAlert
                            tone="warn"
                            title="This project is archived"
                        >
                            <span className="block">
                                Reads still work — you can still view members,
                                activity and history here. The project is hidden
                                from default lists, and project settings,
                                invitations and ownership transfers are refused
                                until it is restored. Running workloads are not
                                stopped automatically; stop them from the
                                service pages if needed.
                            </span>
                            {stops === null ? null : (
                                <span className="mt-1 block">
                                    {stopsSummary(stops)}
                                </span>
                            )}
                            <span className="mt-1 block">
                                Restore brings the project back to the default
                                list and to transfer eligibility; it does not
                                restart stopped work.
                            </span>
                        </InlineAlert>
                        <Button
                            iconStart={<RotateCcw aria-hidden />}
                            loading={restore.pending}
                            onClick={() => {
                                restore.mutate({ projectId })
                            }}
                        >
                            Restore project
                        </Button>
                    </>
                ) : (
                    <>
                        <ul className="text-muted-foreground list-disc space-y-1 ps-5 text-sm">
                            {ARCHIVE_CONSEQUENCES.map((consequence) => (
                                <li key={consequence}>{consequence}</li>
                            ))}
                        </ul>
                        {stops === null ? null : (
                            <p className="text-sm">{stopsSummary(stops)}</p>
                        )}
                        <Button
                            variant="danger"
                            iconStart={<Archive aria-hidden />}
                            onClick={() => {
                                setConfirmingArchive(true)
                            }}
                        >
                            Archive project
                        </Button>
                    </>
                )}
            </div>

            <ConfirmDialog
                open={confirmingArchive}
                onOpenChange={setConfirmingArchive}
                title={
                    name === undefined
                        ? 'Archive this project?'
                        : `Archive ${name}?`
                }
                consequence="This project will be archived and hidden from default lists. Project settings, invitations and ownership transfers are refused until it is restored. Running workloads are not stopped automatically. You can restore it later."
                confirmLabel="Archive project"
                confirmPhrase={name}
                pending={archive.pending}
                onConfirm={async () => {
                    await archive.mutateAsync({ projectId })
                }}
            >
                <ul className="list-disc ps-5">
                    {ARCHIVE_CONSEQUENCES.map((consequence) => (
                        <li key={consequence}>{consequence}</li>
                    ))}
                </ul>
            </ConfirmDialog>
        </Panel>
    )
}
