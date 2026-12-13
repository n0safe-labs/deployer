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

import { StepUpNotice } from '@/app/(app)/settings/_components/step-up-notice'
import {
    useDatabaseConnectionHelper,
    useRevealConnectionString,
} from '@/domains/databases/hooks'
import { useStepUp } from '@/domains/settings/hooks'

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
 * The read-only helper. It carries a `<password>` placeholder, so unlike the
 * reveal it is safe to cache and to leave on screen: the secret never enters
 * this response.
 */
function ConnectionHelperPanel({ databaseId }: { databaseId: string }) {
    const helper = useDatabaseConnectionHelper(databaseId)

    if (helper.isPending) {
        return (
            <Panel title="Copy-ready commands" padded>
                <p className="text-muted-foreground text-sm" role="status">
                    Building the commands…
                </p>
            </Panel>
        )
    }

    if (helper.data === undefined) {
        return (
            <Panel title="Copy-ready commands" padded>
                <InlineAlert tone="warn" title="The helper could not be read">
                    {errorMessage(helper.error)}
                </InlineAlert>
            </Panel>
        )
    }

    return (
        <Panel
            title="Copy-ready commands"
            padded
            description="The URL and .env block carry a placeholder instead of the password. Fill it from the one-time reveal above, or with the password your operator keeps. Commands read the environment, so the secret never appears in shell history."
        >
            <div className="space-y-4">
                <CodeBlock
                    code={helper.data.envSnippet}
                    label=".env snippet"
                    lang="shell"
                    wrap
                    maxHeight="none"
                />
                {helper.data.commands.map((command) => (
                    <CodeBlock
                        key={command.id}
                        code={command.command}
                        label={command.label}
                        lang="shell"
                        wrap
                        maxHeight="none"
                    />
                ))}
                <p className="text-muted-foreground text-sm">
                    {helper.data.note}
                    {helper.data.publicPort === null
                        ? ' The host is the internal overlay name; this database has no published port.'
                        : ` The published port is ${String(helper.data.publicPort)}, reachable on a cluster node while its window is open.`}
                </p>
            </div>
        </Panel>
    )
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
    const stepUp = useStepUp()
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
            <div className="space-y-6">
                <Panel
                    title="Connection"
                    padded
                    description="The runtime keeps the password sealed. Revealing it is an explicit call; the result is shown here only and is not stored by this screen."
                >
                    {stepUp.isPending ? null : (
                        <StepUpNotice
                            stepUp={stepUp.data ?? null}
                            action="revealing the connection string"
                        />
                    )}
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
                                disabled={stepUp.data?.critical === false}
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
                <ConnectionHelperPanel databaseId={databaseId} />
            </div>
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

            <ConnectionHelperPanel databaseId={databaseId} />
        </div>
    )
}
