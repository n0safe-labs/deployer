'use client'

import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'

import type {
    ServiceBuildTrigger,
    ServiceBuildTriggerWriteInput,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    EmptyState,
    InlineAlert,
    NotChecked,
    Panel,
} from '@deployer/ui/dashboard'

import {
    useCreateServiceBuildTrigger,
    useDeleteServiceBuildTrigger,
    useUpdateServiceBuildTrigger,
} from '@/domains/service-config/hooks/build-hooks'

import { DeploymentRuleSheet } from './deployment-rule-sheet'

/**
 * The project's deployment rules, as the build screen sees them.
 *
 * The rows are project-owned: a rule created here applies to every service the
 * patterns match, not only this one. The panel says that once, at the top, and
 * every write forwards to the project service, which owns validation and the
 * role check.
 */
export function DeploymentRulesPanel({
    serviceId,
    triggers,
    notChecked,
    denied,
}: {
    serviceId: string
    triggers: ServiceBuildTrigger[]
    notChecked: boolean
    denied: boolean
}) {
    const [sheet, setSheet] = useState<
        | { mode: 'create' }
        | { mode: 'edit'; trigger: ServiceBuildTrigger }
        | null
    >(null)
    const [deleting, setDeleting] = useState<ServiceBuildTrigger | null>(null)
    const create = useCreateServiceBuildTrigger(serviceId)
    const update = useUpdateServiceBuildTrigger(serviceId)
    const remove = useDeleteServiceBuildTrigger(serviceId)

    const submit = (input: ServiceBuildTriggerWriteInput) => {
        if (sheet?.mode === 'edit') {
            update.mutate(
                { triggerId: sheet.trigger.id, patch: input },
                {
                    onSuccess: () => {
                        setSheet(null)
                    },
                }
            )
            return
        }
        create.mutate(input, {
            onSuccess: () => {
                setSheet(null)
            },
        })
    }

    return (
        <Panel
            title="Deployment rules"
            description="The project rules this service's pushes, tags and pull requests are matched against."
            meta={triggers.length === 0 ? undefined : String(triggers.length)}
            actions={
                denied ? undefined : (
                    <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                            create.reset()
                            update.reset()
                            setSheet({ mode: 'create' })
                        }}
                    >
                        <Plus aria-hidden className="size-4" />
                        Add rule
                    </Button>
                )
            }
        >
            {notChecked ? (
                <div className="p-4">
                    <NotChecked sources={['deployment rules']}>
                        The project did not answer, so this list is missing
                        rather than empty.
                    </NotChecked>
                </div>
            ) : denied ? (
                <div className="p-4">
                    <InlineAlert title="Not available to your role">
                        Your role cannot read this project&rsquo;s deployment
                        rules.
                    </InlineAlert>
                </div>
            ) : triggers.length === 0 ? (
                <EmptyState
                    title="No deployment rule"
                    hint="Every push that changes a watched path builds and deploys."
                />
            ) : (
                <>
                    <div className="px-4 pt-4">
                        <InlineAlert
                            tone="info"
                            title="These rules are project-wide"
                        >
                            A rule created or edited here applies to every
                            service in the project that matches it, not only
                            this one.
                        </InlineAlert>
                    </div>
                    <ul className="divide-border divide-y">
                        {triggers.map((trigger) => (
                            <li
                                key={trigger.id}
                                className="flex flex-wrap items-start justify-between gap-3 px-4 py-3"
                            >
                                <span className="min-w-0 space-y-1">
                                    <span className="flex flex-wrap items-center gap-2">
                                        <span className="font-medium">
                                            {trigger.name}
                                        </span>
                                        <Badge>{trigger.action}</Badge>
                                        <Badge>{trigger.event}</Badge>
                                        {trigger.enabled ? null : (
                                            <Badge>Off</Badge>
                                        )}
                                        {trigger.bypassCache ? (
                                            <Badge>No cache</Badge>
                                        ) : null}
                                    </span>
                                    {trigger.description === null ? null : (
                                        <span className="text-muted-foreground block text-sm">
                                            {trigger.description}
                                        </span>
                                    )}
                                    <span className="text-muted-foreground block font-mono text-xs">
                                        {[
                                            trigger.branchPattern === null
                                                ? null
                                                : `branch ${trigger.branchPattern}`,
                                            trigger.tagPattern === null
                                                ? null
                                                : `tag ${trigger.tagPattern}`,
                                            trigger.watchPaths.length === 0
                                                ? null
                                                : `paths ${trigger.watchPaths.join(', ')}`,
                                            trigger.excludePaths.length === 0
                                                ? null
                                                : `exclude ${trigger.excludePaths.join(', ')}`,
                                        ]
                                            .filter(
                                                (entry): entry is string =>
                                                    entry !== null
                                            )
                                            .join(' · ') ||
                                            'No pattern: matches every event of this kind'}
                                    </span>
                                </span>
                                <span className="flex items-center gap-1">
                                    <Button
                                        size="sm"
                                        variant="quiet"
                                        aria-label={`Edit ${trigger.name}`}
                                        onClick={() => {
                                            create.reset()
                                            update.reset()
                                            setSheet({
                                                mode: 'edit',
                                                trigger,
                                            })
                                        }}
                                    >
                                        <Pencil
                                            aria-hidden
                                            className="size-4"
                                        />
                                        Edit
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="quiet"
                                        aria-label={`Delete ${trigger.name}`}
                                        onClick={() => {
                                            setDeleting(trigger)
                                        }}
                                    >
                                        <Trash2
                                            aria-hidden
                                            className="size-4"
                                        />
                                        Delete
                                    </Button>
                                </span>
                            </li>
                        ))}
                    </ul>
                </>
            )}

            {sheet === null ? null : (
                <DeploymentRuleSheet
                    key={
                        sheet.mode === 'edit'
                            ? `edit-${sheet.trigger.id}`
                            : 'create'
                    }
                    open
                    trigger={sheet.mode === 'edit' ? sheet.trigger : null}
                    pending={
                        sheet.mode === 'edit' ? update.pending : create.pending
                    }
                    error={sheet.mode === 'edit' ? update.error : create.error}
                    onOpenChange={(open) => {
                        if (!open) setSheet(null)
                    }}
                    onSubmit={submit}
                />
            )}

            <ConfirmDialog
                open={deleting !== null}
                onOpenChange={(open) => {
                    if (!open) setDeleting(null)
                }}
                title={`Delete ${deleting?.name ?? 'this rule'}?`}
                consequence="The rule is removed from the project. Services it matched fall back to the next matching rule, or to the service's own build settings. This cannot be undone."
                confirmLabel="Delete rule"
                pending={remove.pending}
                onConfirm={() => {
                    if (deleting === null) return
                    remove.mutate(deleting.id, {
                        onSuccess: () => {
                            setDeleting(null)
                        },
                    })
                }}
            />
        </Panel>
    )
}
