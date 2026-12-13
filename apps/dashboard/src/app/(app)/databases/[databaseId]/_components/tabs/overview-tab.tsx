'use client'

import { ScrollText } from 'lucide-react'

import type { ManagedDatabase } from '@deployer/contracts-entities'
import {
    Button,
    CopyButton,
    InlineAlert,
    KeyValueList,
    Panel,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { databaseStatus, engineLabel } from '@/domains/databases/model'
import { AppLink } from '@/lib/nav/app-link'
import { FleetVolumes, Logs, ServicesServiceId } from '@/routes'

/** What the runtime reports about the database, without asking for the password. */
export function OverviewTab({ database }: { database: ManagedDatabase }) {
    return (
        <div className="space-y-6">
            {database.status === 'failed' ? (
                <InlineAlert
                    tone="danger"
                    title="The runtime marked this database failed"
                >
                    Start it if the Swarm service exists; otherwise delete it
                    and create a new database (the volume is kept).
                </InlineAlert>
            ) : null}

            <Panel
                title="Overview"
                padded
                description="The runtime records the service and its named volume; HA state is on the HA tab. Status is the runtime's recorded lifecycle state, not a live Swarm task probe."
                actions={
                    <Button asChild variant="secondary" size="sm">
                        <AppLink
                            href={Logs(undefined, {
                                service: database.serviceId,
                            })}
                        >
                            <ScrollText aria-hidden />
                            Open logs
                        </AppLink>
                    </Button>
                }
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
                            value: engineLabel(database.engine),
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
                                <span className="flex flex-wrap items-center gap-1">
                                    <AppLink
                                        href={ServicesServiceId({
                                            serviceId: database.serviceId,
                                        })}
                                        className="font-mono text-sm break-all hover:underline"
                                    >
                                        {database.serviceId}
                                    </AppLink>
                                    <CopyButton
                                        value={database.serviceId}
                                        label="service id"
                                    />
                                </span>
                            ),
                        },
                        {
                            label: 'Volume',
                            value: (
                                <span className="flex flex-wrap items-center gap-1">
                                    <AppLink
                                        href={FleetVolumes()}
                                        className="font-mono text-sm break-all hover:underline"
                                    >
                                        {database.volumeName}
                                    </AppLink>
                                    <CopyButton
                                        value={database.volumeName}
                                        label="volume name"
                                    />
                                </span>
                            ),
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
        </div>
    )
}
