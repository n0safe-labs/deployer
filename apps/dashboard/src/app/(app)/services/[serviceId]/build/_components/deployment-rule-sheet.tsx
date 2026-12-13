'use client'

import { useState } from 'react'

import type {
    ServiceBuildTrigger,
    ServiceBuildTriggerWriteInput,
} from '@deployer/bff-contracts'
import {
    Field,
    FormSheet,
    Select,
    Switch,
    Textarea,
    TextInput,
    errorMessage,
} from '@deployer/ui/dashboard'

import { NumberField } from '@/domains/service-config/components/fields'

const EVENT_OPTIONS = [
    {
        value: 'push',
        label: 'Push',
        description: 'A commit lands on a branch.',
    },
    {
        value: 'pull_request',
        label: 'Pull request',
        description: 'A pull/merge request is opened or updated.',
    },
    {
        value: 'tag',
        label: 'Tag',
        description: 'A tag is pushed.',
    },
    {
        value: 'release',
        label: 'Release',
        description: 'A release event published by the provider.',
    },
    {
        value: 'schedule',
        label: 'Schedule',
        description: 'A scheduled trigger fires.',
    },
    {
        value: 'manual',
        label: 'Manual',
        description: 'A person starts the deployment.',
    },
]

const ACTION_OPTIONS = [
    {
        value: 'deploy',
        label: 'Deploy',
        description: 'Build and release the service.',
    },
    {
        value: 'preview',
        label: 'Preview',
        description: 'Deploy a preview environment instead of production.',
    },
    {
        value: 'skip',
        label: 'Skip',
        description: 'Match the event and do nothing. This is the skip rule.',
    },
]

export interface DeploymentRuleDraft {
    name: string
    description: string
    event: 'push' | 'pull_request' | 'tag' | 'release' | 'schedule' | 'manual'
    action: 'deploy' | 'preview' | 'skip'
    enabled: boolean
    priority: number
    branchPattern: string
    tagPattern: string
    watchPaths: string
    excludePaths: string
    requireAllPaths: boolean
    customCondition: string
    bypassCache: boolean
}

export function deploymentRuleDraft(
    trigger: ServiceBuildTrigger | null
): DeploymentRuleDraft {
    return {
        name: trigger?.name ?? '',
        description: trigger?.description ?? '',
        event: trigger?.event ?? 'push',
        action: trigger?.action ?? 'deploy',
        enabled: trigger?.enabled ?? true,
        priority: trigger?.priority ?? 0,
        branchPattern: trigger?.branchPattern ?? '',
        tagPattern: trigger?.tagPattern ?? '',
        watchPaths: (trigger?.watchPaths ?? []).join('\n'),
        excludePaths: (trigger?.excludePaths ?? []).join('\n'),
        requireAllPaths: trigger?.requireAllPaths ?? false,
        customCondition: trigger?.customCondition ?? '',
        bypassCache: trigger?.bypassCache ?? false,
    }
}

function lines(value: string): string[] {
    return value
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
}

function nullable(value: string): string | null {
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
}

export function deploymentRuleWriteInput(
    draft: DeploymentRuleDraft
): ServiceBuildTriggerWriteInput {
    const watchPaths = lines(draft.watchPaths)
    const excludePaths = lines(draft.excludePaths)
    return {
        name: draft.name.trim(),
        description: nullable(draft.description),
        event: draft.event,
        action: draft.action,
        enabled: draft.enabled,
        priority: draft.priority,
        branchPattern: nullable(draft.branchPattern),
        tagPattern: nullable(draft.tagPattern),
        watchPaths,
        excludePaths,
        requireAllPaths: draft.requireAllPaths,
        customCondition: nullable(draft.customCondition),
        bypassCache: draft.bypassCache,
    }
}

export function DeploymentRuleSheet({
    open,
    trigger,
    pending,
    error,
    onOpenChange,
    onSubmit,
}: {
    open: boolean
    /** Null creates a rule; a row edits it. */
    trigger: ServiceBuildTrigger | null
    pending: boolean
    error: unknown
    onOpenChange: (open: boolean) => void
    onSubmit: (input: ServiceBuildTriggerWriteInput) => void
}) {
    const [draft, setDraft] = useState<DeploymentRuleDraft>(() =>
        deploymentRuleDraft(trigger)
    )
    const update = (patch: Partial<DeploymentRuleDraft>) => {
        setDraft((current) => ({ ...current, ...patch }))
    }
    const editing = trigger !== null
    const name = draft.name.trim()

    return (
        <FormSheet
            open={open}
            onOpenChange={onOpenChange}
            title={editing ? `Edit ${trigger.name}` : 'New deployment rule'}
            description={
                editing
                    ? 'The rule belongs to the project, so a change applies to every service that matches it.'
                    : 'The rule belongs to the project. It decides what a push, tag or pull request does for every service it matches.'
            }
            submitLabel={editing ? 'Save rule' : 'Create rule'}
            pending={pending}
            submitDisabled={name === ''}
            onSubmit={(event) => {
                event.preventDefault()
                if (name === '') return
                onSubmit(deploymentRuleWriteInput(draft))
            }}
            error={error === undefined ? undefined : errorMessage(error)}
        >
            <div className="space-y-4">
                <Field label="Name" required>
                    <TextInput
                        value={draft.name}
                        autoComplete="off"
                        placeholder="Deploy main"
                        onChange={(event) => {
                            update({ name: event.target.value })
                        }}
                    />
                </Field>
                <Field label="Description" optional>
                    <TextInput
                        value={draft.description}
                        autoComplete="off"
                        placeholder="What this rule is for"
                        onChange={(event) => {
                            update({ description: event.target.value })
                        }}
                    />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Event" hint="What triggers the rule.">
                        <Select
                            value={draft.event}
                            options={EVENT_OPTIONS}
                            onValueChange={(next) => {
                                update({
                                    event: next as DeploymentRuleDraft['event'],
                                })
                            }}
                        />
                    </Field>
                    <Field
                        label="Action"
                        hint="Deploy, preview or explicitly skip."
                    >
                        <Select
                            value={draft.action}
                            options={ACTION_OPTIONS}
                            onValueChange={(next) => {
                                update({
                                    action: next as DeploymentRuleDraft['action'],
                                })
                            }}
                        />
                    </Field>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Branch pattern"
                        optional
                        hint="A glob such as main or release/*."
                    >
                        <TextInput
                            value={draft.branchPattern}
                            mono
                            autoComplete="off"
                            placeholder="main"
                            onChange={(event) => {
                                update({ branchPattern: event.target.value })
                            }}
                        />
                    </Field>
                    <Field
                        label="Tag pattern"
                        optional
                        hint="A glob such as v*."
                    >
                        <TextInput
                            value={draft.tagPattern}
                            mono
                            autoComplete="off"
                            placeholder="v*"
                            onChange={(event) => {
                                update({ tagPattern: event.target.value })
                            }}
                        />
                    </Field>
                </div>
                <Field
                    label="Watch paths"
                    optional
                    hint="One glob per line. Empty means no path restriction."
                >
                    <Textarea
                        rows={3}
                        value={draft.watchPaths}
                        placeholder={'apps/web/**\npackages/ui/**'}
                        onChange={(event) => {
                            update({ watchPaths: event.target.value })
                        }}
                    />
                </Field>
                <Field
                    label="Exclude paths"
                    optional
                    hint="One glob per line. A matching change never triggers the rule."
                >
                    <Textarea
                        rows={2}
                        value={draft.excludePaths}
                        placeholder={'docs/**'}
                        onChange={(event) => {
                            update({ excludePaths: event.target.value })
                        }}
                    />
                </Field>
                <Switch
                    checked={draft.requireAllPaths}
                    onCheckedChange={(requireAllPaths) => {
                        update({ requireAllPaths })
                    }}
                    label="Every watch path must match"
                    description="Off: any one include glob is enough. On: all of them must match."
                />
                <Field
                    label="Custom condition"
                    optional
                    hint="The provider-neutral expression the project rule evaluates. Leave empty when the patterns above are enough."
                >
                    <Textarea
                        rows={2}
                        value={draft.customCondition}
                        mono
                        spellCheck={false}
                        onChange={(event) => {
                            update({ customCondition: event.target.value })
                        }}
                    />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Priority"
                        hint="Higher numbers are evaluated first."
                    >
                        <NumberField
                            integer
                            allowEmpty
                            value={draft.priority}
                            onValueChange={(priority) => {
                                update({ priority: priority ?? 0 })
                            }}
                        />
                    </Field>
                    <div className="space-y-3 pt-6">
                        <Switch
                            checked={draft.enabled}
                            onCheckedChange={(enabled) => {
                                update({ enabled })
                            }}
                            label="Rule is active"
                            description="An inactive rule stays saved but matches nothing."
                        />
                        <Switch
                            checked={draft.bypassCache}
                            onCheckedChange={(bypassCache) => {
                                update({ bypassCache })
                            }}
                            label="Bypass the build cache"
                            description="The next matching build starts from a cold cache."
                        />
                    </div>
                </div>
            </div>
        </FormSheet>
    )
}
