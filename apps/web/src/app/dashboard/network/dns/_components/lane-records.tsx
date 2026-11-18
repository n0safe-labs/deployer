'use client'

import { useState } from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import type { IngressState } from '@deployer/fleet-contracts/modules/reachability/index'

import { EmptyState } from '@/components/dashboard'
import { DataTableShell } from '@/components/data-table/DataTableShell'
import {
    useCloudflareCheckRecord,
    useCloudflareZones,
} from '@/domains/dns-providers/hooks'
import { AuthDashboardNetwork } from '@/routes'

import { CopyButton } from '../../_components/copy-button'
import { LANE_COPY } from '../../_components/network-copy'

import { AdoptRecordPanel, type AdoptedAnswers } from './adopt-record'
import { RecordStateWord, type RecordState } from './record-state'

type LaneRecord = IngressState['dns'][number]

const STATE: Record<LaneRecord['status'], RecordState> = {
    synced: 'synced',
    manual: 'manual',
    error: 'failed',
}

function messageOf(error: unknown): string {
    return error instanceof Error && error.message
        ? error.message
        : 'The zone could not be read.'
}

/**
 * The record sets the lanes planned, read-only: the reconciler writes them
 * through the account that owns each zone, so this table is evidence, not a
 * writer. `manual` carries the exact record to create; `failed` carries the
 * provider's message.
 *
 * The one exception is adoption: when a zone is selected (`?provider=&zone=`)
 * and the operator may write, a record the reconciler could not converge can be
 * adopted here — with the zone's current answers read first, so an existing
 * value is Keep-or-Replace rather than an overwrite (`wave-3/16` §4 #4).
 */
export function LaneRecords({
    records,
    isLoading,
    isFetching,
    error,
    onRetry,
    adopt,
}: {
    records: readonly LaneRecord[]
    isLoading: boolean
    isFetching?: boolean
    error: unknown
    onRetry: () => void
    adopt?: {
        providerId: string
        zoneId: string
        canWrite: boolean
        /** The zone changed: re-read the lane records. */
        onDone: () => void
    }
}) {
    const check = useCloudflareCheckRecord()
    const zones = useCloudflareZones(adopt?.providerId ?? undefined)
    const [adopting, setAdopting] = useState<string | null>(null)
    const [checked, setChecked] = useState<AdoptedAnswers | null>(null)
    const [checkError, setCheckError] = useState<string | null>(null)

    const zone =
        adopt === undefined
            ? undefined
            : zones.data?.zones.find((entry) => entry.id === adopt.zoneId)

    function keyOf(record: LaneRecord): string {
        return `${record.lane}:${record.name}`
    }

    function checkAgain(record: LaneRecord) {
        if (adopt === undefined) return
        setChecked(null)
        setCheckError(null)
        check.mutate(
            {
                params: { providerId: adopt.providerId, zoneId: adopt.zoneId },
                query: { recordName: record.name, recordType: record.type },
            },
            {
                onSuccess: (answer) => {
                    setChecked(answer)
                },
                onError: (cause) => {
                    setCheckError(messageOf(cause))
                },
            }
        )
    }

    function toggle(record: LaneRecord) {
        const key = keyOf(record)
        if (adopting === key) {
            setAdopting(null)
            setChecked(null)
            setCheckError(null)
            return
        }
        setAdopting(key)
        setChecked(null)
        setCheckError(null)
        checkAgain(record)
    }

    return (
        <DataTableShell
            label="Lane records"
            caption="The DNS records the enabled lanes need, as last reported"
            rows={records}
            rowKey={keyOf}
            mobileFamily="B"
            isLoading={isLoading}
            isFetching={isFetching}
            error={error}
            onRetry={onRetry}
            empty={
                <EmptyState
                    title="No record is needed by the current lanes"
                    reason="Only the local lane answers, and *.localhost resolves to loopback without a record. A private or public lane adds the records it needs."
                    action={{
                        label: 'Configure a lane',
                        href: AuthDashboardNetwork(),
                    }}
                />
            }
            rowActionsHeader={
                !adopt?.canWrite ? undefined : 'Action'
            }
            rowActions={
                !adopt?.canWrite
                    ? undefined
                    : (record) => {
                          if (record.status === 'synced') return null
                          if (zone === undefined) {
                              return (
                                  <span className="text-muted-foreground text-xs">
                                      Choose a zone in Zones to adopt this
                                      record
                                  </span>
                              )
                          }
                          return (
                              <Button
                                  size="sm"
                                  variant="ghost"
                                  aria-expanded={adopting === keyOf(record)}
                                  disabled={check.isPending}
                                  onClick={() => {
                                      toggle(record)
                                  }}
                              >
                                  Adopt…
                              </Button>
                          )
                      }
            }
            subRow={(record) =>
                adopt === undefined ||
                !adopt.canWrite ||
                zone === undefined ||
                adopting !== keyOf(record) ? null : (
                    <AdoptRecordPanel
                        providerId={adopt.providerId}
                        zoneId={adopt.zoneId}
                        zoneName={zone.name}
                        planned={{
                            name: record.name,
                            type: record.type,
                            contents: record.contents,
                        }}
                        checked={checked}
                        checkError={checkError}
                        checking={check.isPending}
                        onClose={() => {
                            setAdopting(null)
                            setChecked(null)
                        }}
                        onRetry={() => {
                            checkAgain(record)
                        }}
                        onDone={adopt.onDone}
                    />
                )
            }
            columns={[
                {
                    id: 'record',
                    header: 'Record',
                    priority: 1,
                    cell: (record) => (
                        <span className="inline-flex items-center gap-2">
                            <span className="text-muted-foreground font-mono text-xs">
                                {record.type}
                            </span>
                            <code className="font-mono text-xs">
                                {record.name}
                            </code>
                            <CopyButton
                                value={record.name}
                                label={`Copy ${record.name}`}
                            />
                        </span>
                    ),
                },
                {
                    id: 'lane',
                    header: 'Lane',
                    priority: 2,
                    cell: (record) => (
                        <Badge variant="outline">
                            {LANE_COPY[record.lane].label}
                        </Badge>
                    ),
                },
                {
                    id: 'content',
                    header: 'Points to',
                    priority: 3,
                    cell: (record) => (
                        <span className="flex flex-wrap gap-1">
                            {record.contents.map((content) => (
                                <span
                                    key={content}
                                    className="inline-flex items-center gap-1"
                                >
                                    <code className="bg-muted rounded px-1.5 py-0.5 font-mono text-xs">
                                        {content}
                                    </code>
                                    <CopyButton
                                        value={content}
                                        label={`Copy ${content}`}
                                    />
                                </span>
                            ))}
                        </span>
                    ),
                },
                {
                    id: 'state',
                    header: 'State',
                    priority: 4,
                    cell: (record) => (
                        <RecordStateWord
                            state={STATE[record.status]}
                            detail={record.detail}
                        />
                    ),
                },
            ]}
        />
    )
}
