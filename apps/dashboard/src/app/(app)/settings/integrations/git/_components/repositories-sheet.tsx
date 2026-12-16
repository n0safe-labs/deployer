'use client'

import { useState } from 'react'

import type {
    GitProviderConnection,
    GitProviderRepository,
} from '@deployer/bff-contracts/modules/previews'
import {
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    ReadError,
    Select,
    Sheet,
    SheetContent,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import {
    useConnectionBranches,
    useConnectionRepositories,
} from '@/domains/previews/git-connections/hooks'
import { connectionUnavailableLabel } from '@/domains/previews/git-connections/model'

/**
 * What one connection can read: its repositories, their default branch, and a
 * branch picker for the repository someone is inspecting.
 *
 * The branch list is fetched for the selected repository only; loading one page
 * per row would turn opening the sheet into a provider-wide crawl.
 */
export function RepositoriesSheet({
    connection,
    open,
    onClose,
}: {
    connection: GitProviderConnection
    open: boolean
    onClose: () => void
}) {
    // A connection the last probe did not prove cannot answer this read: show
    // the typed refusal instead of firing the provider call and letting a
    // generic failure stand in for it (never an anonymous fallback read).
    const unavailable = connectionUnavailableLabel(
        connection.status,
        connection.provider
    )
    const query = useConnectionRepositories(
        connection.id,
        open && unavailable === null
    )
    const [selected, setSelected] = useState<GitProviderRepository | null>(null)
    const [branchName, setBranchName] = useState<string | null>(null)
    const branches = useConnectionBranches(
        connection.id,
        selected?.owner ?? '',
        selected?.name ?? '',
        selected !== null
    )

    const branchList = branches.data?.branches ?? []
    const chosenBranch =
        branchList.find((branch) => branch.name === branchName) ??
        branchList.find((branch) => branch.isDefault) ??
        branchList[0] ??
        null

    const columns: DataTableColumn<GitProviderRepository>[] = [
        {
            id: 'repository',
            header: 'Repository',
            primary: true,
            cell: (repository) => (
                <a
                    href={repository.url}
                    target="_blank"
                    rel="noreferrer"
                    className="block max-w-72 truncate font-mono text-xs hover:underline"
                    title={repository.fullName}
                >
                    {repository.fullName}
                </a>
            ),
        },
        {
            id: 'defaultBranch',
            header: 'Default branch',
            cell: (repository) => (
                <span className="font-mono text-xs">
                    {repository.defaultBranch}
                </span>
            ),
        },
        {
            id: 'visibility',
            header: 'Visibility',
            hideBelow: 'sm',
            cell: (repository) => (repository.private ? 'Private' : 'Public'),
        },
        {
            id: 'branches',
            header: 'Branches',
            align: 'end',
            cell: (repository) => (
                <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                        setSelected(repository)
                        setBranchName(null)
                    }}
                >
                    {selected?.id === repository.id
                        ? 'Showing branches'
                        : 'Show branches'}
                </Button>
            ),
        },
    ]

    return (
        <Sheet
            open={open}
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
        >
            <SheetContent
                title={`Repositories of ${connection.name}`}
                description="What this credential can read, and the branches of one repository. Nothing here changes the connection."
                size="xl"
                footer={
                    <Button variant="secondary" onClick={onClose}>
                        Close
                    </Button>
                }
            >
                <div className="space-y-4">
                    {unavailable !== null ? (
                        <InlineAlert
                            tone={
                                connection.status === 'error'
                                    ? 'danger'
                                    : 'warn'
                            }
                            title={unavailable}
                        >
                            {connection.statusDetail ??
                                'Probe the connection again after checking the credential and the API address; repositories and branches are read only through a connection the last probe proved.'}
                        </InlineAlert>
                    ) : (
                        <>
                            {query.data?.truncated === true ? (
                                <InlineAlert
                                    tone="info"
                                    title="Showing one page"
                                >
                                    The provider has more repositories than this
                                    page. The first page is what a source picker
                                    can choose from today.
                                </InlineAlert>
                            ) : null}

                            <DataTable
                                caption="Repositories the connection can read"
                                rows={query.data?.repositories ?? []}
                                getRowId={(repository) => repository.id}
                                columns={columns}
                                loading={query.isPending}
                                maxHeight="none"
                                error={
                                    query.isError &&
                                    query.data === undefined ? (
                                        <ReadError
                                            what="the connection's repositories"
                                            onRetry={() => {
                                                void query.refetch()
                                            }}
                                        />
                                    ) : undefined
                                }
                                empty={
                                    <EmptyState
                                        title="No repositories"
                                        hint="The credential can read none. Check that it was created for this account and has repository read access."
                                    />
                                }
                            />

                            <section className="space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <h3 className="font-medium">
                                        {selected === null
                                            ? 'Branches'
                                            : `Branches of ${selected.fullName}`}
                                    </h3>
                                    {selected === null ? null : (
                                        <Button
                                            size="sm"
                                            variant="quiet"
                                            onClick={() => {
                                                setSelected(null)
                                            }}
                                        >
                                            Hide branches
                                        </Button>
                                    )}
                                </div>
                                {selected === null ? (
                                    <p className="text-muted-foreground text-sm">
                                        Choose a repository above to list its
                                        branches.
                                    </p>
                                ) : branches.isPending ? (
                                    <p className="text-muted-foreground text-sm">
                                        Reading the branches…
                                    </p>
                                ) : branches.isError ? (
                                    <ReadError
                                        what={`the branches of ${selected.fullName}`}
                                        onRetry={() => {
                                            void branches.refetch()
                                        }}
                                    />
                                ) : branches.data.branches.length === 0 ? (
                                    <EmptyState
                                        title="No branches"
                                        hint="The provider returned no branches for this repository."
                                    />
                                ) : (
                                    <div className="space-y-2">
                                        <Select
                                            aria-label={`Choose a branch of ${selected.fullName}`}
                                            value={chosenBranch?.name ?? ''}
                                            onValueChange={(value) => {
                                                setBranchName(value)
                                            }}
                                            options={branchList.map(
                                                (branch) => ({
                                                    value: branch.name,
                                                    label: branch.isDefault
                                                        ? `${branch.name} (default)`
                                                        : branch.name,
                                                })
                                            )}
                                        />
                                        {chosenBranch === null ? null : (
                                            <p className="text-muted-foreground text-sm">
                                                Head commit:{' '}
                                                <span className="font-mono text-xs">
                                                    {chosenBranch.commitSha ??
                                                        'not reported'}
                                                </span>
                                            </p>
                                        )}
                                    </div>
                                )}
                            </section>
                        </>
                    )}
                </div>
            </SheetContent>
        </Sheet>
    )
}
