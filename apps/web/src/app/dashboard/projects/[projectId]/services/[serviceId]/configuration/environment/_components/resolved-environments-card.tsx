'use client'

import { RefreshCw } from 'lucide-react'
import { useState } from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { InlineError } from '@/app/dashboard/projects/_components/workload/WorkloadStates'
import { useResolvedServiceEnvironment } from '@/domains/project/hooks'

import type { ResolvedEnvVariable } from '@deployer/project-contracts'

const SOURCE_LABEL: Record<ResolvedEnvVariable['source'], string> = {
    project: 'project',
    dependency: 'link',
    group: 'group',
    environment: 'env',
    service: 'service',
    preview: 'preview',
}

function SourceBadge({ entry }: { entry: ResolvedEnvVariable }) {
    return (
        <Badge
            variant="outline"
            className="ml-1.5 shrink-0 px-1 py-0 text-[10px]"
            title={entry.ref ?? `${entry.source} layer`}
        >
            {SOURCE_LABEL[entry.source]}
            {entry.isSecret ? ' · secret' : ''}
        </Badge>
    )
}

/**
 * THE RESOLVED MATRIX (PROJ-024 / EFF-258).
 *
 * One column per environment, the winning value per key and the layer that
 * produced it. A dependency link is shown as `link` with its ref in the
 * tooltip — never the value. Missing/required keys are listed under their
 * environment instead of being defaulted.
 */
export function ResolvedEnvironmentsCard({
    projectId,
    serviceId,
}: {
    projectId: string
    serviceId: string
}) {
    const [required, setRequired] = useState('')
    const [appliedRequired, setAppliedRequired] = useState('')
    const query = useResolvedServiceEnvironment(
        projectId,
        serviceId,
        appliedRequired
    )

    const environments = query.data?.environments ?? []
    const keys = [
        ...new Set(
            environments.flatMap((environment) =>
                environment.entries.map((entry) => entry.key)
            )
        ),
    ].sort((a, b) => a.localeCompare(b))

    return (
        <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
            <CardHeader>
                <CardTitle className="text-sm">
                    Resolved per environment
                </CardTitle>
                <CardDescription className="text-xs">
                    Project default → dependency link → environment → service →
                    preview. The winning layer is shown per key. Secrets and
                    dependency links stay references (masked); a missing or
                    empty key is reported, never defaulted.
                </CardDescription>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Input
                        value={required}
                        onChange={(event) => {
                            setRequired(event.target.value)
                        }}
                        placeholder="required keys, comma separated (e.g. DATABASE_URL, PORT)"
                        className="h-8 max-w-md text-xs"
                        aria-label="Required environment variable keys"
                    />
                    <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1 text-xs"
                        onClick={() => {
                            setAppliedRequired(required)
                        }}
                    >
                        <RefreshCw className="size-3.5" />
                        Re-resolve
                    </Button>
                </div>
            </CardHeader>
            <CardContent className="space-y-4">
                {query.isLoading ? (
                    <p className="text-muted-foreground text-sm">Resolving…</p>
                ) : query.error ? (
                    <InlineError
                        title="Could not resolve the environment variables"
                        error={query.error}
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                ) : environments.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        This project has no environments to resolve.
                    </p>
                ) : (
                    <>
                        <div className="overflow-x-auto">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead className="min-w-40">
                                            Key
                                        </TableHead>
                                        {environments.map((environment) => (
                                            <TableHead
                                                key={environment.environmentId}
                                                className="min-w-48"
                                            >
                                                <span className="flex flex-wrap items-center gap-1">
                                                    {
                                                        environment.environmentName
                                                    }
                                                    {environment.paused ? (
                                                        <Badge
                                                            variant="secondary"
                                                            className="px-1 py-0 text-[10px]"
                                                        >
                                                            paused
                                                        </Badge>
                                                    ) : null}
                                                    {environment.linked ? (
                                                        environment.enabled ? null : (
                                                            <Badge
                                                                variant="outline"
                                                                className="px-1 py-0 text-[10px]"
                                                            >
                                                                disabled
                                                            </Badge>
                                                        )
                                                    ) : (
                                                        <Badge
                                                            variant="outline"
                                                            className="px-1 py-0 text-[10px]"
                                                        >
                                                            not linked
                                                        </Badge>
                                                    )}
                                                </span>
                                            </TableHead>
                                        ))}
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {keys.map((key) => (
                                        <TableRow key={key}>
                                            <TableCell className="font-mono text-xs">
                                                {key}
                                            </TableCell>
                                            {environments.map((environment) => {
                                                const entry =
                                                    environment.entries.find(
                                                        (candidate) =>
                                                            candidate.key ===
                                                            key
                                                    )
                                                return (
                                                    <TableCell
                                                        key={
                                                            environment.environmentId
                                                        }
                                                        className="font-mono text-xs"
                                                    >
                                                        {entry ? (
                                                            <span className="flex items-center">
                                                                <span className="max-w-56 truncate">
                                                                    {
                                                                        entry.masked
                                                                    }
                                                                </span>
                                                                <SourceBadge
                                                                    entry={
                                                                        entry
                                                                    }
                                                                />
                                                            </span>
                                                        ) : (
                                                            <span className="text-muted-foreground">
                                                                —
                                                            </span>
                                                        )}
                                                    </TableCell>
                                                )
                                            })}
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </div>

                        {environments.some(
                            (environment) => environment.missing.length > 0
                        ) ? (
                            <div className="space-y-2">
                                {environments
                                    .filter(
                                        (environment) =>
                                            environment.missing.length > 0
                                    )
                                    .map((environment) => (
                                        <div
                                            key={environment.environmentId}
                                            className="rounded-md border p-2 text-xs"
                                        >
                                            <p className="font-medium">
                                                {environment.environmentName}
                                            </p>
                                            <ul className="text-muted-foreground mt-1 space-y-0.5">
                                                {environment.missing.map(
                                                    (missing) => (
                                                        <li
                                                            key={`${missing.key}:${missing.reason}`}
                                                        >
                                                            <code className="font-mono">
                                                                {missing.key}
                                                            </code>{' '}
                                                            — {missing.reason}
                                                            {missing.required
                                                                ? ' (required)'
                                                                : ''}
                                                        </li>
                                                    )
                                                )}
                                            </ul>
                                        </div>
                                    ))}
                            </div>
                        ) : null}
                    </>
                )}
            </CardContent>
        </Card>
    )
}
