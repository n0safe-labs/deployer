'use client'

import {
    Badge,
    Button,
    EmptyState,
    KeyValueList,
    Panel,
    Sheet,
    SheetContent,
    StatusMark,
} from '@deployer/ui/dashboard'

import {
    SHARED_EXPOSURE_WORD,
    type SharedPortRow,
} from '@/domains/tree/network/shared-ports'
import { AppLink } from '@/lib/nav/app-link'
import { ServicesServiceId, ServicesServiceIdPorts } from '@/routes'

import { GroupValue } from './group-value'

function environmentPair(
    consumer: SharedPortRow['consumers'][number]
): string | null {
    if (consumer.consumerEnvName === null && consumer.providerEnvName === null)
        return null
    if (consumer.consumerEnvName === consumer.providerEnvName)
        return `Environment: ${consumer.consumerEnvName ?? 'not set'}`
    return `Environment: ${consumer.consumerEnvName ?? 'not set'} → ${consumer.providerEnvName ?? 'not set'}`
}

/** One shared port in full: its reach, its state and every binding that points at it. */
export function DetailSheet({
    row,
    onClose,
}: {
    row: SharedPortRow
    onClose: () => void
}) {
    const exposure =
        row.exposure === 'ancestor' ? (
            <span className="flex flex-wrap items-center gap-2">
                <Badge>{SHARED_EXPOSURE_WORD[row.exposure]}</Badge>
                <GroupValue group={row.exposureGroup} />
            </span>
        ) : (
            <Badge>{SHARED_EXPOSURE_WORD[row.exposure]}</Badge>
        )

    return (
        <Sheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <SheetContent
                title={`${row.serviceName} · ${row.portName}`}
                description={`How ${row.protocol} ${String(row.number)} is shared, and every binding that points at it.`}
                size="lg"
                footer={
                    <Button variant="primary" asChild>
                        <AppLink
                            href={ServicesServiceIdPorts({
                                serviceId: row.serviceId,
                            })}
                        >
                            Manage on the service’s Ports tab
                        </AppLink>
                    </Button>
                }
            >
                <div className="space-y-4">
                    <Panel padded>
                        <KeyValueList
                            items={[
                                {
                                    label: 'Service',
                                    value: (
                                        <AppLink
                                            href={ServicesServiceId({
                                                serviceId: row.serviceId,
                                            })}
                                            className="hover:underline"
                                        >
                                            {row.serviceName}
                                        </AppLink>
                                    ),
                                },
                                {
                                    label: 'Owner group',
                                    value: (
                                        <GroupValue group={row.ownerGroup} />
                                    ),
                                },
                                {
                                    label: 'Port',
                                    value: (
                                        <span className="font-mono text-sm">
                                            {row.portName} · {row.protocol}{' '}
                                            {String(row.number)}
                                        </span>
                                    ),
                                },
                                { label: 'Exposure', value: exposure },
                                {
                                    label: 'Confirmed',
                                    value: (
                                        <StatusMark
                                            tone={
                                                row.confirmed ? 'live' : 'idle'
                                            }
                                            word={
                                                row.confirmed
                                                    ? 'Confirmed'
                                                    : 'Suggested'
                                            }
                                        />
                                    ),
                                },
                            ]}
                        />
                    </Panel>

                    <Panel
                        title="Bindings"
                        meta={String(row.consumers.length)}
                        description="A binding points a consumer service at this port under an internal alias and, when set, an environment variable."
                    >
                        {row.consumers.length === 0 ? (
                            <EmptyState
                                title="No binding points here"
                                hint="The port is exposed, but no service connects to it yet. A binding is added from the consumer service's Network view."
                            />
                        ) : (
                            <ul className="divide-border divide-y text-sm">
                                {row.consumers.map((consumer) => {
                                    const environments =
                                        environmentPair(consumer)
                                    return (
                                        <li
                                            key={consumer.id}
                                            className="flex flex-col gap-1 px-4 py-3"
                                        >
                                            <span className="flex flex-wrap items-baseline gap-2">
                                                <AppLink
                                                    href={ServicesServiceId({
                                                        serviceId:
                                                            consumer.serviceId,
                                                    })}
                                                    className="font-medium hover:underline"
                                                >
                                                    {consumer.serviceName}
                                                </AppLink>
                                                <Badge>{consumer.alias}</Badge>
                                                {consumer.envVar === null ? (
                                                    <span className="text-muted-foreground text-xs">
                                                        No env var
                                                    </span>
                                                ) : (
                                                    <span className="font-mono text-xs">
                                                        {consumer.envVar}
                                                    </span>
                                                )}
                                            </span>
                                            {environments === null ? null : (
                                                <span className="text-muted-foreground text-xs">
                                                    {environments}
                                                </span>
                                            )}
                                        </li>
                                    )
                                })}
                            </ul>
                        )}
                    </Panel>
                </div>
            </SheetContent>
        </Sheet>
    )
}
