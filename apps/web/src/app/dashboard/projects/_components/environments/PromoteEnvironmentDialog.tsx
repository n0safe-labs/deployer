'use client'

import { useState } from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'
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

import { diffRules } from './environment-diff'
import type { ProjectEnvironment } from './types'

/**
 * Promotion = copy the source environment's rules onto a target, after showing
 * exactly which fields change. The diff IS the dry run: nothing is written
 * until "Apply", and no deploy is triggered by the copy.
 *
 * Variables and service membership are not promoted because neither is part of
 * the environment payload (environments carry `rules`, not `variables`), and
 * the update contract only takes rules.
 */
export function PromoteEnvironmentDialog({
    source,
    targets,
    pending,
    onSubmit,
    onClose,
}: {
    source: ProjectEnvironment
    /** Candidate targets — the caller excludes the source. */
    targets: readonly ProjectEnvironment[]
    pending: boolean
    onSubmit: (target: ProjectEnvironment) => Promise<void>
    onClose: () => void
}) {
    const [targetId, setTargetId] = useState(targets[0]?.id ?? '')
    const target = targets.find((env) => env.id === targetId) ?? targets[0]
    const rows = target ? diffRules(target.rules, source.rules) : []
    const changes = rows.filter((row) => row.changed)

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>
                        Promote {source.name} to another environment
                    </DialogTitle>
                    <DialogDescription>
                        Copy <strong>{source.name}</strong>&apos;s deployment
                        rules onto a target. The table is a dry run: nothing is
                        written until you apply, and applying does not deploy.
                    </DialogDescription>
                </DialogHeader>

                {target ? (
                    <div className="grid gap-4 py-2">
                        <div className="grid gap-2">
                            <Label htmlFor="promote-target">Target</Label>
                            <Select
                                value={target.id}
                                onValueChange={(value) => {
                                    setTargetId(value)
                                }}
                            >
                                <SelectTrigger id="promote-target">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {targets.map((env) => (
                                        <SelectItem key={env.id} value={env.id}>
                                            {env.name}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            <p className="text-muted-foreground text-sm">
                                Rules only. Variables are not promoted
                                (environments do not store variables yet), and
                                service membership stays as it is.
                            </p>
                        </div>

                        {changes.length === 0 ? (
                            <p className="text-muted-foreground border-border/70 rounded-lg border border-dashed p-3 text-sm">
                                Nothing to promote — {target.name} already has
                                these rules.
                            </p>
                        ) : (
                            <div className="max-h-64 overflow-y-auto rounded-lg border">
                                <Table>
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead>Rule</TableHead>
                                            <TableHead>
                                                {target.name} (now)
                                            </TableHead>
                                            <TableHead>
                                                {source.name} (after)
                                            </TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {changes.map((row) => (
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
                    </div>
                ) : (
                    <p className="text-muted-foreground py-4 text-sm">
                        No other environment to promote to. Add a second
                        environment first.
                    </p>
                )}

                <DialogFooter>
                    <Badge variant="outline">
                        {changes.length} change
                        {changes.length === 1 ? '' : 's'}
                    </Badge>
                    <Button
                        variant="outline"
                        onClick={onClose}
                        disabled={pending}
                    >
                        Cancel
                    </Button>
                    <Button
                        onClick={() => {
                            if (target) void onSubmit(target)
                        }}
                        disabled={pending || !target || changes.length === 0}
                    >
                        {pending ? 'Applying…' : 'Apply rules'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
