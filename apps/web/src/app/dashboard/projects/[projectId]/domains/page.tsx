'use client'

import { Globe, Plus } from 'lucide-react'
import { useParams } from 'next/navigation'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import {
    Table,
    TableBody,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { EmptyState, PageSkeleton } from '@/components/dashboard'
import {
    useAddProjectDomain,
    useProjectDomains,
    useRemoveProjectDomain,
    useUpdateProjectDomain,
} from '@/domains/domain/hooks'
import { useProject } from '@/domains/project/hooks'
import { getErrorMessage, isDefinedORPCError } from '@/lib/orpc/typed-errors'

import {
    AddDomainDialog,
    type AddDomainValues,
} from '../../_components/domains/AddDomainDialog'
import {
    ChangePrimaryDomainDialog,
    RemoveDomainDialog,
} from '../../_components/domains/DomainDialogs'
import {
    ProjectDomainRow,
    type ProjectDomain,
} from '../../_components/domains/ProjectDomainRow'
import { InlineError } from '../../_components/workload/WorkloadStates'

const messageFor = (err: unknown, fallback: string): string =>
    isDefinedORPCError(err) ? getErrorMessage(err, fallback) : fallback

export default function ProjectDomainsPage() {
    const { projectId } = useParams<{ projectId: string }>()
    const { data: project } = useProject(projectId)
    const domainsQuery = useProjectDomains(projectId)
    const addDomain = useAddProjectDomain()
    const updateDomain = useUpdateProjectDomain()
    const removeDomain = useRemoveProjectDomain()

    const [addOpen, setAddOpen] = useState(false)
    const [removing, setRemoving] = useState<ProjectDomain | null>(null)
    const [promoting, setPromoting] = useState<ProjectDomain | null>(null)
    const domains = useMemo(() => domainsQuery.data ?? [], [domainsQuery.data])
    const currentPrimary = domains.find((d) => d.isPrimary)

    if (domainsQuery.isLoading)
        return (
            <PageSkeleton
                blocks={1}
                withStrip={false}
                label="Loading domains"
            />
        )
    if (domainsQuery.error) {
        return (
            <InlineError
                title="Could not load domains"
                error={domainsQuery.error}
                onRetry={() => {
                    void domainsQuery.refetch()
                }}
            />
        )
    }

    const add = async (values: AddDomainValues) => {
        try {
            await addDomain.mutateAsync({ params: { projectId }, body: values })
            toast.success('Domain added')
            setAddOpen(false)
        } catch (err) {
            toast.error(messageFor(err, 'Failed to add domain'))
        }
    }

    const makePrimary = async () => {
        if (!promoting) return
        const target = promoting
        try {
            // The API sets the flag but does not clear it on the old primary, so the
            // two writes happen here in order: clear first, promote second.
            if (currentPrimary && currentPrimary.id !== target.id) {
                await updateDomain.mutateAsync({
                    params: { projectId, domainId: currentPrimary.id },
                    body: { isPrimary: false },
                })
            }
            await updateDomain.mutateAsync({
                params: { projectId, domainId: target.id },
                body: { isPrimary: true },
            })
            toast.success(`${target.domain} is now the primary domain`)
            setPromoting(null)
        } catch (err) {
            toast.error(messageFor(err, 'Failed to change the primary domain'))
        }
    }

    return (
        <>
            <Card>
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                    <div>
                        <CardTitle>Domains</CardTitle>
                        <CardDescription>
                            Domains registered for{' '}
                            {project?.name ?? 'this project'}. Services bind to
                            them under Service → Configuration → Network &amp;
                            domains; reachability is checked automatically.
                        </CardDescription>
                    </div>
                    <Button
                        size="sm"
                        onClick={() => {
                            setAddOpen(true)
                        }}
                    >
                        <Plus className="mr-2 size-4" />
                        Add domain
                    </Button>
                </CardHeader>
                <CardContent>
                    {domains.length === 0 ? (
                        <EmptyState
                            icon={Globe}
                            title="No domains yet"
                            description="Add a domain you own, verify it, then bind it to a service from the service's Network & domains page."
                            action={{
                                label: 'Add domain',
                                onClick: () => {
                                    setAddOpen(true)
                                },
                            }}
                        />
                    ) : (
                        <div className="overflow-x-auto">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>Domain</TableHead>
                                        <TableHead>Verification</TableHead>
                                        <TableHead>Reachability</TableHead>
                                        <TableHead>Primary</TableHead>
                                        <TableHead>Added</TableHead>
                                        <TableHead className="w-28 text-right">
                                            Actions
                                        </TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {domains.map((d) => (
                                        <ProjectDomainRow
                                            key={d.id}
                                            domain={d}
                                            onRemove={setRemoving}
                                            onSetPrimary={setPromoting}
                                        />
                                    ))}
                                </TableBody>
                            </Table>
                        </div>
                    )}
                </CardContent>
            </Card>

            {addOpen ? (
                <AddDomainDialog
                    pending={addDomain.isPending}
                    onAdd={add}
                    onClose={() => {
                        setAddOpen(false)
                    }}
                />
            ) : null}
            {removing ? (
                <RemoveDomainDialog
                    target={removing}
                    currentPrimary={currentPrimary}
                    otherDomains={domains}
                    pending={removeDomain.isPending}
                    onClose={() => {
                        setRemoving(null)
                    }}
                    onConfirm={() => {
                        void removeDomain
                            .mutateAsync({
                                params: { projectId, domainId: removing.id },
                            })
                            .then(() => {
                                toast.success('Domain removed')
                                setRemoving(null)
                            })
                            .catch((err: unknown) => {
                                toast.error(
                                    messageFor(err, 'Failed to remove domain')
                                )
                            })
                    }}
                />
            ) : null}
            {promoting ? (
                <ChangePrimaryDomainDialog
                    target={promoting}
                    currentPrimary={currentPrimary}
                    pending={updateDomain.isPending}
                    onClose={() => {
                        setPromoting(null)
                    }}
                    onConfirm={() => {
                        void makePrimary()
                    }}
                />
            ) : null}
        </>
    )
}
