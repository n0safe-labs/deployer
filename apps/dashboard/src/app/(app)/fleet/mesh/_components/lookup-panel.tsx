'use client'

import { useState, type ReactNode, type SyntheticEvent } from 'react'

import {
    Button,
    Field,
    InlineAlert,
    KeyValueList,
    MonoId,
    Panel,
    TextInput,
    errorMessage,
} from '@deployer/ui/dashboard'

import { toPercent } from '@/domains/fleet/models/labels'
import { useMeshLookup } from '@/domains/fleet/hooks/mesh-hooks'
import { lookupSentence } from '@/domains/fleet/models/mesh-model'
import { AppLink } from '@/lib/nav/app-link'
import { FleetNodesNodeId } from '@/routes'

/**
 * Which replica a call about a service (and optionally a key) would reach. Submit-once: the
 * answer is shown in place, so there is no toast and no polling.
 */
export function LookupPanel() {
    const { result, pending, error, lookup } = useMeshLookup()
    const [service, setService] = useState('')
    const [key, setKey] = useState('')
    const [asked, setAsked] = useState<{
        service: string
        key: string | null
    } | null>(null)

    const trimmedService = service.trim()
    const trimmedKey = key.trim()

    const submit = (event: SyntheticEvent<HTMLFormElement>) => {
        event.preventDefault()
        if (trimmedService === '') return
        const nextKey = trimmedKey === '' ? null : trimmedKey
        setAsked({ service: trimmedService, key: nextKey })
        lookup({
            service: trimmedService,
            ...(nextKey === null ? {} : { key: nextKey }),
        })
    }

    const askedService = asked?.service ?? trimmedService
    const askedKey = asked?.key ?? null

    let answer: ReactNode
    if (error !== null) {
        answer = (
            <InlineAlert tone="warn" title="The lookup did not run">
                {errorMessage(error)}
            </InlineAlert>
        )
    } else if (pending) {
        answer = (
            <p role="status" className="text-muted-foreground text-sm">
                Looking up {askedService}
                {askedKey === null ? '' : `/${askedKey}`}…
            </p>
        )
    } else if (result === null) {
        answer = (
            <p className="text-muted-foreground text-sm">
                Name a service, and a key when the request carries one, to see
                which replica it would reach.
            </p>
        )
    } else if (!result.found || result.replica === null) {
        answer = (
            <InlineAlert
                tone="info"
                title={result.found ? 'No replica was named' : 'No replica'}
            >
                {lookupSentence({
                    ...result,
                    service: askedService,
                    key: askedKey,
                })}
            </InlineAlert>
        )
    } else {
        const replica = result.replica
        answer = (
            <div className="space-y-3">
                <p role="status" className="text-sm">
                    {lookupSentence({
                        ...result,
                        service: askedService,
                        key: askedKey,
                    })}
                </p>
                <KeyValueList
                    items={[
                        { label: 'Service', value: replica.service },
                        {
                            label: 'Replica',
                            value: (
                                <MonoId
                                    value={replica.replicaId}
                                    short={12}
                                    label="replica id"
                                />
                            ),
                        },
                        {
                            label: 'Node',
                            value: (
                                <AppLink
                                    href={FleetNodesNodeId({
                                        nodeId: replica.nodeId,
                                    })}
                                    className="hover:underline"
                                >
                                    <MonoId
                                        value={replica.nodeId}
                                        short={12}
                                        copy={false}
                                        label="node id"
                                    />
                                </AppLink>
                            ),
                        },
                        {
                            label: 'Load',
                            value: `${String(toPercent(replica.load) ?? 0)}%`,
                        },
                        {
                            label: 'Keys',
                            value:
                                replica.keys.length === 0 ? (
                                    'None'
                                ) : (
                                    <span className="font-mono text-xs">
                                        {replica.keys.join(', ')}
                                    </span>
                                ),
                        },
                    ]}
                />
            </div>
        )
    }

    return (
        <Panel
            title="Lookup"
            description="The directory answers where a call about a service key would land, and why."
            padded
        >
            <div className="space-y-4">
                <form onSubmit={submit} className="space-y-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field
                            label="Service"
                            required
                            hint="The service name a request would carry."
                        >
                            <TextInput
                                value={service}
                                onChange={(event) => {
                                    setService(event.target.value)
                                }}
                                mono
                                autoComplete="off"
                                placeholder="api"
                            />
                        </Field>
                        <Field
                            label="Key"
                            optional
                            hint="A deployment, session or stream key."
                        >
                            <TextInput
                                value={key}
                                onChange={(event) => {
                                    setKey(event.target.value)
                                }}
                                mono
                                autoComplete="off"
                                placeholder="deploy-1"
                            />
                        </Field>
                    </div>
                    <Button
                        type="submit"
                        variant="primary"
                        disabled={trimmedService === ''}
                        loading={pending}
                    >
                        Look up
                    </Button>
                </form>
                {answer}
            </div>
        </Panel>
    )
}
