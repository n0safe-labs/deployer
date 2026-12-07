'use client'

import type { SettingSecret, SettingSecretNode } from '@deployer/bff-contracts'
import {
    Button,
    DataTable,
    EmptyState,
    MonoId,
    Panel,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

const STATUS = {
    current: { tone: 'live', word: 'Up to date' },
    stale: { tone: 'fault', word: 'Differs' },
    missing: { tone: 'idle', word: 'None held' },
    unreachable: { tone: 'fault', word: 'Not reached' },
} as const satisfies Record<
    SettingSecretNode['status'],
    { tone: 'live' | 'fault' | 'idle'; word: string }
>

const TITLE = { mesh: 'Mesh secret', platform: 'Platform secret' } as const

/** The sentence under a secret's title: what it is for and what reads it. */
export function secretDescription(secret: SettingSecret): string {
    const purpose =
        secret.purpose === '' ? 'Purpose not reported.' : secret.purpose
    return secret.consumers.length === 0
        ? purpose
        : `${purpose} Read by ${secret.consumers.join(', ')}.`
}

/**
 * One secret across the fleet: which node holds which generation, by fingerprint, with the nodes
 * that differ listed first. A node that did not answer is named, not counted as up to date.
 */
export function SecretPanel({
    secret,
    onRetire,
}: {
    secret: SettingSecret
    /** Only the platform secret rotates, so only it can retire an earlier generation. */
    onRetire: ((generation: number) => void) | null
}) {
    return (
        <Panel
            title={TITLE[secret.id]}
            meta={
                secret.currentGeneration === null
                    ? undefined
                    : `Generation ${String(secret.currentGeneration)}`
            }
            description={secretDescription(secret)}
            actions={
                <StatusMark
                    tone={secret.behind === 0 ? 'live' : 'fault'}
                    word={
                        secret.behind === 0
                            ? 'All nodes agree'
                            : `${String(secret.behind)} to check`
                    }
                />
            }
        >
            {onRetire !== null && secret.earlierGenerations.length > 0 ? (
                <div className="border-border flex flex-wrap items-center gap-2 border-b px-4 py-3">
                    <span className="text-muted-foreground">
                        Still accepted:
                    </span>
                    {secret.earlierGenerations.map((generation) => (
                        <Button
                            key={generation}
                            size="sm"
                            onClick={() => {
                                onRetire(generation)
                            }}
                        >
                            {`Retire generation ${String(generation)}`}
                        </Button>
                    ))}
                </div>
            ) : null}
            <DataTable
                caption={`Nodes holding the ${secret.id} secret`}
                rows={secret.nodes}
                getRowId={(row) => row.nodeId}
                columns={[
                    {
                        id: 'node',
                        header: 'Node',
                        primary: true,
                        cell: (row) => <MonoId value={row.nodeId} short />,
                    },
                    {
                        id: 'status',
                        header: 'State',
                        cell: (row) => (
                            <StatusMark
                                tone={STATUS[row.status].tone}
                                word={STATUS[row.status].word}
                            />
                        ),
                    },
                    {
                        id: 'generation',
                        header: 'Generation',
                        hideBelow: 'sm',
                        align: 'end',
                        cell: (row) =>
                            row.generation === null
                                ? '—'
                                : String(row.generation),
                    },
                    {
                        id: 'fingerprint',
                        header: 'Fingerprint',
                        hideBelow: 'md',
                        cell: (row) =>
                            row.fingerprint === null ? (
                                '—'
                            ) : (
                                <MonoId value={row.fingerprint} short={16} />
                            ),
                    },
                    {
                        id: 'adopted',
                        header: 'Adopted',
                        hideBelow: 'lg',
                        align: 'end',
                        cell: (row) => <Time value={row.adoptedAt} />,
                    },
                ]}
                empty={
                    <EmptyState
                        title="No node reported this secret"
                        hint="Each node creates its secrets on first boot, so a node that joined moments ago may not have reported yet."
                    />
                }
                maxHeight="none"
            />
        </Panel>
    )
}
