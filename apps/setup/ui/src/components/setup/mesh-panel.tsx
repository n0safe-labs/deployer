import { RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import {
    Button,
    CodeBlock,
    ConfirmDialog,
    Field,
    InlineAlert,
    KeyValueList,
    NotChecked,
    StatusMark,
    TextInput,
} from '@deployer/ui/dashboard'

import { getErrorMessage } from '@/lib/errors'
import { useSetupSessionContext } from '@/session/session-context'
import type {
    SetupMeshJoinResult,
    SetupMeshStatus,
} from '@/transport/session-channel'

/**
 * This node's mesh state, and the two things an operator can do about it: join a
 * swarm with an invite, or mint an invite for another node.
 *
 * It asks the node's own agent, not the platform, so it works BEFORE the
 * platform exists. The hosted artifact never renders this section: a hosted UI
 * must not call the node.
 */
export function MeshPanel() {
    const { channel } = useSetupSessionContext()
    const [status, setStatus] = useState<SetupMeshStatus | null>(null)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [token, setToken] = useState('')
    const [confirming, setConfirming] = useState(false)
    const [joining, setJoining] = useState(false)
    const [issuing, setIssuing] = useState(false)
    const [joined, setJoined] = useState<SetupMeshJoinResult | null>(null)
    const [invite, setInvite] = useState<string | null>(null)
    const [actionError, setActionError] = useState<string | null>(null)

    // The read itself only touches state after its first await, so the mount
    // effect can call it without causing a synchronous state update.
    const fetchStatus = useCallback(async () => {
        if (channel.mesh === null) return
        try {
            setStatus(await channel.mesh.status())
        } catch (cause: unknown) {
            setError(getErrorMessage(cause))
        } finally {
            setLoading(false)
        }
    }, [channel])

    const load = useCallback(async () => {
        setLoading(true)
        setError(null)
        await fetchStatus()
    }, [fetchStatus])

    useEffect(() => {
        if (channel.mesh === null) return
        let cancelled = false
        void channel.mesh
            .status()
            .then(
                (next) => {
                    if (!cancelled) setStatus(next)
                },
                (cause: unknown) => {
                    if (!cancelled) setError(getErrorMessage(cause))
                }
            )
            .finally(() => {
                if (!cancelled) setLoading(false)
            })
        return () => {
            cancelled = true
        }
    }, [channel])

    if (channel.mesh === null) {
        return (
            <p className="text-muted-foreground">
                Mesh onboarding is only available through the local CLI bridge.
            </p>
        )
    }

    const swarm = status?.swarm ?? null

    const join = async () => {
        if (channel.mesh === null) return
        setJoining(true)
        setActionError(null)
        try {
            const result = await channel.mesh.join({ token: token.trim() })
            setJoined(result)
            setToken('')
            await load()
        } catch (cause: unknown) {
            setActionError(getErrorMessage(cause))
        } finally {
            setJoining(false)
        }
    }

    const issue = async () => {
        if (channel.mesh === null) return
        setIssuing(true)
        setActionError(null)
        try {
            const result = await channel.mesh.token({})
            setInvite(result.token)
        } catch (cause: unknown) {
            setActionError(getErrorMessage(cause))
        } finally {
            setIssuing(false)
        }
    }

    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                {loading ? (
                    <StatusMark tone="motion" word="Reading mesh state" />
                ) : error !== null ? (
                    <StatusMark tone="fault" word="Not checked" />
                ) : !status?.available ? (
                    <StatusMark tone="idle" word="No agent answered" />
                ) : swarm !== null ? (
                    <StatusMark
                        tone="live"
                        word={`In a swarm of ${String(swarm.nodes)}`}
                    />
                ) : (
                    <StatusMark tone="idle" word="Standalone" />
                )}
                <Button
                    size="sm"
                    variant="quiet"
                    loading={loading}
                    iconStart={<RefreshCw aria-hidden />}
                    onClick={() => {
                        void load()
                    }}
                >
                    Refresh
                </Button>
            </div>

            {error !== null ? (
                <NotChecked
                    sources={['the mesh state']}
                    onRetry={() => {
                        void load()
                    }}
                >
                    {error}
                </NotChecked>
            ) : null}

            {status !== null && !status.available ? (
                <p className="text-muted-foreground">
                    No mesh agent answered on this node, so it runs standalone.
                    Start the agent to join a swarm.
                </p>
            ) : null}

            {status?.available ? (
                <>
                    <KeyValueList
                        items={[
                            {
                                label: 'Agent',
                                value: status.agentId,
                                mono: true,
                            },
                            {
                                label: 'Interface',
                                value: status.interfaceUp ? 'Up' : 'Down',
                            },
                            {
                                label: 'Mesh address',
                                value: status.meshAddress,
                                mono: true,
                            },
                            {
                                label: 'Platform node',
                                value: status.nodeId,
                                mono: true,
                                hidden: status.nodeId === null,
                            },
                        ]}
                    />
                    {swarm === null ? (
                        <p className="text-muted-foreground">
                            Not in a swarm yet. Join one below with an invite
                            from another node.
                        </p>
                    ) : (
                        <ul className="space-y-1.5">
                            {swarm.peers.map((peer) => (
                                <li
                                    key={peer.nodeId}
                                    className="flex flex-wrap items-center gap-x-3"
                                >
                                    <StatusMark
                                        tone={peer.handshake ? 'live' : 'idle'}
                                        word={
                                            peer.handshake
                                                ? 'Handshake done'
                                                : 'No handshake yet'
                                        }
                                    />
                                    <span className="font-mono break-all">
                                        {peer.nodeId}
                                    </span>
                                    <span className="text-muted-foreground">
                                        {peer.meshAddress ?? 'no address'}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </>
            ) : null}

            <div className="border-border space-y-3 border-t pt-4">
                <Field
                    label="Join a swarm"
                    hint="Paste an invite token from another node."
                >
                    <TextInput
                        mono
                        value={token}
                        onChange={(event) => {
                            setToken(event.target.value)
                        }}
                        placeholder="Invite token"
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                    />
                </Field>
                <Button
                    disabled={token.trim() === ''}
                    loading={joining}
                    onClick={() => {
                        setConfirming(true)
                    }}
                >
                    Join the swarm
                </Button>
                {joined?.joined ? (
                    <InlineAlert tone="info" title="Joined">
                        This node learned {joined.agents.length}{' '}
                        {joined.agents.length === 1 ? 'agent' : 'agents'} from
                        the swarm.
                    </InlineAlert>
                ) : null}
                {joined !== null && !joined.joined ? (
                    <InlineAlert
                        tone="danger"
                        title="The swarm refused this invite"
                    >
                        {joined.reason ??
                            'No reason was given. Check the token and try again.'}
                    </InlineAlert>
                ) : null}
            </div>

            <div className="border-border space-y-3 border-t pt-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <p className="font-medium">Invite another node</p>
                        <p className="text-muted-foreground">
                            One use, and it expires on the agent’s default
                            schedule.
                        </p>
                    </div>
                    <Button
                        loading={issuing}
                        onClick={() => {
                            setInvite(null)
                            void issue()
                        }}
                    >
                        Create an invite
                    </Button>
                </div>
                {invite !== null ? (
                    <CodeBlock code={invite} label="Invite token" wrap />
                ) : null}
            </div>

            {actionError === null ? null : (
                <InlineAlert tone="danger" title="The mesh agent refused that">
                    {actionError}
                </InlineAlert>
            )}

            <ConfirmDialog
                open={confirming}
                onOpenChange={setConfirming}
                title="Join this server to the swarm?"
                consequence="The mesh agent on this server redeems the invite and joins the swarm. You can leave the swarm later, but it changes this server’s network now."
                confirmLabel="Join the swarm"
                destructive={false}
                onConfirm={async () => {
                    await join()
                }}
            />
        </div>
    )
}
