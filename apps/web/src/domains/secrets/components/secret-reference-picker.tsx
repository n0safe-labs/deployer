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
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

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
                    (group) =>
                        selected === 'all' || group.reference === selected
                )
                .flatMap((group) => group.services),
        [groups, selected]
    )

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <KeyRound className="size-4" />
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
                        The API stores the reference as a plain string and reads
                        no secret from it, so a service shows “built-in only”. A
                        project/environment secret store, rotation and a write
                        path for the reference are PROJ-023, absent rather than
                        faked.
                    </AlertDescription>
                </Alert>

                <Select value={selected} onValueChange={setSelected}>
                    <SelectTrigger
                        className="w-72"
                        aria-label="Secret reference"
                    >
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

                {rows.length === 0 ? (
                    <p className="text-muted-foreground py-4 text-sm">
                        No service names this reference yet. A reference is
                        configuration: it appears here as soon as a service
                        stores it.
                    </p>
                ) : (
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead>Service</TableHead>
                                <TableHead>Project</TableHead>
                                <TableHead>Provider</TableHead>
                                <TableHead>Reference</TableHead>
                                <TableHead>Resolved</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {rows.map((service) => (
                                <TableRow key={service.id}>
                                    <TableCell className="font-medium">
                                        {service.name}
                                    </TableCell>
                                    <TableCell>
                                        {projectNames[service.projectId] ??
                                            service.projectId}
                                    </TableCell>
                                    <TableCell>
                                        <Badge variant="outline">
                                            {service.providerId}
                                        </Badge>
                                    </TableCell>
                                    <TableCell className="font-mono text-xs">
                                        {service.reference}
                                    </TableCell>
                                    <TableCell>
                                        <Badge variant="secondary">
                                            built-in only
                                        </Badge>
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                )}
            </CardContent>
        </Card>
    )
}
