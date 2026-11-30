'use client'

import { useState, useSyncExternalStore } from 'react'

import {
    useCreateDeployHook,
    useDeployHook,
    useRevokeDeployHook,
    useRotateDeployHook,
} from '@/domains/service-config/hooks'
import type { ServiceIdentity } from '@/domains/service-config/model'
import { PreviewBadge } from '@/mocks/preview-note'

import {
    Button,
    CodeBlock,
    ConfirmDialog,
    CopyButton,
    EmptyState,
    KeyValueList,
    Panel,
    ReadError,
    SkeletonCard,
    Time,
} from '@deployer/ui/dashboard'

const FALLBACK_ORIGIN = 'https://deployer.example.com'

const subscribeNever = () => () => undefined

/** The page's origin on the client, empty on the server so the first render matches. */
function useOrigin(): string {
    const origin = useSyncExternalStore(
        subscribeNever,
        () => window.location.origin,
        () => ''
    )
    return origin === '' ? FALLBACK_ORIGIN : origin
}

function mask(token: string): string {
    return `dph_${'•'.repeat(24)}${token.slice(-4)}`
}

export function DeployHookPanel({
    serviceId,
    identity,
}: {
    serviceId: string
    identity: ServiceIdentity
}) {
    const hook = useDeployHook(serviceId, identity)
    const rotate = useRotateDeployHook(serviceId, identity)
    const create = useCreateDeployHook(serviceId, identity)
    const revoke = useRevokeDeployHook(serviceId, identity)
    const origin = useOrigin()
    const [revealed, setRevealed] = useState(false)
    const [confirm, setConfirm] = useState<'rotate' | 'revoke' | null>(null)

    const url = `${origin}/api/hooks/deploy/${serviceId}`
    const data = hook.data

    let body
    if (!data) {
        body = hook.isPending ? (
            <div className="p-4">
                <SkeletonCard lines={3} />
            </div>
        ) : (
            <ReadError what="the deploy hook" onRetry={() => void hook.refetch()} />
        )
    } else if (data.token === null) {
        body = (
            <EmptyState
                title="No deploy hook"
                hint="Create one to start a deploy from CI or a script with a single HTTP call."
                action={
                    <Button
                        variant="primary"
                        loading={create.pending}
                        onClick={() => {
                            create.mutate()
                        }}
                    >
                        Create deploy hook
                    </Button>
                }
            />
        )
    } else {
        const token = data.token
        const shownToken = revealed ? token : mask(token)
        const command = (secret: string) =>
            `curl -X POST "${url}" \\\n  -H "Authorization: Bearer ${secret}"`
        body = (
            <div className="space-y-4 p-4">
                <KeyValueList
                    items={[
                        { label: 'URL', value: url, mono: true },
                        {
                            label: 'Token',
                            value: (
                                <span className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono text-sm break-all">{shownToken}</span>
                                    <Button
                                        size="sm"
                                        variant="quiet"
                                        onClick={() => {
                                            setRevealed((current) => !current)
                                        }}
                                    >
                                        {revealed ? 'Hide token' : 'Show token'}
                                    </Button>
                                    <CopyButton value={token} label="deploy token" />
                                </span>
                            ),
                        },
                        { label: 'Created', value: <Time value={data.createdAt} /> },
                        {
                            label: 'Token rotated',
                            value: data.rotatedAt ? <Time value={data.rotatedAt} /> : 'Never',
                        },
                        {
                            label: 'Last used',
                            value: data.lastTriggeredAt ? <Time value={data.lastTriggeredAt} /> : 'Never',
                        },
                    ]}
                />
                <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-medium">Trigger a deploy with curl</h3>
                        <span className="text-muted-foreground inline-flex items-center gap-1 text-sm">
                            Copy with the real token
                            <CopyButton value={command(token)} label="curl command" />
                        </span>
                    </div>
                    <CodeBlock
                        label="curl command"
                        copy={false}
                        wrap
                        maxHeight="12rem"
                        code={command(shownToken)}
                    />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        onClick={() => {
                            setConfirm('rotate')
                        }}
                    >
                        Rotate token
                    </Button>
                    <Button
                        variant="danger"
                        onClick={() => {
                            setConfirm('revoke')
                        }}
                    >
                        Revoke hook
                    </Button>
                </div>
            </div>
        )
    }

    return (
        <>
            <Panel
                title="Deploy hook"
                description="A URL and token that start a deploy of this service. Keep the token secret: anyone who has it can deploy."
                actions={<PreviewBadge />}
            >
                {body}
            </Panel>
            <ConfirmDialog
                open={confirm === 'rotate'}
                onOpenChange={(open) => {
                    if (!open) setConfirm(null)
                }}
                title="Rotate the deploy token?"
                consequence="The current token stops working at once. Update your CI and any script with the new one."
                confirmLabel="Rotate token"
                pending={rotate.pending}
                onConfirm={() => {
                    setRevealed(false)
                    return rotate.mutateAsync()
                }}
            />
            <ConfirmDialog
                open={confirm === 'revoke'}
                onOpenChange={(open) => {
                    if (!open) setConfirm(null)
                }}
                title="Revoke the deploy hook?"
                consequence="Calls to the hook fail until you create a new one. Services already deployed are not affected."
                confirmLabel="Revoke hook"
                destructive
                pending={revoke.pending}
                onConfirm={() => {
                    setRevealed(false)
                    return revoke.mutateAsync()
                }}
            />
        </>
    )
}
