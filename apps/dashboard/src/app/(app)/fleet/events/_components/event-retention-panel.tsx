'use client'

import { useEffect, useState } from 'react'

import {
    Button,
    errorMessage,
    Field,
    InlineAlert,
    Panel,
    ReadError,
    Skeleton,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import {
    useFleetEventRetention,
    useUpdateEventRetention,
} from '@/domains/fleet/hooks/ops-hooks'
import {
    eventRetentionError,
    parseEventRetentionDays,
} from '@/domains/fleet/models/image-scan-ops-model'

/** The fleet-wide event log retention policy the runtime's hourly prune reads. */
export function EventRetentionPanel() {
    const query = useFleetEventRetention()
    const update = useUpdateEventRetention()
    const policy = query.data
    const [draft, setDraft] = useState('7')

    useEffect(() => {
        if (policy !== undefined) setDraft(String(policy.retentionDays))
    }, [policy])

    const parsed = parseEventRetentionDays(draft)
    const error = draft.trim() === '' ? undefined : eventRetentionError(draft)
    const unchanged = policy !== undefined && parsed === policy.retentionDays
    const disabled = parsed === null || unchanged || update.pending

    return (
        <Panel
            title="Event retention"
            description="The runtime prunes persisted engine events hourly using this fleet policy."
            meta={
                policy === undefined ? undefined : (
                    <span>
                        {policy.retentionDays}{' '}
                        {policy.retentionDays === 1 ? 'day' : 'days'}
                    </span>
                )
            }
        >
            {query.isPending ? (
                <div className="p-4" aria-busy="true">
                    <Skeleton className="h-20 w-full" />
                </div>
            ) : query.isError && policy === undefined ? (
                <ReadError
                    what="the event retention policy"
                    onRetry={() => void query.refetch()}
                />
            ) : policy === undefined ? null : (
                <div className="space-y-4 p-4">
                    <div className="text-muted-foreground flex flex-wrap gap-x-6 gap-y-1 text-sm">
                        <span>
                            Updated{' '}
                            {policy.updatedAt === null ? (
                                'never (default policy)'
                            ) : (
                                <Time value={policy.updatedAt} />
                            )}
                        </span>
                        <span>
                            Updated by {policy.updatedBy ?? 'not recorded'}
                        </span>
                        <span>
                            Default: {policy.defaults.retentionDays} days
                        </span>
                    </div>
                    <form
                        className="flex flex-wrap items-end gap-3"
                        onSubmit={(event) => {
                            event.preventDefault()
                            if (disabled || parsed === null) return
                            update.mutate(parsed)
                        }}
                    >
                        <Field
                            label="Retention (days)"
                            hint="1 to 365 days. Events older than this are pruned hourly."
                            error={error}
                            className="w-full max-w-xs"
                        >
                            <TextInput
                                inputMode="numeric"
                                value={draft}
                                onChange={(event) => {
                                    setDraft(event.target.value)
                                }}
                                autoComplete="off"
                            />
                        </Field>
                        <Button
                            type="submit"
                            variant="primary"
                            loading={update.pending}
                            disabled={disabled}
                        >
                            Save retention
                        </Button>
                    </form>
                    {update.isError ? (
                        <InlineAlert
                            tone="danger"
                            title="Retention was not saved"
                        >
                            <p>{errorMessage(update.error)}</p>
                        </InlineAlert>
                    ) : null}
                </div>
            )}
        </Panel>
    )
}
