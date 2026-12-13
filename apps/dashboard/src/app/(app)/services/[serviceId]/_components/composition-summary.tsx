'use client'

import {
    Button,
    InlineAlert,
    NotChecked,
    Panel,
    StatusMark,
} from '@deployer/ui/dashboard'

import { useServiceComponents } from '@/domains/service-config/hooks/service-health-hooks'
import { AppLink } from '@/lib/nav/app-link'
import { ServicesServiceIdComponents } from '@/routes'

/**
 * What the service is made of, as the server records it: the declared processes and port
 * mappings on its row, and the containers the runtime reports. This replaces the browser-local
 * topology panel on the overview: that store is a preview heuristic, not a fact about the service.
 */
export function ServiceCompositionSummary({
    serviceId,
}: {
    serviceId: string
}) {
    const query = useServiceComponents(serviceId)

    return (
        <Panel
            title="Components"
            actions={
                <Button asChild size="sm">
                    <AppLink href={ServicesServiceIdComponents({ serviceId })}>
                        View components
                    </AppLink>
                </Button>
            }
        >
            {query.isPending ? (
                <p className="text-muted-foreground px-4 py-4 text-sm">
                    Reading the components…
                </p>
            ) : query.isError ? (
                <div className="p-4">
                    <InlineAlert
                        tone="warn"
                        title="Couldn’t read the components"
                        action={
                            <Button
                                size="sm"
                                onClick={() => void query.refetch()}
                            >
                                Try again
                            </Button>
                        }
                    >
                        The declared processes and the running containers are
                        unknown, not empty.
                    </InlineAlert>
                </div>
            ) : (
                <CompositionBody
                    view={query.data}
                    retry={() => void query.refetch()}
                />
            )}
        </Panel>
    )
}

function CompositionBody({
    view,
    retry,
}: {
    view: NonNullable<ReturnType<typeof useServiceComponents>['data']>
    retry: () => void
}) {
    const containersUnread = view.notChecked.includes('containers')
    const containersDenied = view.denied.includes('containers')
    const running = view.containers.filter(
        (container) => container.status === 'running'
    ).length

    return (
        <>
            {containersUnread ? (
                <div className="px-4 pt-4">
                    <NotChecked
                        sources={['the running containers']}
                        onRetry={retry}
                    />
                </div>
            ) : null}
            {containersDenied ? (
                <div className="px-4 pt-4">
                    <InlineAlert
                        tone="warn"
                        title="Not allowed: the running containers"
                    >
                        You may not read this service&apos;s containers, so the
                        running count is unknown, not zero.
                    </InlineAlert>
                </div>
            ) : null}
            <dl className="divide-border grid grid-cols-1 gap-4 px-4 py-4 sm:grid-cols-3 sm:divide-x">
                <div className="min-w-0 space-y-1">
                    <dt className="text-muted-foreground text-xs font-medium">
                        Declared processes
                    </dt>
                    <dd className="text-sm">
                        {view.processesDeclared ? (
                            <>
                                <span className="font-medium">
                                    {String(view.processes.length)}
                                </span>{' '}
                                {view.processes.length === 1
                                    ? 'process'
                                    : 'processes'}
                            </>
                        ) : (
                            <span className="text-muted-foreground">
                                None declared; one implicit process
                            </span>
                        )}
                    </dd>
                </div>
                <div className="min-w-0 space-y-1">
                    <dt className="text-muted-foreground text-xs font-medium">
                        Port mappings
                    </dt>
                    <dd className="text-sm">
                        <span className="font-medium">
                            {String(view.portMappings.length)}
                        </span>{' '}
                        {view.portMappings.length === 1
                            ? 'mapping'
                            : 'mappings'}
                    </dd>
                </div>
                <div className="min-w-0 space-y-1">
                    <dt className="text-muted-foreground text-xs font-medium">
                        Containers
                    </dt>
                    <dd className="text-sm">
                        {containersDenied ? (
                            <span className="text-muted-foreground">
                                Not allowed
                            </span>
                        ) : containersUnread ? (
                            <StatusMark tone="idle" word="Not checked" />
                        ) : (
                            <>
                                <span className="font-medium">
                                    {String(running)}
                                </span>{' '}
                                running of{' '}
                                <span className="font-medium">
                                    {String(view.desiredReplicas)}
                                </span>{' '}
                                desired
                            </>
                        )}
                    </dd>
                </div>
            </dl>
        </>
    )
}
