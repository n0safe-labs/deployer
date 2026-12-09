'use client'

import { useState } from 'react'

import type { FleetIssuedToken } from '@deployer/bff-contracts'
import {
    Button,
    CodeBlock,
    Dialog,
    DialogContent,
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    TextInput,
    Time,
    useFormState,
} from '@deployer/ui/dashboard'

import { useIssueGuest, useIssueJoinToken } from '@/domains/fleet/hooks'

const COPY = {
    node: {
        button: 'Add a node',
        title: 'Add a node',
        description:
            'Issue a single-use token, then run the join command on the new machine and paste the token when it asks.',
        submit: 'Issue join token',
        ttlLabel: 'Valid for (minutes)',
        ttlHint:
            'From 1 to 60. The token is single use and expires on its own.',
        max: 60,
        revealTitle: 'Join token',
    },
    guest: {
        button: 'Add a guest',
        title: 'Add a guest',
        description:
            'A guest is a time-boxed member, such as a contractor’s laptop. The token is spent the first time it is redeemed.',
        submit: 'Issue guest admission',
        ttlLabel: 'Valid for (minutes)',
        ttlHint:
            'From 1 to 60. The node-agent caps an admission token at one hour.',
        max: 60,
        revealTitle: 'Guest token',
    },
} as const

/**
 * Issue a join token (a node) or a guest admission, then show the secret ONCE.
 * The token is kept only in this component's state: closing the dialog forgets it.
 */
export function IssueTokenButton({
    kind,
    variant = 'secondary',
}: {
    kind: 'node' | 'guest'
    variant?: 'primary' | 'secondary'
}) {
    const copy = COPY[kind]
    const [open, setOpen] = useState(false)
    const [issued, setIssued] = useState<FleetIssuedToken | null>(null)
    const joinToken = useIssueJoinToken()
    const guest = useIssueGuest()
    const active = kind === 'node' ? joinToken : guest

    const form = useFormState({
        initial: { ttl: kind === 'node' ? '15' : '60', nodeId: '' },
        rules: {
            ttl: [
                (value: string) => {
                    const ttl = Number(value)
                    return value.trim() !== '' &&
                        Number.isInteger(ttl) &&
                        ttl >= 1 &&
                        ttl <= copy.max
                        ? undefined
                        : `Enter a whole number from 1 to ${String(copy.max)}`
                },
            ],
            nodeId: [
                (value: string) =>
                    value.trim().length > 128
                        ? 'Use at most 128 characters'
                        : undefined,
            ],
        },
    })

    const submit = form.submit((values) => {
        const ttl = Number(values.ttl)
        if (!Number.isInteger(ttl) || ttl < 1 || ttl > copy.max) {
            form.setServerErrors({
                ttl: `Enter a whole number from 1 to ${String(copy.max)}`,
            })
            return
        }
        const nodeId = values.nodeId.trim()
        const onSuccess = (data: FleetIssuedToken) => {
            setIssued(data)
            setOpen(false)
            form.reset()
        }
        if (kind === 'node') {
            joinToken.mutate(
                { ttlMinutes: ttl, ...(nodeId === '' ? {} : { nodeId }) },
                { onSuccess }
            )
        } else {
            guest.mutate(
                { ttlMinutes: ttl, ...(nodeId === '' ? {} : { nodeId }) },
                { onSuccess }
            )
        }
    })

    return (
        <>
            <Button
                variant={variant}
                onClick={() => {
                    setOpen(true)
                }}
            >
                {copy.button}
            </Button>

            <FormSheet
                open={open}
                onOpenChange={(next) => {
                    if (!next) form.reset()
                    setOpen(next)
                }}
                title={copy.title}
                description={copy.description}
                submitLabel={copy.submit}
                pending={active.pending}
                onSubmit={submit}
                error={active.error ? errorMessage(active.error) : undefined}
            >
                <Field
                    label={copy.ttlLabel}
                    hint={copy.ttlHint}
                    error={form.error('ttl')}
                    required
                >
                    <TextInput
                        {...form.bind('ttl')}
                        inputMode="numeric"
                        autoComplete="off"
                    />
                </Field>
                <Field
                    label="Node id"
                    optional
                    error={form.error('nodeId')}
                    hint={
                        kind === 'node'
                            ? 'Bind the token to one node id when you already know which machine is joining. Leave empty for any node.'
                            : 'Bind the guest admission to one node id. Leave empty for any node.'
                    }
                >
                    <TextInput
                        {...form.bind('nodeId')}
                        mono
                        autoComplete="off"
                    />
                </Field>
            </FormSheet>

            <Dialog
                open={issued !== null}
                onOpenChange={(next) => {
                    if (!next) setIssued(null)
                }}
            >
                <DialogContent
                    title={copy.revealTitle}
                    description="Copy it now. It is shown once and cannot be read again."
                    size="md"
                    footer={
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setIssued(null)
                            }}
                        >
                            Close
                        </Button>
                    }
                >
                    {issued === null ? null : (
                        <div className="space-y-4">
                            {kind === 'node' ? (
                                <CodeBlock
                                    label="Join command"
                                    code={`deployer join ${window.location.origin}`}
                                />
                            ) : null}
                            <CodeBlock label="Token" code={issued.token} wrap />
                            <p className="text-muted-foreground text-sm">
                                Expires <Time value={issued.expiresAt} />.
                            </p>
                            <InlineAlert tone="info">
                                If the token leaks, revoke it from the
                                membership page before it expires.
                            </InlineAlert>
                        </div>
                    )}
                </DialogContent>
            </Dialog>
        </>
    )
}
