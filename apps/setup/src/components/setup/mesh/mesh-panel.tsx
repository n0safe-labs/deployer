'use client'

import { RefreshCw } from 'lucide-react'
import { useState } from 'react'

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

import { getErrorMessage } from '@/lib/setup/core/errors'
import {
    useIssueMeshToken,
    useJoinMesh,
    useMeshStatus,
} from '@/lib/setup/core/hooks'

/**
 * This node's mesh state, and the two things an operator can do about it: join a swarm with an
 * invite, or mint an invite for another node.
 *
 * It asks the node's own agent, not the platform, so it works BEFORE the platform exists: a bare
 * node can join a running swarm during onboarding. Nothing polls. The state is read when the
 * section opens, and again when the operator refreshes or a join succeeds.
 */
export function MeshPanel() {
    const status = useMeshStatus()
    const join = useJoinMesh()
    const issue = useIssueMeshToken()
    const [token, setToken] = useState('')
    const [confirming, setConfirming] = useState(false)

    const data = status.data
    const swarm = data?.swarm ?? null
    const joined = join.data
    const invite = issue.data?.token

    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                {status.isPending ? (
                    <StatusMark tone="motion" word="Reading mesh state" />
                ) : status.isError ? (
                    <StatusMark tone="fault" word="Not checked" />
                ) : !data?.available ? (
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
                    loading={status.isFetching}
                    iconStart={<RefreshCw aria-hidden />}
                    onClick={() => {
                        void status.refetch()
                    }}
                >
                    Refresh
                </Button>
            </div>

            {status.isError ? (
                <NotChecked
                    sources={['the mesh state']}
                    onRetry={() => {
                        void status.refetch()
                    }}
                >
                    {getErrorMessage(status.error)}
                </NotChecked>
            ) : null}

            {data !== undefined && !data.available ? (
                <p className="text-muted-foreground">
                    No mesh agent answered on this node, so it runs standalone.
                    Start the agent to join a swarm.
                </p>
            ) : null}

            {data?.available ? (
                <>
                    <KeyValueList
                        items={[
                            { label: 'Agent', value: data.agentId, mono: true },
                            {
                                label: 'Interface',
                                value: data.interfaceUp ? 'Up' : 'Down',
                            },
                            {
                                label: 'Mesh address',
                                value: data.meshAddress,
                                mono: true,
                            },
                            {
                                label: 'Platform node',
                                value: data.nodeId,
                                mono: true,
                                hidden: data.nodeId === null,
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
                    loading={join.isPending}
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
                {joined !== undefined && !joined.joined ? (
                    <InlineAlert
                        tone="danger"
                        title="The swarm refused this invite"
                    >
                        {joined.reason ??
                            'No reason was given. Check the token and try again.'}
                    </InlineAlert>
                ) : null}
                {join.isError ? (
                    <InlineAlert
                        tone="danger"
                        title="Could not reach the mesh agent"
                    >
                        {getErrorMessage(join.error)}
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
                        loading={issue.isPending}
                        onClick={() => {
                            issue.reset()
                            issue.mutate({})
                        }}
                    >
                        Create an invite
                    </Button>
                </div>
                {typeof invite === 'string' ? (
                    <CodeBlock code={invite} label="Invite token" wrap />
                ) : null}
                {issue.data !== undefined && invite === null ? (
                    <InlineAlert tone="warn" title="No invite was issued">
                        This node’s mesh agent is not answering. Check that it
                        is running, then try again.
                    </InlineAlert>
                ) : null}
                {issue.isError ? (
                    <InlineAlert
                        tone="danger"
                        title="Could not create an invite"
                    >
                        {getErrorMessage(issue.error)}
                    </InlineAlert>
                ) : null}
            </div>

            <ConfirmDialog
                open={confirming}
                onOpenChange={setConfirming}
                title="Join this server to the swarm?"
                consequence="The mesh agent on this server redeems the invite and joins the swarm. You can leave the swarm later, but it changes this server’s network now."
                confirmLabel="Join the swarm"
                destructive={false}
                onConfirm={async () => {
                    await join.mutateAsync({ token: token.trim() })
                    setToken('')
                }}
            />
        </div>
    )
}
