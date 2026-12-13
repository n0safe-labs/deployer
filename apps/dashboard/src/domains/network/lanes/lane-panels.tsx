'use client'

import { useState, type SyntheticEvent } from 'react'

import type { NetworkOverview } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    Field,
    InlineAlert,
    KeyValueList,
    MonoId,
    NotChecked,
    Panel,
    StatusMark,
    TextInput,
    Time,
    errorMessage,
    notify,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { Fleet, NetworkProviders } from '@/routes'

import { useCheckHostname, useNetworkPublicIp } from '../hooks'
import { exposureMark, recordMark } from '../core/words'

type Door = NetworkOverview['doors'][number]

/** What the lanes add up to, each answer a word and a shape, and "not checked" when the evidence is missing. */
export function ExposurePanel({ overview }: { overview: NetworkOverview }) {
    const exposure = overview.exposure
    if (exposure === null) return null
    return (
        <Panel title="Exposure" padded>
            <KeyValueList
                items={exposure.rows.map((row) => {
                    const mark = exposureMark(row)
                    return {
                        label: row.label,
                        value: <StatusMark tone={mark.tone} word={mark.word} />,
                    }
                })}
            />
            <p className="text-muted-foreground mt-3 max-w-prose text-sm">
                {exposure.summary}
            </p>
        </Panel>
    )
}

/** The doors the node serving this page reports, with address conflicts marked. */
export function DoorsPanel({ overview }: { overview: NetworkOverview }) {
    const mesh = overview.mesh
    const port = overview.settings?.entryPort
    const unreadable = mesh !== null && !mesh.available
    return (
        <Panel
            title="Doors on this node"
            description={
                port === undefined
                    ? undefined
                    : `Doors bind host port ${String(port)} on the node serving this page.`
            }
        >
            <DataTable<Door>
                caption="Doors on this node"
                rows={overview.doors}
                getRowId={(door) => door.container}
                maxHeight="none"
                minWidth={520}
                columns={[
                    {
                        id: 'container',
                        header: 'Door',
                        primary: true,
                        cell: (door) => door.container,
                    },
                    {
                        id: 'lane',
                        header: 'Lane',
                        cell: (door) =>
                            door.lane === 'lan'
                                ? 'Private (LAN)'
                                : door.lane === 'private'
                                  ? 'Private'
                                  : 'Local',
                    },
                    {
                        id: 'address',
                        header: 'Address',
                        cell: (door) => (
                            <span className="inline-flex items-center gap-2">
                                <MonoId
                                    value={`${door.bindAddress}:${String(door.port)}`}
                                    label="door address"
                                />
                                {door.conflict ? (
                                    <Badge>Address claimed twice</Badge>
                                ) : null}
                            </span>
                        ),
                    },
                    {
                        id: 'state',
                        header: 'State',
                        cell: (door) => (
                            <StatusMark
                                tone={
                                    door.state === 'running'
                                        ? 'live'
                                        : door.state === 'failed'
                                          ? 'fault'
                                          : 'idle'
                                }
                                word={
                                    door.state === 'running'
                                        ? 'Running'
                                        : door.state === 'failed'
                                          ? 'Failed'
                                          : 'Absent'
                                }
                            />
                        ),
                    },
                    {
                        id: 'detail',
                        header: 'Detail',
                        hideBelow: 'md',
                        cell: (door) => door.detail ?? '—',
                    },
                ]}
                notChecked={
                    unreadable ? (
                        <NotChecked sources={['the node’s doors']}>
                            The node’s network agent did not answer, so its
                            doors were not read.
                            {mesh.lastError === null
                                ? ''
                                : ` ${mesh.lastError}`}
                        </NotChecked>
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No door reported"
                        hint="The agent runs no door in front of Traefik on this node. That is expected when the deployment publishes the ingress itself (compose or operator-managed Traefik owns the host port); check the lane to see whether it answers."
                    />
                }
            />
        </Panel>
    )
}

/** One summary of the mesh; the members themselves belong to Fleet. */
export function MeshPanel({ overview }: { overview: NetworkOverview }) {
    const mesh = overview.mesh
    if (mesh === null) return null
    return (
        <Panel
            title="Mesh"
            actions={
                <Button asChild size="sm">
                    <AppLink href={Fleet()}>Open the fleet</AppLink>
                </Button>
            }
            padded
        >
            {mesh.available ? (
                <KeyValueList
                    items={[
                        {
                            label: 'Address range',
                            value: mesh.cidr,
                            mono: true,
                        },
                        {
                            label: 'Listen port',
                            value:
                                mesh.listenPort === null
                                    ? null
                                    : String(mesh.listenPort),
                        },
                        {
                            label: 'Interface',
                            value: (
                                <StatusMark
                                    tone={mesh.interfaceUp ? 'live' : 'fault'}
                                    word={mesh.interfaceUp ? 'Up' : 'Down'}
                                />
                            ),
                        },
                        {
                            label: 'Peers with a direct path',
                            value: `${String(mesh.directPeers)} of ${String(mesh.peers)}`,
                        },
                        {
                            label: 'Last gossip',
                            value:
                                mesh.lastGossipAt === null ? null : (
                                    <Time value={mesh.lastGossipAt} />
                                ),
                        },
                    ]}
                />
            ) : (
                <InlineAlert tone="warn" title="Not checked">
                    The node’s network agent did not answer.
                    {mesh.lastError === null ? '' : ` ${mesh.lastError}`}
                </InlineAlert>
            )}
        </Panel>
    )
}

/** How a node that is not a member yet reaches this cluster. */
export function JoinPathsPanel({ overview }: { overview: NetworkOverview }) {
    const entry = overview.entryPoints
    if (entry === null) return null
    return (
        <Panel
            title="Joining a node"
            description={
                entry.joinable
                    ? 'A fresh node can join through at least one path below. Run the setup wizard on it and choose to join an existing cluster.'
                    : 'No path lets a node that is not in the mesh reach this cluster yet. Open one below first.'
            }
        >
            <ul className="divide-border divide-y">
                {entry.points.map((point) => (
                    <li key={point.kind} className="space-y-1 px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                            <StatusMark
                                tone={point.available ? 'live' : 'idle'}
                                word={point.available ? 'Open' : 'Closed'}
                            />
                            <span className="font-medium">{point.via}</span>
                            {point.recommended ? (
                                <Badge>Recommended</Badge>
                            ) : null}
                            {point.available ? (
                                <Badge>{`${String(point.sources)} ${point.sources === 1 ? 'member' : 'members'} behind it`}</Badge>
                            ) : null}
                        </div>
                        <p className="text-muted-foreground text-sm">
                            {point.detail}
                        </p>
                        {point.available && point.target !== null ? (
                            <p className="flex flex-wrap items-center gap-2 text-sm">
                                <span>Dial</span>
                                <MonoId
                                    value={point.target}
                                    label="join address"
                                />
                                {point.hostHeader === null ? null : (
                                    <>
                                        <span>with the header</span>
                                        <MonoId
                                            value={`Host: ${point.hostHeader}`}
                                            label="host header"
                                        />
                                    </>
                                )}
                            </p>
                        ) : null}
                    </li>
                ))}
            </ul>
        </Panel>
    )
}

/** One line on the lanes page: what the lanes need from DNS, with the way to the table. */
export function DnsSummary({ overview }: { overview: NetworkOverview }) {
    if (overview.notChecked.includes('ingress')) return null
    const records = overview.laneRecords
    const attention = records.filter((record) => record.status !== 'synced')
    return (
        <Panel
            title="DNS"
            actions={
                <Button asChild size="sm">
                    <AppLink href={NetworkProviders()}>
                        Open DNS records
                    </AppLink>
                </Button>
            }
            padded
        >
            {records.length === 0 ? (
                <p>The current lanes need no DNS record.</p>
            ) : attention.length === 0 ? (
                <StatusMark
                    tone="live"
                    word={`${String(records.length)} record ${records.length === 1 ? 'set' : 'sets'} in sync`}
                />
            ) : (
                <div className="space-y-2">
                    <StatusMark
                        tone="fault"
                        word={`${String(attention.length)} of ${String(records.length)} record sets need attention`}
                    />
                    <ul className="text-sm">
                        {attention.map((record) => (
                            <li
                                key={`${record.lane}:${record.name}`}
                                className="flex flex-wrap gap-2"
                            >
                                <MonoId
                                    value={record.name}
                                    label="record name"
                                />
                                <span className="text-muted-foreground">
                                    {recordMark(record.status).word}
                                </span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </Panel>
    )
}

/** Resolve a hostname and request it; with an expected address, say whether DNS matches. */
export function HostnameCheckPanel() {
    const check = useCheckHostname()
    const ip = useNetworkPublicIp(false)
    const [domain, setDomain] = useState('')
    const [expected, setExpected] = useState('')
    const [tried, setTried] = useState(false)

    function submit(event: SyntheticEvent<HTMLFormElement>) {
        event.preventDefault()
        setTried(true)
        if (domain.trim() === '') return
        check.mutate({
            domain: domain.trim(),
            ...(expected.trim() === '' ? {} : { expectedIp: expected.trim() }),
        })
    }

    async function fillThisNode() {
        const result = await ip.refetch()
        const address = result.data?.ip ?? null
        if (address === null) {
            notify.info(
                'Address not checked',
                'This API could not read the address it reaches the internet from.'
            )
            return
        }
        setExpected(address)
    }

    const result = check.data
    return (
        <Panel
            title="Check a hostname"
            description="Resolve a name and request it over HTTP from the node serving this page."
            padded
        >
            <form onSubmit={submit} className="space-y-4" noValidate>
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Hostname"
                        error={
                            tried && domain.trim() === ''
                                ? 'Enter a hostname to check'
                                : undefined
                        }
                        required
                    >
                        <TextInput
                            value={domain}
                            onChange={(event) => {
                                setDomain(event.target.value)
                            }}
                            placeholder="web.apps.example.com"
                            autoComplete="off"
                            mono
                        />
                    </Field>
                    <Field
                        label="Expected address"
                        hint="Compared with what the name resolves to."
                        optional
                    >
                        <TextInput
                            value={expected}
                            onChange={(event) => {
                                setExpected(event.target.value)
                            }}
                            placeholder="203.0.113.10"
                            autoComplete="off"
                            mono
                        />
                    </Field>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button
                        type="submit"
                        variant="primary"
                        loading={check.isPending}
                    >
                        Check hostname
                    </Button>
                    <Button
                        type="button"
                        loading={ip.isFetching}
                        onClick={() => {
                            void fillThisNode()
                        }}
                    >
                        Use this node’s public address
                    </Button>
                </div>
            </form>
            {check.isError ? (
                <div className="mt-4">
                    <InlineAlert
                        tone="danger"
                        title="The check could not start"
                    >
                        {errorMessage(check.error)}
                    </InlineAlert>
                </div>
            ) : null}
            {result === undefined ? null : (
                <div className="mt-4">
                    {result.outcome === 'notChecked' ? (
                        <InlineAlert tone="warn" title="Not checked">
                            {result.detail ?? 'The check did not run.'}
                        </InlineAlert>
                    ) : (
                        <KeyValueList
                            items={[
                                {
                                    label: 'Hostname',
                                    value: result.domain,
                                    mono: true,
                                },
                                {
                                    label: 'Resolves to',
                                    value:
                                        result.resolvedIps.length === 0
                                            ? 'Nothing'
                                            : result.resolvedIps.join(', '),
                                },
                                {
                                    label: 'Matches expected address',
                                    value:
                                        result.dnsMatch === null ? (
                                            <StatusMark
                                                tone="idle"
                                                word="Not checked"
                                            />
                                        ) : result.dnsMatch ? (
                                            <StatusMark
                                                tone="live"
                                                word="Matches"
                                            />
                                        ) : (
                                            <StatusMark
                                                tone="fault"
                                                word="Does not match"
                                            />
                                        ),
                                },
                                {
                                    label: 'HTTP',
                                    value:
                                        result.httpReachable === null ? (
                                            <StatusMark
                                                tone="idle"
                                                word="Not checked"
                                            />
                                        ) : result.httpReachable ? (
                                            <StatusMark
                                                tone="live"
                                                word={`Reachable, status ${String(result.httpStatusCode ?? 'unknown')}`}
                                            />
                                        ) : (
                                            <StatusMark
                                                tone="fault"
                                                word="Unreachable"
                                            />
                                        ),
                                },
                                { label: 'Detail', value: result.detail },
                                {
                                    label: 'Checked',
                                    value: <Time value={result.checkedAt} />,
                                },
                            ]}
                        />
                    )}
                </div>
            )}
        </Panel>
    )
}
