'use client'

import { useState } from 'react'

import {
    Badge,
    Button,
    Dialog,
    DialogContent,
    Spinner,
    StatusMark,
} from '@deployer/ui/dashboard'

import { useGithubAppCheck } from '../hooks'

/**
 * Whether one GitHub app is installed, asked of GitHub on request.
 *
 * Until the person presses "Check" nothing is claimed: the cell says "Not checked". A check
 * that fails says it failed and why, never "not installed".
 */
export function InstallationCell({
    appId,
    appName,
}: {
    appId: string
    appName: string
}) {
    const [requested, setRequested] = useState(false)
    const [listOpen, setListOpen] = useState(false)
    const check = useGithubAppCheck(appId, requested)
    const result = check.data

    if (!requested) {
        return (
            <span className="flex items-center gap-2">
                <span className="text-muted-foreground">Not checked</span>
                <Button
                    size="sm"
                    variant="quiet"
                    aria-label={`Check the installation of ${appName}`}
                    onClick={() => {
                        setRequested(true)
                    }}
                >
                    Check
                </Button>
            </span>
        )
    }
    if (check.isPending) {
        return <Spinner label={`Checking ${appName}`} />
    }
    if (check.isError || !result?.checked) {
        const reason =
            result?.reason ??
            (check.error instanceof Error
                ? check.error.message
                : 'GitHub did not answer.')
        return (
            <span className="flex flex-wrap items-center gap-2">
                <StatusMark tone="fault" word="Could not check" />
                <span
                    className="text-muted-foreground max-w-56 truncate text-sm"
                    title={reason}
                >
                    {reason}
                </span>
                <Button
                    size="sm"
                    variant="quiet"
                    onClick={() => void check.refetch()}
                    loading={check.isFetching}
                >
                    Check again
                </Button>
            </span>
        )
    }
    if (result.installed === false) {
        return (
            <span className="flex flex-wrap items-center gap-2">
                <StatusMark tone="idle" word="Not installed" />
                {result.installUrl === null ? null : (
                    <a
                        href={result.installUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-primary text-sm font-medium hover:underline"
                    >
                        Install on GitHub
                    </a>
                )}
            </span>
        )
    }
    return (
        <>
            <span className="flex flex-wrap items-center gap-2">
                <StatusMark tone="live" word="Installed" />
                <Button
                    size="sm"
                    variant="quiet"
                    onClick={() => {
                        setListOpen(true)
                    }}
                >
                    {`${String(result.repoCount ?? 0)} repositories`}
                </Button>
            </span>
            <Dialog open={listOpen} onOpenChange={setListOpen}>
                <DialogContent
                    title={`Repositories of ${appName}`}
                    description={
                        (result.repoCount ?? 0) > result.repos.length
                            ? `Showing ${String(result.repos.length)} of ${String(result.repoCount ?? 0)}.`
                            : undefined
                    }
                >
                    {result.repos.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            The installation can see no repository yet.
                        </p>
                    ) : (
                        <ul className="divide-border divide-y">
                            {result.repos.map((repo) => (
                                <li
                                    key={repo.fullName}
                                    className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                                >
                                    <span className="font-medium">
                                        {repo.fullName}
                                    </span>
                                    <span className="flex items-center gap-2">
                                        {repo.isPrivate ? (
                                            <Badge>Private</Badge>
                                        ) : null}
                                        <span className="text-muted-foreground">
                                            {repo.defaultBranch}
                                        </span>
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </DialogContent>
            </Dialog>
        </>
    )
}
