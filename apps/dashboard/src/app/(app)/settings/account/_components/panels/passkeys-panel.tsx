'use client'

import { Plus } from 'lucide-react'
import { useState } from 'react'

import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Field,
    FormSheet,
    Panel,
    ReadError,
    Time,
    TextInput,
    errorMessage,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    useAddPasskey,
    useDeletePasskey,
    usePasskeys,
    type PasskeyRow,
} from '@/domains/settings/hooks'

function AddPasskeySheet({
    open,
    onOpenChange,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const add = useAddPasskey()
    const form = useFormState({ initial: { name: '' } })

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) form.reset()
                onOpenChange(next)
            }}
            title="Add a passkey"
            description="Your browser asks you to confirm with your device, such as a fingerprint, a face or a security key."
            submitLabel="Add passkey"
            pending={add.pending}
            onSubmit={form.submit((values) => {
                add.mutate(values.name.trim(), {
                    onSuccess: () => {
                        form.reset()
                        onOpenChange(false)
                    },
                })
            })}
            error={add.error ? errorMessage(add.error) : undefined}
        >
            <Field
                label="Name"
                hint="Helps you tell your passkeys apart, such as Work laptop."
                optional
            >
                <TextInput
                    {...form.bind('name')}
                    autoComplete="off"
                    maxLength={64}
                />
            </Field>
        </FormSheet>
    )
}

/** The passkeys that can sign in to this account and unlock critical actions. */
export function PasskeysPanel({ readOnly = false }: { readOnly?: boolean }) {
    const query = usePasskeys()
    const remove = useDeletePasskey()
    const [adding, setAdding] = useState(false)
    const [target, setTarget] = useState<PasskeyRow | null>(null)
    const rows = query.data ?? []

    return (
        <Panel
            title="Passkeys"
            meta={query.data ? String(rows.length) : undefined}
            description="Sign in without a password, and prove it is you before critical actions."
            actions={
                <Button
                    size="sm"
                    variant="primary"
                    iconStart={<Plus aria-hidden className="size-4" />}
                    disabled={readOnly}
                    onClick={() => {
                        setAdding(true)
                    }}
                >
                    Add passkey
                </Button>
            }
        >
            <DataTable
                caption="Passkeys on this account"
                rows={rows}
                getRowId={(row) => row.id}
                columns={[
                    {
                        id: 'name',
                        header: 'Name',
                        primary: true,
                        cell: (row) => row.name ?? 'Unnamed passkey',
                    },
                    {
                        id: 'kind',
                        header: 'Kind',
                        hideBelow: 'sm',
                        cell: (row) => (
                            <Badge>{row.deviceType ?? 'Unknown'}</Badge>
                        ),
                    },
                    {
                        id: 'synced',
                        header: 'Synced',
                        hideBelow: 'md',
                        cell: (row) =>
                            row.backedUp === true
                                ? 'Backed up across devices'
                                : 'This device only',
                    },
                    {
                        id: 'added',
                        header: 'Added',
                        align: 'end',
                        cell: (row) => <Time value={row.createdAt} />,
                    },
                ]}
                loading={query.isPending}
                error={
                    query.isError && !query.data ? (
                        <ReadError
                            what="your passkeys"
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No passkeys yet"
                        hint="A passkey lets you sign in without a password and unlocks critical actions such as rotating a secret."
                        action={
                            <Button
                                variant="primary"
                                disabled={readOnly}
                                onClick={() => {
                                    setAdding(true)
                                }}
                            >
                                Add passkey
                            </Button>
                        }
                    />
                }
                rowActions={(row) =>
                    readOnly
                        ? []
                        : [
                              {
                                  label: 'Remove passkey',
                                  tone: 'danger',
                                  onSelect: () => {
                                      setTarget(row)
                                  },
                              },
                          ]
                }
                rowActionsLabel={(row) =>
                    `Actions for ${row.name ?? 'passkey'}`
                }
                maxHeight="none"
            />

            <AddPasskeySheet open={adding} onOpenChange={setAdding} />

            <ConfirmDialog
                open={target !== null}
                onOpenChange={(open) => {
                    if (!open) setTarget(null)
                }}
                title={`Remove passkey ${target?.name ?? 'Unnamed passkey'}?`}
                consequence="This device can no longer sign in or unlock critical actions for your account. If it is your last passkey, you cannot unlock critical actions until you add another."
                confirmLabel="Remove passkey"
                pending={remove.pending}
                onConfirm={() =>
                    target ? remove.mutateAsync(target.id) : undefined
                }
            />
        </Panel>
    )
}
