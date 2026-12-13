'use client'

import { RefreshCw } from 'lucide-react'

import type { SettingNodeSource } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    NotChecked,
    PageFrame,
    PageHeader,
    Panel,
    Section,
} from '@deployer/ui/dashboard'

import { useConsoleNode } from '@/domains/console-node/hooks'
import { consoleNodePhrase } from '@/domains/console-node/model'
import { useNode } from '@/domains/settings/hooks'
import { AppLink } from '@/lib/nav/app-link'

import { SourceGate } from '../_components/source-gate'

import { AgentPanel } from './_components/agent-panel'
import { ConfigPanel } from './_components/config/config-panel'
import { InstancesPanel } from './_components/instances-panel'
import { WebPanel } from './_components/web/web-panel'

import type { ReactNode } from 'react'

const WORDS: Record<SettingNodeSource, string> = {
    managedWeb: 'the managed web app',
    meshAgent: 'the mesh agent',
    instances: 'the web instances',
    config: 'the node configuration',
}

/**
 * A block that is either its content, or the reason it is not there: still loading, failed to
 * read, or not readable by this role. `ready` is true only when the source answered.
 */
function Block({
    title,
    source,
    ready,
    state,
    onRetry,
    children,
}: {
    title: string
    source: SettingNodeSource
    ready: boolean
    state: { pending: boolean; failed: boolean; denied: boolean }
    onRetry: () => void
    children: ReactNode
}) {
    if (ready) return <>{children}</>
    return (
        <Panel title={title}>
            <SourceGate what={WORDS[source]} onRetry={onRetry} {...state}>
                {null}
            </SourceGate>
        </Panel>
    )
}

/**
 * Settings → Console node: the node this console talks to, in two groups. "This console" holds
 * what runs beside it; "Bootstrap" the file it reads when it starts.
 *
 * Each block is read from its own source, so a dead mesh agent never hides the web app. A block
 * that failed says so and offers a retry; a block your role may not read says that instead;
 * neither is ever drawn as empty or healthy.
 */
export default function NodePage() {
    const query = useNode()
    const consoleNode = useConsoleNode()
    const data = query.data
    const retry = () => void query.refetch()

    const stateOf = (source: SettingNodeSource) => ({
        pending: query.isPending,
        failed:
            (query.isError && !data) ||
            (data?.notChecked.includes(source) ?? false),
        denied: data?.denied.includes(source) ?? false,
    })
    const answered = (source: SettingNodeSource) =>
        data !== undefined &&
        !data.notChecked.includes(source) &&
        !data.denied.includes(source)

    return (
        <PageFrame>
            <PageHeader
                title="Console node"
                description="The web app, mesh agent and bootstrap configuration of the node this console talks to."
                meta={
                    consoleNode.resolution.kind === 'known' ? (
                        consoleNode.href === null ? (
                            <Badge>
                                {consoleNodePhrase(consoleNode.resolution)}
                            </Badge>
                        ) : (
                            <AppLink
                                href={consoleNode.href}
                                className="hover:underline"
                            >
                                <Badge>
                                    {consoleNodePhrase(consoleNode.resolution)}
                                </Badge>
                            </AppLink>
                        )
                    ) : undefined
                }
                actions={
                    <Button
                        variant="secondary"
                        loading={query.isFetching}
                        onClick={retry}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                }
            />

            {data && data.notChecked.length > 0 ? (
                <NotChecked
                    sources={data.notChecked.map((source) => WORDS[source])}
                    onRetry={retry}
                />
            ) : null}

            <Section title="This console">
                <div className="space-y-4">
                    <Block
                        title="Managed web app"
                        source="managedWeb"
                        ready={
                            answered('managedWeb') && data?.managedWeb != null
                        }
                        state={stateOf('managedWeb')}
                        onRetry={retry}
                    >
                        {data?.managedWeb ? (
                            <WebPanel state={data.managedWeb} />
                        ) : null}
                    </Block>

                    <Block
                        title="Platform web instances"
                        source="instances"
                        ready={answered('instances')}
                        state={stateOf('instances')}
                        onRetry={retry}
                    >
                        <InstancesPanel instances={data?.instances ?? []} />
                    </Block>

                    <Block
                        title="Mesh agent"
                        source="meshAgent"
                        ready={answered('meshAgent') && data?.meshAgent != null}
                        state={stateOf('meshAgent')}
                        onRetry={retry}
                    >
                        {data?.meshAgent ? (
                            <AgentPanel agent={data.meshAgent} />
                        ) : null}
                    </Block>
                </div>
            </Section>

            <Section title="Bootstrap">
                <Block
                    title="Configuration file"
                    source="config"
                    ready={answered('config') && data?.config != null}
                    state={stateOf('config')}
                    onRetry={retry}
                >
                    {data?.config ? <ConfigPanel config={data.config} /> : null}
                </Block>
            </Section>
        </PageFrame>
    )
}
