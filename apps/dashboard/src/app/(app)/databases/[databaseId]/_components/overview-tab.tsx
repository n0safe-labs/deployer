'use client'

import type { ManagedDatabase } from '@deployer/contracts-entities'
import {
    Badge,
    InlineAlert,
    KeyValueList,
    MonoId,
    Panel,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import {
    databaseAccess,
    databaseHost,
    databaseStatus,
    engineLabel,
} from '@/domains/databases/model'

/** What the runtime reports about the database, without asking for the password. */
export function OverviewTab({ database }: { database: ManagedDatabase }) {
    const access = databaseAccess(database)
    const host = databaseHost(database.projectId, database.name)

    return (
        <div className="space-y-6">
            {database.status === 'failed' ? (
                <InlineAlert
                    tone="danger"
                    title="The runtime marked this database failed"
                >
                    The service did not finish provisioning or its running task
                    went away. Start it again to retry; the named volume{' '}
                    <span className="font-mono">{database.volumeName}</span> is
                    kept.
                </InlineAlert>
            ) : null}

            <Panel
                title="Overview"
                padded
                description="One replica, one named volume. The endpoint is the service name applications use on the managed-database overlay."
            >
                <KeyValueList
                    items={[
                        {
                            label: 'Status',
                            value: (
                                <StatusMark
                                    {...databaseStatus(database.status)}
                                />
                            ),
                        },
                        {
                            label: 'Engine',
                            value: (
                                <span className="flex flex-wrap items-center gap-2">
                                    {engineLabel(database.engine)}
                                    <Badge>{database.engine}</Badge>
                                </span>
                            ),
                        },
                        {
                            label: 'Image',
                            value: (
                                <span className="font-mono text-sm break-all">
                                    {database.image}
                                </span>
                            ),
                        },
                        {
                            label: 'Service id',
                            value: (
                                <MonoId
                                    value={database.serviceId}
                                    label="service id"
                                />
                            ),
                        },
                        {
                            label: 'Volume',
                            value: (
                                <MonoId
                                    value={database.volumeName}
                                    label="volume name"
                                />
                            ),
                        },
                        {
                            label: 'Endpoint',
                            value: <MonoId value={host} label="endpoint" />,
                        },
                        {
                            label: 'Container port',
                            value: String(database.port),
                        },
                        {
                            label: 'Access',
                            value: (
                                <span className="flex flex-wrap items-center gap-2">
                                    <StatusMark
                                        tone={access.tone}
                                        word={access.word}
                                    />
                                    {access.expiresAt === null ? null : (
                                        <span className="text-muted-foreground text-xs">
                                            until{' '}
                                            <Time value={access.expiresAt} />
                                        </span>
                                    )}
                                </span>
                            ),
                        },
                        {
                            label: 'Database name',
                            value: database.databaseName,
                            mono: true,
                        },
                        {
                            label: 'Username',
                            value: database.username,
                            mono: true,
                        },
                        {
                            label: 'Created',
                            value: <Time value={database.createdAt} />,
                        },
                        {
                            label: 'Updated',
                            value: <Time value={database.updatedAt} />,
                        },
                    ]}
                />
            </Panel>

            <Panel
                title="Lifecycle"
                padded
                description="Start, stop and restart are Swarm service scale operations. The volume is never removed by them."
            >
                <p className="text-muted-foreground text-sm">
                    Use the actions beside the database name. Stopping scales
                    the service to zero; the data volume stays. Restarting stops
                    and starts the same service, so open connections drop for a
                    few seconds. Deleting removes the service and keeps the
                    volume.
                </p>
            </Panel>
        </div>
    )
}
