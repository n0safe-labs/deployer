'use client'

import { useState } from 'react'

import type { NetworkLaneRecord } from '@deployer/bff-contracts'
import {
    Button,
    DataTable,
    EmptyState,
    Field,
    FormSheet,
    InlineAlert,
    MonoId,
    NotChecked,
    Panel,
    ReadError,
    Select,
    StatusMark,
    errorMessage,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { Network } from '@/routes'

import {
    useAdoptLaneRecord,
    useNetworkDnsProviders,
    useNetworkDnsRecordCheck,
    useNetworkDnsZones,
    useNetworkOverview,
} from '../hooks'
import { planAdoption } from '../core/records'
import { recordMark } from '../core/words'

/**
 * The record sets the lanes need, read only: the reconciler writes them through the account that
 * owns each zone. A record no account could write is listed with exactly what to create, and can
 * be adopted into a zone here, after reading what that name answers now.
 */
export function LaneRecordsPanel() {
    const query = useNetworkOverview()
    const data = query.data
    const [adopting, setAdopting] = useState<NetworkLaneRecord | null>(null)

    return (
        <Panel
            title="Records the lanes need"
            description="Planned from the enabled lanes."
        >
            <DataTable<NetworkLaneRecord>
                caption="DNS records the enabled lanes need"
                rows={data?.laneRecords ?? []}
                getRowId={(record) =>
                    `${record.lane}:${record.name}:${record.type}`
                }
                maxHeight="none"
                minWidth={680}
                columns={[
                    {
                        id: 'name',
                        header: 'Name',
                        primary: true,
                        cell: (record) => (
                            <MonoId value={record.name} label="record name" />
                        ),
                    },
                    {
                        id: 'lane',
                        header: 'Lane',
                        hideBelow: 'sm',
                        cell: (record) =>
                            record.lane === 'public' ? 'Public' : 'Private',
                    },
                    {
                        id: 'type',
                        header: 'Type',
                        cell: (record) => record.type,
                    },
                    {
                        id: 'contents',
                        header: 'Value',
                        cell: (record) => (
                            <span className="break-all">
                                {record.contents.join(', ')}
                            </span>
                        ),
                    },
                    {
                        id: 'status',
                        header: 'State',
                        cell: (record) => {
                            const mark = recordMark(record.status)
                            return (
                                <span className="space-y-0.5">
                                    <StatusMark
                                        tone={mark.tone}
                                        word={mark.word}
                                    />
                                    {record.detail === null ? null : (
                                        <span className="text-muted-foreground block text-sm">
                                            {record.detail}
                                        </span>
                                    )}
                                </span>
                            )
                        },
                    },
                ]}
                rowActions={(record) =>
                    record.status === 'synced'
                        ? []
                        : [
                              {
                                  label: 'Adopt into a zone',
                                  onSelect: () => {
                                      setAdopting(record)
                                  },
                              },
                          ]
                }
                rowActionsLabel={(record) => `Actions for ${record.name}`}
                loading={query.isPending}
                error={
                    query.isError && data === undefined ? (
                        <ReadError
                            what="the records the lanes need"
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                notChecked={
                    data?.notChecked.includes('ingress') ? (
                        <NotChecked
                            sources={['the lanes']}
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="The current lanes need no record"
                        hint="Only the local lane answers, and *.localhost resolves to loopback without a record. A private or public lane adds the records it needs."
                        action={
                            <Button asChild variant="primary">
                                <AppLink href={Network()}>
                                    Configure a lane
                                </AppLink>
                            </Button>
                        }
                    />
                }
            />
            {adopting === null ? null : (
                <AdoptSheet
                    planned={adopting}
                    onClose={() => {
                        setAdopting(null)
                    }}
                />
            )}
        </Panel>
    )
}

function AdoptSheet({
    planned,
    onClose,
}: {
    planned: NetworkLaneRecord
    onClose: () => void
}) {
    const accounts = useNetworkDnsProviders()
    const [providerId, setProviderId] = useState('')
    const [zoneId, setZoneId] = useState('')
    const zones = useNetworkDnsZones(providerId)
    const check = useNetworkDnsRecordCheck(
        {
            providerId,
            zoneId,
            recordName: planned.name,
            recordType: planned.type,
        },
        providerId !== '' && zoneId !== ''
    )
    const adopt = useAdoptLaneRecord()

    const browsable = (accounts.data?.providers ?? []).filter(
        (account) => account.zoneBrowsable && account.isActive
    )
    const zone = zones.data?.zones.find((entry) => entry.id === zoneId)
    const checked = check.data
    const plan =
        checked?.notChecked.length === 0
            ? planAdoption(planned, checked.records)
            : null
    const creates =
        plan?.steps.filter((step) => step.kind === 'create').length ?? 0
    const updates = (plan?.steps.length ?? 0) - creates

    return (
        <FormSheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title={`Adopt ${planned.name}`}
            description="Read what the zone answers for this name first, then write the planned value."
            submitLabel={
                plan?.mode === 'conflict'
                    ? 'Replace with the planned value'
                    : 'Create the record'
            }
            submitDisabled={
                plan === null || plan.mode === 'match' || zone === undefined
            }
            pending={adopt.pending}
            onSubmit={(event) => {
                event.preventDefault()
                if (plan === null || zone === undefined) return
                adopt.mutate(
                    { providerId, zoneId, steps: plan.steps },
                    { onSuccess: onClose }
                )
            }}
            error={adopt.error ? errorMessage(adopt.error) : undefined}
        >
            <p className="text-sm">
                Planned: {planned.type}{' '}
                <MonoId value={planned.name} label="record name" /> pointing at{' '}
                <span className="break-all">{planned.contents.join(', ')}</span>
            </p>
            <Field label="DNS account" required>
                <Select
                    value={providerId}
                    onValueChange={(next) => {
                        setProviderId(next)
                        setZoneId('')
                    }}
                    options={browsable.map((account) => ({
                        value: account.id,
                        label: account.name,
                    }))}
                    placeholder={
                        browsable.length === 0
                            ? 'No account has a zone browser'
                            : 'Choose an account'
                    }
                    disabled={browsable.length === 0}
                />
            </Field>
            <Field label="Zone" required>
                <Select
                    value={zoneId}
                    onValueChange={setZoneId}
                    options={(zones.data?.zones ?? []).map((entry) => ({
                        value: entry.id,
                        label: entry.name,
                    }))}
                    placeholder={
                        providerId === ''
                            ? 'Choose an account first'
                            : 'Choose a zone'
                    }
                    disabled={providerId === '' || zones.isPending}
                />
            </Field>
            {providerId !== '' && zoneId !== '' ? (
                check.isPending ? (
                    <p className="text-muted-foreground text-sm" role="status">
                        Reading what {planned.name} answers
                    </p>
                ) : check.isError || checked?.notChecked.length ? (
                    <InlineAlert
                        tone="warn"
                        title="Not checked"
                        action={
                            <Button
                                size="sm"
                                onClick={() => void check.refetch()}
                            >
                                Check again
                            </Button>
                        }
                    >
                        {checked?.detail ??
                            'The zone could not be read, so nothing will be written.'}
                    </InlineAlert>
                ) : plan === null ? null : plan.mode === 'match' ? (
                    <InlineAlert tone="info" title="Already adopted">
                        The zone already answers this name with the planned
                        value. Nothing to write.
                    </InlineAlert>
                ) : (
                    <div className="space-y-2 text-sm">
                        {plan.mode === 'conflict' ? (
                            <InlineAlert
                                tone="warn"
                                title="The name answers something else"
                            >
                                {plan.kept.length === 0
                                    ? 'Replacing edits the existing record in place.'
                                    : `Left as they are: ${plan.kept.map((record) => `${record.type} ${record.content}`).join(', ')}.`}{' '}
                                Choose Cancel to keep what is there.
                            </InlineAlert>
                        ) : null}
                        <p>
                            This writes {String(creates)} new{' '}
                            {creates === 1 ? 'record' : 'records'} and edits{' '}
                            {String(updates)} in place, in{' '}
                            {zone?.name ?? 'the zone'}.
                        </p>
                    </div>
                )
            ) : null}
        </FormSheet>
    )
}
