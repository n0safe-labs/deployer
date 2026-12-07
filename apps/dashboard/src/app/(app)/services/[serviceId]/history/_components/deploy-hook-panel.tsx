'use client'

import { useState, useSyncExternalStore } from 'react'

import {
    Button,
    CodeBlock,
    ConfirmDialog,
    CopyButton,
    EmptyState,
    InlineAlert,
    KeyValueList,
    Panel,
    ReadError,
    SkeletonCard,
    Time,
} from '@deployer/ui/dashboard'

import {
    useCreateDeployHook,
    useDeployHook,
    useRevokeDeployHook,
    useRotateDeployHook,
} from '@/domains/service-config/hooks'

const FALLBACK_ORIGIN = 'https://deployer.example.com/api'

const subscribeNever = () => () => undefined

/** The API origin on the client, empty on the server so the first render matches. */
function useApiOrigin(): string {
    const origin = useSyncExternalStore(
        subscribeNever,
        () => `${window.location.origin}/api`,
        () => ''
    )
    return origin === '' ? FALLBACK_ORIGIN : origin
}

export function DeployHookPanel({ serviceId }: { serviceId: string }) {
    const hook = useDeployHook(serviceId)
    const rotate = useRotateDeployHook(serviceId)
    const create = useCreateDeployHook(serviceId)
    const revoke = useRevokeDeployHook(serviceId)
    const origin = useApiOrigin()
    const [token, setToken] = useState<string | null>(null)
    const [confirm, setConfirm] = useState<'rotate' | 'revoke' | null>(null)

    const url = `${origin}/deployments/hooks/${serviceId}`
    const data = hook.data

    let body
    if (!data) {
        body = hook.isPending ? (
            <div className="p-4">
                <SkeletonCard lines={3} />
            </div>
        ) : (
            <ReadError
                what="the deploy hook"
                onRetry={() => void hook.refetch()}
            />
        )
    } else if (!data.enabled && token === null) {
        body = (
            <EmptyState
                title="No deploy hook"
                hint="Create one to start a deploy from CI or a script with a single HTTP call."
                action={
                    <Button
                        variant="primary"
                        loading={create.pending}
                        onClick={() => {
                            create.mutate(undefined, {
                                onSuccess: (created) => {
                                    setToken(created.token)
                                },
                            })
                        }}
                    >
                        Create deploy hook
                    </Button>
                }
            />
        )
    } else {
        const command = `curl -X POST "${url}" \\\n  -H "X-Deploy-Hook-Token: ${token ?? '<token>'}"`
        body = (
            <div className="space-y-4 p-4">
                <KeyValueList
                    items={[
                        { label: 'URL', value: url, mono: true },
                        {
                            label: 'Token prefix',
                            value:
                                data.prefix === null ? (
                                    'Not recorded'
                                ) : (
                                    <span className="font-mono text-sm">
                                        {data.prefix}…
                                    </span>
                                ),
                        },
                        {
                            label: 'Token rotated',
                            value: data.rotatedAt ? (
                                <Time value={data.rotatedAt} />
                            ) : (
                                'Never'
                            ),
                        },
                    ]}
                />
                {token === null ? (
                    <InlineAlert
                        tone="info"
                        title="The token is not stored in readable form"
                    >
                        Rotate the token to issue a new one; it is shown once,
                        immediately after the rotation.
                    </InlineAlert>
                ) : (
                    <div className="space-y-2">
                        <InlineAlert tone="warn" title="Copy this token now">
                            It is shown once and cannot be read back.
                        </InlineAlert>
                        <span className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-sm break-all">
                                {token}
                            </span>
                            <CopyButton value={token} label="deploy token" />
                        </span>
                        <CodeBlock
                            label="curl command"
                            copy={false}
                            wrap
                            lang="shell"
                            maxHeight="12rem"
                            code={command}
                        />
                    </div>
                )}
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
                    setToken(null)
                    return rotate.mutateAsync(undefined, {
                        onSuccess: (rotated) => {
                            setToken(rotated.token)
                        },
                    })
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
                    setToken(null)
                    return revoke.mutateAsync()
                }}
            />
        </>
    )
}
