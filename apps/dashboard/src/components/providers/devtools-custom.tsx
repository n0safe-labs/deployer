'use client'

import { useQueryClient } from '@tanstack/react-query'
import { ReactQueryDevtoolsPanel } from '@tanstack/react-query-devtools'
import { useSyncExternalStore, type CSSProperties } from 'react'

import {
    chartDevtools,
    highlightDevtools,
    virtualDevtools,
    type DevtoolsRegistry,
} from '@deployer/ui/dashboard'

import type { TanStackDevtoolsReactPlugin } from '@tanstack/react-devtools'

const panel: CSSProperties = {
    fontFamily:
        'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
    fontSize: 12,
    lineHeight: 1.5,
    padding: 12,
    height: '100%',
    overflow: 'auto',
}

const card: CSSProperties = {
    border: '1px solid rgba(127,127,127,0.35)',
    borderRadius: 8,
    padding: '8px 10px',
    marginBottom: 8,
}

const title: CSSProperties = { fontWeight: 600, marginBottom: 4 }

const grid: CSSProperties = {
    display: 'grid',
    gridTemplateColumns: 'minmax(90px, max-content) 1fr',
    columnGap: 12,
    rowGap: 2,
}

const key: CSSProperties = { opacity: 0.65 }

const empty: CSSProperties = { opacity: 0.65, padding: 12 }

function RegistryPanel({
    registry,
    emptyLabel,
}: {
    registry: DevtoolsRegistry
    emptyLabel: string
}) {
    const records = useSyncExternalStore(
        registry.subscribe,
        registry.getSnapshot,
        registry.getSnapshot
    )

    if (records.length === 0) {
        return <p style={empty}>{emptyLabel}</p>
    }

    return (
        <div style={panel}>
            <p style={{ ...empty, padding: '0 0 8px' }}>
                {records.length} mounted
            </p>
            {records.map((record) => (
                <section key={record.id} style={card}>
                    <p style={title}>{record.title}</p>
                    <dl style={grid}>
                        {Object.entries(record.fields).map(([field, value]) => (
                            <div key={field} style={{ display: 'contents' }}>
                                <dt style={key}>{field}</dt>
                                <dd style={{ margin: 0 }}>{String(value)}</dd>
                            </div>
                        ))}
                    </dl>
                </section>
            ))}
        </div>
    )
}

/**
 * TanStack Query still exports a standalone floating devtools, not a unified plugin. Embedding
 * its inline panel as a plugin removes the second trigger and puts the cache inspector in the
 * same shell as Table, Form, Pacer, Hotkeys and the local panels. The panel is given the app's
 * QueryClient explicitly and follows the devtools shell theme.
 */
function QueryPanel({ theme }: { theme: 'light' | 'dark' }) {
    const client = useQueryClient()

    return (
        <ReactQueryDevtoolsPanel
            client={client}
            theme={theme}
            style={{ height: '100%', width: '100%' }}
        />
    )
}

export function queryDevtoolsPlugin(): TanStackDevtoolsReactPlugin {
    return {
        id: 'deployer-query',
        name: 'Query',
        render: (_element, props) => (
            <QueryPanel theme={props.theme === 'dark' ? 'dark' : 'light'} />
        ),
    }
}

/**
 * Charts, Virtual and Highlight have no devtools package on npm. Their components publish a
 * record to the design system's registry instead, and these three panels render it inside the
 * same unified TanStack Devtools shell as Table, Form, Pacer, Hotkeys and Query.
 */
export function chartsDevtoolsPlugin(): TanStackDevtoolsReactPlugin {
    return {
        id: 'deployer-charts',
        name: 'Charts',
        render: () => (
            <RegistryPanel
                registry={chartDevtools}
                emptyLabel="No charts mounted."
            />
        ),
    }
}

export function virtualDevtoolsPlugin(): TanStackDevtoolsReactPlugin {
    return {
        id: 'deployer-virtual',
        name: 'Virtual',
        render: () => (
            <RegistryPanel
                registry={virtualDevtools}
                emptyLabel="No virtualized lists mounted."
            />
        ),
    }
}

export function highlightDevtoolsPlugin(): TanStackDevtoolsReactPlugin {
    return {
        id: 'deployer-highlight',
        name: 'Highlight',
        render: () => (
            <RegistryPanel
                registry={highlightDevtools}
                emptyLabel="No code blocks mounted."
            />
        ),
    }
}
