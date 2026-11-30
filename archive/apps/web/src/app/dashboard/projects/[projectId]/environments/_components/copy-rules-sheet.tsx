'use client'

import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import { Form, FormField, FormSheet } from '@/components/forms'

import {
    rulesDiff,
    type ProjectEnvironment,
    type RuleDiffRow,
} from '../_utils/environments-model'

/**
 * Copy one environment's rules onto another, with the dry-run diff shown
 * before the write and the target chosen here rather than in the URL.
 *
 * Only the rules layer is writable today, so this is not called "copy
 * configuration": services, variables and pause state are not copied.
 */
export function CopyRulesSheet({
    source,
    targets,
    pending,
    error = null,
    onCopy,
    onClose,
}: {
    source: ProjectEnvironment
    targets: readonly ProjectEnvironment[]
    pending: boolean
    error?: string | null
    onCopy: (target: ProjectEnvironment) => void
    onClose: () => void
}) {
    const [targetId, setTargetId] = useState(targets[0]?.id ?? '')
    const target = targets.find((entry) => entry.id === targetId)
    const diff = target ? rulesDiff(target.rules, source.rules) : []
    const changed = diff.filter((row) => row.changed)

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Copy rules from ${source.name}`}
            description="The target keeps its own name, services, variables and pause state. Only the rules below change, and nothing is deployed."
            pending={pending}
        >
            <Form
                onSubmit={() => {
                    if (!target || changed.length === 0) return
                    onCopy(target)
                }}
                pending={pending}
                className="space-y-4"
            >
                <FormField
                    label="Copy to"
                    hint="Each target shows what would change before you confirm."
                    required
                >
                    <Select
                        value={targetId}
                        onValueChange={(value) => {
                            setTargetId(value)
                        }}
                    >
                        <SelectTrigger className="w-full">
                            <SelectValue placeholder="Choose an environment" />
                        </SelectTrigger>
                        <SelectContent>
                            {targets.map((entry) => (
                                <SelectItem key={entry.id} value={entry.id}>
                                    {entry.name}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </FormField>

                {target ? (
                    <div className="space-y-2">
                        <p className="text-sm">
                            {changed.length === 0
                                ? `${target.name} already has these rules.`
                                : `${String(changed.length)} of ${String(diff.length)} rules change in ${target.name}:`}
                        </p>
                        {changed.length > 0 ? (
                            <RulesTable rows={changed} />
                        ) : null}
                    </div>
                ) : null}

                {error === null ? null : (
                    <p role="alert" className="text-destructive text-sm">
                        {error}
                    </p>
                )}
                <div className="flex justify-end gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        disabled={pending}
                        onClick={onClose}
                    >
                        Cancel
                    </Button>
                    <Button
                        type="submit"
                        disabled={pending || !target || changed.length === 0}
                    >
                        {pending
                            ? 'Copying…'
                            : target
                              ? `Copy ${String(changed.length)} rule${changed.length === 1 ? '' : 's'} to ${target.name}`
                              : 'Copy rules'}
                    </Button>
                </div>
            </Form>
        </FormSheet>
    )
}

function RulesTable({ rows }: { rows: readonly RuleDiffRow[] }) {
    return (
        <table className="w-full text-sm">
            <caption className="sr-only">
                Rules that copying would change on the target
            </caption>
            <thead>
                <tr className="text-muted-foreground text-left text-xs">
                    <th scope="col" className="py-1 font-medium">
                        Rule
                    </th>
                    <th scope="col" className="py-1 font-medium">
                        Now
                    </th>
                    <th scope="col" className="py-1 font-medium">
                        Copied
                    </th>
                </tr>
            </thead>
            <tbody>
                {rows.map((row) => (
                    <tr key={row.key} className="border-border/60 border-t">
                        <th scope="row" className="py-1 pr-2 text-left font-normal">
                            {row.label}
                        </th>
                        <td className="text-muted-foreground py-1 pr-2 tabular-nums">
                            {row.base}
                        </td>
                        <td className="text-[var(--accent-text)] py-1 font-medium tabular-nums">
                            {row.target}
                        </td>
                    </tr>
                ))}
            </tbody>
        </table>
    )
}
