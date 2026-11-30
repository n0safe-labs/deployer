'use client'

import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Textarea } from '@n0safe-labs/ui/components/shadcn/textarea'

import { Form, FormField, FormSheet } from '@/components/forms'

import type { ProjectEnvironment } from '../_utils/environments-model'

export interface EnvironmentFormValues {
    name: string
    kind: ProjectEnvironment['kind']
    description: string
}

const KINDS = [
    {
        value: 'stable',
        label: 'Stable',
        hint: 'Long-lived: production, staging, qa.',
    },
    {
        value: 'preview',
        label: 'Preview',
        hint: 'One per branch or pull request, torn down after it merges.',
    },
    {
        value: 'ephemeral',
        label: 'Ephemeral',
        hint: 'Short-lived test lane that expires.',
    },
] as const

/** Pure validation, shown beside the field rather than as a toast. */
export function validateEnvironmentName(name: string): string | null {
    const trimmed = name.trim()
    if (trimmed.length === 0) return 'Give the environment a name.'
    if (trimmed.length > 100) return 'Use at most 100 characters.'
    return null
}

/**
 * Create or clone an environment. Both are a name, a kind and (on create) a
 * description; everything else is edited on the environment's own route
 * (`wave-3/REWORK §4.9`). Mount only while open so fields reset.
 */
export function EnvironmentFormSheet({
    mode,
    initial,
    pending,
    error = null,
    onSubmit,
    onClose,
}: {
    mode: 'create' | 'clone'
    initial: EnvironmentFormValues
    pending: boolean
    error?: string | null
    onSubmit: (values: EnvironmentFormValues) => void
    onClose: () => void
}) {
    const [name, setName] = useState(initial.name)
    const [kind, setKind] = useState<ProjectEnvironment['kind']>(initial.kind)
    const [description, setDescription] = useState(initial.description)
    const cloning = mode === 'clone'

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={cloning ? 'Clone environment' : 'New environment'}
            description={
                cloning
                    ? 'Copies the rules, deployment strategy and replicas of the source. Services, variables and pause state are not copied.'
                    : 'An environment is a deploy target with its own rules. You choose which services run in it afterwards.'
            }
            pending={pending}
        >
            <Form
                onSubmit={() => {
                    if (validateEnvironmentName(name) !== null) return
                    onSubmit({
                        name: name.trim(),
                        kind,
                        description: description.trim(),
                    })
                }}
                pending={pending}
                className="space-y-4"
            >
                <FormField
                    label="Name"
                    hint="Any name: production, qa, feat-billing. Up to 100 characters."
                    required
                    validate={validateEnvironmentName}
                >
                    <Input
                        value={name}
                        autoFocus
                        autoComplete="off"
                        placeholder="production"
                        onChange={(event) => {
                            setName(event.target.value)
                        }}
                    />
                </FormField>
                <FormField
                    label="Kind"
                    hint={
                        KINDS.find((entry) => entry.value === kind)?.hint ??
                        undefined
                    }
                    required
                >
                    <Select
                        value={kind}
                        onValueChange={(value) => {
                            const next = KINDS.find(
                                (entry) => entry.value === value
                            )
                            if (next) setKind(next.value)
                        }}
                    >
                        <SelectTrigger className="w-full">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {KINDS.map((entry) => (
                                <SelectItem key={entry.value} value={entry.value}>
                                    {entry.label}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </FormField>
                {cloning ? null : (
                    <FormField
                        label={
                            <>
                                Description{' '}
                                <span className="text-muted-foreground font-normal">
                                    (optional)
                                </span>
                            </>
                        }
                        hint="One line on what this environment is for."
                    >
                        <Textarea
                            value={description}
                            rows={3}
                            placeholder="Where release candidates are verified"
                            onChange={(event) => {
                                setDescription(event.target.value)
                            }}
                        />
                    </FormField>
                )}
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
                    <Button type="submit" disabled={pending}>
                        {pending
                            ? cloning
                                ? 'Cloning…'
                                : 'Creating…'
                            : cloning
                              ? 'Clone environment'
                              : 'Create environment'}
                    </Button>
                </div>
            </Form>
        </FormSheet>
    )
}
