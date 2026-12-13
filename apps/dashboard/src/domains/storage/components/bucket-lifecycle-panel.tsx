'use client'

import { CalendarClock, Trash2 } from 'lucide-react'
import { useState } from 'react'

import type { ServicesStorageBucketView } from '@deployer/bff-contracts'
import {
    Button,
    ConfirmDialog,
    Field,
    InlineAlert,
    KeyValueList,
    Panel,
    TextInput,
    Time,
    errorMessage,
} from '@deployer/ui/dashboard'

import {
    useDeleteStorageBucketLifecycle,
    usePutStorageBucketLifecycle,
} from '../hooks'

/**
 * Retention and lifecycle rules.
 *
 * The runtime writes the real S3 lifecycle configuration and stores the rules
 * only after the backend accepts them. `retentionDays` is the one editable
 * value here; any saved rules are sent back alongside it so a save never
 * silently drops a rule the person cannot see.
 */
export function BucketLifecyclePanel({
    bucket,
}: {
    bucket: ServicesStorageBucketView
}) {
    const put = usePutStorageBucketLifecycle(bucket.id)
    const remove = useDeleteStorageBucketLifecycle(bucket.id)
    const [confirmClear, setConfirmClear] = useState(false)

    return (
        <LifecycleForm
            key={bucket.updatedAt}
            bucket={bucket}
            put={put}
            remove={remove}
            confirmClear={confirmClear}
            setConfirmClear={setConfirmClear}
        />
    )
}

function LifecycleForm({
    bucket,
    put,
    remove,
    confirmClear,
    setConfirmClear,
}: {
    bucket: ServicesStorageBucketView
    put: ReturnType<typeof usePutStorageBucketLifecycle>
    remove: ReturnType<typeof useDeleteStorageBucketLifecycle>
    confirmClear: boolean
    setConfirmClear: (open: boolean) => void
}) {
    const [retentionDays, setRetentionDays] = useState(
        bucket.retentionDays === null ? '' : String(bucket.retentionDays)
    )
    const [localError, setLocalError] = useState<string | null>(null)
    const rules = bucket.lifecycle ?? []

    function save(): void {
        const trimmed = retentionDays.trim()
        const parsed = trimmed === '' ? null : Number.parseInt(trimmed, 10)
        if (
            parsed !== null &&
            (!Number.isInteger(parsed) || parsed < 1 || parsed > 3650)
        ) {
            setLocalError(
                'Retention must be a whole number of days from 1 to 3650.'
            )
            return
        }
        if (parsed === null && rules.length === 0) {
            setLocalError(
                'Enter a retention in days, or clear the configuration instead.'
            )
            return
        }
        setLocalError(null)
        put.mutate({
            retentionDays: parsed,
            rules: rules.map((rule) => ({
                ...(rule.id === undefined ? {} : { id: rule.id }),
                ...(rule.prefix === undefined ? {} : { prefix: rule.prefix }),
                ...(rule.enabled === undefined
                    ? {}
                    : { enabled: rule.enabled }),
                expirationDays: rule.expirationDays,
            })),
        })
    }

    return (
        <Panel
            title="Lifecycle and retention"
            description="The runtime applies the real S3 lifecycle configuration. A rule is recorded only after the object store accepts it."
            padded
            actions={
                <>
                    <Button
                        variant="quiet"
                        size="sm"
                        loading={remove.pending}
                        disabled={
                            bucket.lifecycle === null &&
                            bucket.retentionDays === null
                        }
                        onClick={() => {
                            setConfirmClear(true)
                        }}
                    >
                        <Trash2 aria-hidden />
                        Clear
                    </Button>
                    <Button
                        variant="primary"
                        size="sm"
                        loading={put.pending}
                        onClick={save}
                    >
                        <CalendarClock aria-hidden />
                        Save lifecycle
                    </Button>
                </>
            }
        >
            <div className="space-y-5">
                <KeyValueList
                    items={[
                        {
                            label: 'Retention',
                            value:
                                bucket.retentionDays === null
                                    ? 'No retention rule'
                                    : `${String(bucket.retentionDays)} days`,
                        },
                        {
                            label: 'Rules recorded',
                            value: String(rules.length),
                        },
                        {
                            label: 'Bucket updated',
                            value: <Time value={bucket.updatedAt} />,
                        },
                    ]}
                />

                {put.error !== null && put.error !== undefined ? (
                    <InlineAlert
                        tone="danger"
                        title="Could not save the lifecycle"
                    >
                        {errorMessage(put.error)}
                    </InlineAlert>
                ) : null}

                {remove.error !== null && remove.error !== undefined ? (
                    <InlineAlert
                        tone="danger"
                        title="Could not clear the lifecycle"
                    >
                        {errorMessage(remove.error)}
                    </InlineAlert>
                ) : null}

                <Field
                    label="Retention in days"
                    hint="Objects older than this expire. Leave it empty when the recorded rules carry the retention."
                    error={localError ?? undefined}
                >
                    <TextInput
                        inputMode="numeric"
                        value={retentionDays}
                        placeholder="e.g. 30"
                        onChange={(event) => {
                            setRetentionDays(event.target.value)
                            setLocalError(null)
                        }}
                    />
                </Field>

                {rules.length === 0 ? (
                    <InlineAlert tone="info" title="No lifecycle rule yet">
                        A saved retention becomes an expiration rule. Clearing
                        removes the lifecycle configuration from the backend.
                    </InlineAlert>
                ) : (
                    <div>
                        <h3 className="mb-2 text-sm font-medium">
                            Recorded rules
                        </h3>
                        <ul className="text-muted-foreground space-y-1 text-sm">
                            {rules.map((rule, index) => (
                                <li key={rule.id ?? `${String(index)}`}>
                                    Expire after {String(rule.expirationDays)}{' '}
                                    {rule.expirationDays === 1 ? 'day' : 'days'}
                                    {rule.prefix === undefined
                                        ? ' across the bucket'
                                        : ` under ${rule.prefix}`}
                                    {rule.enabled === false
                                        ? ' (disabled)'
                                        : ''}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
            </div>

            <ConfirmDialog
                open={confirmClear}
                onOpenChange={setConfirmClear}
                title="Clear the lifecycle configuration?"
                consequence="The runtime sends the real DELETE to the object store and clears the recorded rules and retention. Objects are not deleted; the expiry rule stops applying."
                confirmLabel="Clear lifecycle"
                destructive
                pending={remove.pending}
                onConfirm={async () => {
                    await remove.mutateAsync()
                    setConfirmClear(false)
                }}
            />
        </Panel>
    )
}
