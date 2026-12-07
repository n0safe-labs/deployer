'use client'

import { Eye, EyeOff } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import {
    Button,
    CodeBlock,
    CopyButton,
    EmptyState,
    errorMessage,
    InlineAlert,
    KeyValueList,
    Panel,
} from '@deployer/ui/dashboard'

import { useRevealConnectionString } from '@/domains/databases/hooks'

/** The exact fields the runtime's `connectionString` procedure returns. */
interface RevealedConnection {
    url: string
    host: string
    port: number
    database: string
    username: string
    password: string
    publicPort: number | null
}

/**
 * The one-shot connection reveal.
 *
 * Every reveal is a fresh POST; the result lives in this component's state only. It is
 * never put in the URL, React Query's cache or browser storage, and both the state and the
 * mutation's result are cleared when the tab unmounts.
 */
export function ConnectionTab({
    databaseId,
    databaseName,
}: {
    databaseId: string
    databaseName: string
}) {
    const reveal = useRevealConnectionString()
    const [connection, setConnection] = useState<RevealedConnection | null>(
        null
    )
    const resetReveal = useRef(reveal.reset)

    useEffect(() => {
        resetReveal.current = reveal.reset
    }, [reveal.reset])

    useEffect(() => {
        return () => {
            setConnection(null)
            resetReveal.current()
        }
    }, [])

    function hide(): void {
        setConnection(null)
        reveal.reset()
    }

    if (connection === null) {
        return (
            <Panel
                title="Connection"
                padded
                description="The runtime keeps the password sealed. Revealing it is an explicit call; the result is shown here only and is not stored by this screen."
            >
                {reveal.isError ? (
                    <InlineAlert
                        tone="danger"
                        title="The connection string was not revealed"
                    >
                        {errorMessage(reveal.error)}
                    </InlineAlert>
                ) : null}
                <EmptyState
                    title="The connection string is hidden"
                    hint={`Reveal the host, port, database, username and password for ${databaseName}. Treat the URL as a secret: it contains the password.`}
                    action={
                        <Button
                            variant="primary"
                            loading={reveal.pending}
                            onClick={() => {
                                reveal.mutate(databaseId, {
                                    onSuccess: (data) => {
                                        setConnection(data)
                                    },
                                })
                            }}
                        >
                            <Eye aria-hidden />
                            Reveal connection string
                        </Button>
                    }
                />
            </Panel>
        )
    }

    return (
        <div className="space-y-6">
            <InlineAlert tone="warn" title="This URL contains the password">
                Copy it into the service that needs it, then hide it. The
                password is not written to the URL bar, local storage or the
                query cache by this screen.
            </InlineAlert>

            <Panel
                title="Connection"
                padded
                description="Use these values from another service on the same overlay. The host is the stable database endpoint; the published port is only present while its window is open."
                actions={
                    <Button variant="secondary" size="sm" onClick={hide}>
                        <EyeOff aria-hidden />
                        Hide
                    </Button>
                }
            >
                <KeyValueList
                    items={[
                        {
                            label: 'Host',
                            value: (
                                <span className="flex items-center gap-0.5">
                                    <code className="font-mono text-sm break-all">
                                        {connection.host}
                                    </code>
                                    <CopyButton
                                        value={connection.host}
                                        label="host"
                                    />
                                </span>
                            ),
                        },
                        {
                            label: 'Port',
                            value: (
                                <span className="flex items-center gap-0.5">
                                    <span className="font-mono text-sm">
                                        {String(connection.port)}
                                    </span>
                                    <CopyButton
                                        value={String(connection.port)}
                                        label="port"
                                    />
                                </span>
                            ),
                        },
                        {
                            label: 'Database',
                            value: connection.database,
                            mono: true,
                        },
                        {
                            label: 'Username',
                            value: connection.username,
                            mono: true,
                        },
                        {
                            label: 'Public port',
                            value:
                                connection.publicPort === null
                                    ? 'Not published'
                                    : String(connection.publicPort),
                        },
                    ]}
                />
                <div className="mt-4">
                    <CodeBlock
                        code={connection.url}
                        label="Connection URL"
                        wrap
                        maxHeight="none"
                        lang="plaintext"
                    />
                </div>
                <p className="text-muted-foreground mt-3 text-sm">
                    The password is only in this panel. Leaving the tab, hiding
                    it or opening another database clears it.
                </p>
            </Panel>
        </div>
    )
}
