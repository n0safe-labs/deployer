'use client'

import { KeyRound } from 'lucide-react'
import { useMemo, useState } from 'react'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'

import type { SecretReferenceGroup } from '../references'

/**
 * Reference picker (WEB-054).
 *
 * The API has no project/environment secret store, so a picker cannot change
 * what a service resolves — nothing resolves `authSecretRef` at all. What it can
 * do is answer "who uses this reference?", which is the question a rotation
 * needs answered. The wizard's picker is blocked on PROJ-023 and on that page's
 * owner, not on this component.
 */
export function SecretReferencePicker({
    groups,
    projectNames,
}: {
    groups: readonly SecretReferenceGroup[]
    projectNames: Record<string, string>
}) {
    const [selected, setSelected] = useState('all')
    const rows = useMemo(
        () =>
            groups
                .filter(
                    (group) => selected === 'all' || group.reference === selected
                )
                .flatMap((group) => group.services),
        [groups, selected]
    )

    const columns: readonly DataTableColumn<SecretReferenceGroup['services'][number]>[] =
        [
            {
                id: 'service',
                header: 'Service',
                priority: 1,
                cell: (service) => (
                    <span className="font-medium">{service.name}</span>
                ),
            },
            {
                id: 'project',
                header: 'Project',
                priority: 2,
                cell: (service) =>
                    projectNames[service.projectId] ?? service.projectId,
            },
            {
                id: 'provider',
                header: 'Provider',
                priority: 3,
                cell: (service) => (
                    <Badge variant="outline">{service.providerId}</Badge>
                ),
            },
            {
                id: 'reference',
                header: 'Reference',
                priority: 4,
                cell: (service) => (
                    <span className="font-mono text-xs">
                        {service.reference}
                    </span>
                ),
            },
            {
                id: 'resolved',
                header: 'Resolved',
                priority: 5,
                cell: () => <Badge variant="secondary">built-in only</Badge>,
            },
        ]

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <KeyRound aria-hidden className="size-4" />
                    Secret references in use
                </CardTitle>
                <CardDescription>
                    Every service&apos;s <code>authSecretRef</code>, grouped by
                    reference. Choose one to see the services a rotation would
                    affect.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                <Alert>
                    <AlertTitle>References are not resolved</AlertTitle>
                    <AlertDescription>
                        The API stores the reference as a plain string and reads no
                        secret from it, so a service shows “built-in only”. A
                        project/environment secret store, rotation and a write path
                        for the reference are PROJ-023, absent rather than faked.
                    </AlertDescription>
                </Alert>

                <Select value={selected} onValueChange={setSelected}>
                    <SelectTrigger className="w-72" aria-label="Secret reference">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">
                            All references ({groups.length})
                        </SelectItem>
                        {groups.map((group) => (
                            <SelectItem
                                key={group.reference}
                                value={group.reference}
                            >
                                {group.reference} ({group.services.length})
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>

                <DataTableShell
                    label="Secret references"
                    caption="Services that store an authSecretRef, and the reference each one holds."
                    rows={rows}
                    columns={columns}
                    rowKey={(service) => service.id}
                    mobileFamily="A"
                    filtered={{
                        active: selected !== 'all',
                        onClear: () => {
                            setSelected('all')
                        },
                        label: 'No service names this reference',
                    }}
                    empty={
                        <p className="text-muted-foreground text-sm">
                            No service names a reference yet. A reference is
                            configuration: it appears here as soon as a service
                            stores it.
                        </p>
                    }
                />
            </CardContent>
        </Card>
    )
}
