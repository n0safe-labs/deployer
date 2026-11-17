'use client'

import { ArrowLeftRight, GitCompareArrows } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useMemo } from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { EmptyState, PageSkeleton } from '@/components/dashboard'
import {
    useProjectEnvironments,
    useProjectServiceEnvironmentLinks,
} from '@/domains/project/hooks'
import { useServiceList } from '@/domains/service/hooks'
import {
    AuthDashboardProjectsProjectIdEnvironments,
    AuthDashboardProjectsProjectIdEnvironmentsCompare,
} from '@/routes'
import { useParams, usePush, useSearchParams } from '@/routes/hooks'

import {
    diffMembership,
    diffRules,
} from '../../../_components/environments/environment-diff'
import { InlineError } from '../../../_components/workload/WorkloadStates'

const selectLabel = (name: string, isActive: boolean) =>
    isActive ? name : `${name} (paused)`

/**
 * Compare two environments: rules field by field, service membership, and the
 * variables layer.
 *
 * The pair lives in the URL (`?a=&b=`), so a comparison is linkable and the
 * back button walks the pairs an operator tried. Anything stale or missing
 * falls back to the first two environments instead of rendering an empty page.
 */
export function DashboardEnvironmentCompareView() {
    const { projectId } = useParams(
        AuthDashboardProjectsProjectIdEnvironmentsCompare
    )
    const { a: searchA, b: searchB } = useSearchParams(
        AuthDashboardProjectsProjectIdEnvironmentsCompare
    )
    const router = useRouter()
    const pushEnvironments = usePush(
        AuthDashboardProjectsProjectIdEnvironments
    )

    const envsQuery = useProjectEnvironments(projectId)
    const { data: linksData, error: linksError } =
        useProjectServiceEnvironmentLinks(projectId)
    const { data: servicesData, error: servicesError } = useServiceList({
        query: { limit: 100, offset: 0 },
    })

    const environments = useMemo(
        () => envsQuery.data?.environments ?? [],
        [envsQuery.data]
    )

    const [aId, bId] = useMemo(() => {
        const ids = environments.map((env) => env.id)
        const first = searchA && ids.includes(searchA) ? searchA : ids[0]
        const second =
            searchB && ids.includes(searchB) && searchB !== first
                ? searchB
                : ids.find((id) => id !== first)
        return [first, second] as const
    }, [environments, searchA, searchB])

    const a = environments.find((env) => env.id === aId)
    const b = environments.find((env) => env.id === bId)
    const links = useMemo(() => linksData?.links ?? [], [linksData])
    const services = useMemo(
        () =>
            (servicesData?.data ?? [])
                .filter((service) => service.projectId === projectId)
                .map((service) => ({ id: service.id, name: service.name })),
        [servicesData, projectId]
    )

    const setPair = (nextA: string, nextB: string) => {
        router.replace(
            AuthDashboardProjectsProjectIdEnvironmentsCompare(
                { projectId },
                { a: nextA, b: nextB }
            )
        )
    }

    if (envsQuery.isLoading)
        return (
            <PageSkeleton
                blocks={3}
                withStrip={false}
                label="Loading environments"
            />
        )

    const error = envsQuery.error ?? linksError ?? servicesError
    if (error) {
        return (
            <InlineError
                title="Could not load the comparison"
                error={error}
                onRetry={() => {
                    void envsQuery.refetch()
                }}
            />
        )
    }

    if (!a || !b) {
        return (
            <EmptyState
                icon={GitCompareArrows}
                title="Comparison needs two environments"
                description="A project with one environment has nothing to compare. Add a second environment, then compare their rules and service membership here."
                action={{
                    label: 'Back to environments',
                    onClick: () => {
                        pushEnvironments({ projectId })
                    },
                }}
            />
        )
    }

    const ruleRows = diffRules(a.rules, b.rules).filter((row) => row.changed)
    const membershipRows = diffMembership(services, links, a.id, b.id)

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="flex flex-wrap items-end gap-3">
                    <PairSelect
                        id="compare-a"
                        label="Left"
                        value={a}
                        environments={environments}
                        onChange={(id) => {
                            setPair(id, b.id)
                        }}
                    />
                    <Button
                        variant="ghost"
                        size="sm"
                        className="mb-0.5"
                        title="Swap left and right"
                        aria-label="Swap left and right"
                        onClick={() => {
                            setPair(b.id, a.id)
                        }}
                    >
                        <ArrowLeftRight className="size-4" />
                    </Button>
                    <PairSelect
                        id="compare-b"
                        label="Right"
                        value={b}
                        environments={environments}
                        onChange={(id) => {
                            setPair(a.id, id)
                        }}
                    />
                </div>
                <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                        pushEnvironments({ projectId })
                    }}
                >
                    Back to environments
                </Button>
            </div>

            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        Rules
                        <Badge variant="outline">
                            {ruleRows.length} difference
                            {ruleRows.length === 1 ? '' : 's'}
                        </Badge>
                    </CardTitle>
                    <CardDescription>
                        Deployment rules compared field by field. Only differing
                        fields are listed; promote from an environment&apos;s
                        page to copy them.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    {ruleRows.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            Identical rules — {a.name} and {b.name} behave the
                            same way.
                        </p>
                    ) : (
                        <div className="overflow-x-auto">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>Rule</TableHead>
                                        <TableHead>{a.name}</TableHead>
                                        <TableHead>{b.name}</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {ruleRows.map((row) => (
                                        <TableRow key={row.key}>
                                            <TableCell className="font-medium">
                                                {row.label}
                                            </TableCell>
                                            <TableCell className="text-muted-foreground font-mono text-xs">
                                                {row.from}
                                            </TableCell>
                                            <TableCell className="font-mono text-xs">
                                                {row.to}
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </div>
                    )}
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        Variables
                        <Badge variant="secondary">Not available</Badge>
                    </CardTitle>
                    <CardDescription>
                        Environments do not store a variables layer yet: the API
                        keeps project-level defaults only, so there is nothing
                        per environment to compare. This section enables itself
                        once environment variables ship.
                    </CardDescription>
                </CardHeader>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle>Service membership</CardTitle>
                    <CardDescription>
                        Services enabled in {a.name} or {b.name}. Enable or
                        disable them on the environments page.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    {membershipRows.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            No service is enabled in either environment yet.
                        </p>
                    ) : (
                        <div className="overflow-x-auto">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>Service</TableHead>
                                        <TableHead>{a.name}</TableHead>
                                        <TableHead>{b.name}</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {membershipRows.map((row) => (
                                        <TableRow key={row.serviceId}>
                                            <TableCell className="font-medium">
                                                {row.name}
                                            </TableCell>
                                            <TableCell>
                                                <MembershipCell
                                                    enabled={row.inFrom}
                                                />
                                            </TableCell>
                                            <TableCell>
                                                <MembershipCell
                                                    enabled={row.inTo}
                                                />
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </div>
                    )}
                </CardContent>
            </Card>
        </div>
    )
}

function PairSelect({
    id,
    label,
    value,
    environments,
    onChange,
}: {
    id: string
    label: string
    value: { id: string; name: string; isActive: boolean }
    environments: readonly {
        id: string
        name: string
        isActive: boolean
    }[]
    onChange: (environmentId: string) => void
}) {
    return (
        <div className="grid gap-1.5">
            <Label htmlFor={id}>{label}</Label>
            <Select
                value={value.id}
                onValueChange={(next) => {
                    if (next !== value.id) onChange(next)
                }}
            >
                <SelectTrigger id={id} className="w-56">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {environments.map((env) => (
                        <SelectItem key={env.id} value={env.id}>
                            {selectLabel(env.name, env.isActive)}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </div>
    )
}

function MembershipCell({ enabled }: { enabled: boolean }) {
    return enabled ? (
        <Badge variant="outline">Enabled</Badge>
    ) : (
        <span className="text-muted-foreground text-sm">—</span>
    )
}
