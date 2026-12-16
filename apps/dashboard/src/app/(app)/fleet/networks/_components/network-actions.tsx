'use client'

import { useState } from 'react'

import type { FleetNetwork } from '@/domains/fleet/hooks/swarm-hooks'
import {
    ConfirmDialog,
    Field,
    FormSheet,
    InlineAlert,
    Select,
    TextInput,
    errorMessage,
} from '@deployer/ui/dashboard'

import {
    useConnectDockerNetwork,
    useDisconnectDockerNetwork,
    useNetworkContainerChoices,
    useRemoveDockerNetwork,
} from '@/domains/fleet/hooks/network-hooks'
import { parseNetworkAliases } from '@/domains/fleet/models/network-ops-model'

export function ConnectContainerSheet({
    network,
    onClose,
}: {
    network: FleetNetwork
    onClose: () => void
}) {
    const containers = useNetworkContainerChoices()
    const connect = useConnectDockerNetwork()
    const [containerId, setContainerId] = useState('')
    const [aliases, setAliases] = useState('')
    const options = (containers.data?.items ?? []).map((container) => ({
        value: container.id,
        label: container.name,
        description: container.status,
    }))
    return (
        <FormSheet
            open
            onOpenChange={(next) => {
                if (!next && !connect.isPending) onClose()
            }}
            title={`Connect a container to ${network.name}`}
            description="Attaches a container to this network. Use aliases to give it a DNS name on the network."
            submitLabel="Connect container"
            pending={connect.isPending}
            submitDisabled={containerId === ''}
            onSubmit={(event) => {
                event.preventDefault()
                if (containerId === '') return
                const parsedAliases = parseNetworkAliases(aliases)
                connect.mutate(
                    {
                        networkIdOrName: network.name,
                        containerId,
                        ...(parsedAliases.length === 0
                            ? {}
                            : { aliases: parsedAliases }),
                    },
                    {
                        onSuccess: () => {
                            onClose()
                        },
                    }
                )
            }}
            error={connect.error ? errorMessage(connect.error) : undefined}
        >
            {containers.isError ? (
                <InlineAlert tone="danger" title="Could not list containers">
                    {errorMessage(containers.error)}
                </InlineAlert>
            ) : null}
            <Field label="Container" required>
                <Select
                    value={containerId === '' ? undefined : containerId}
                    onValueChange={setContainerId}
                    options={options}
                    placeholder={
                        containers.isPending
                            ? 'Reading containers…'
                            : 'Choose a container'
                    }
                    disabled={containers.isPending || options.length === 0}
                />
            </Field>
            <Field
                label="Aliases"
                hint="Optional, comma or space separated."
                optional
            >
                <TextInput
                    value={aliases}
                    onChange={(event) => {
                        setAliases(event.target.value)
                    }}
                    mono
                    autoComplete="off"
                />
            </Field>
        </FormSheet>
    )
}

export function DisconnectContainerSheet({
    network,
    onClose,
}: {
    network: FleetNetwork
    onClose: () => void
}) {
    const disconnect = useDisconnectDockerNetwork()
    const [containerId, setContainerId] = useState(
        network.attachments[0]?.containerId ?? network.attachments[0]?.id ?? ''
    )
    const options = network.attachments.map((attachment) => ({
        value: attachment.containerId ?? attachment.id,
        label: attachment.name,
        description: attachment.containerId ?? attachment.id,
    }))
    return (
        <FormSheet
            open
            onOpenChange={(next) => {
                if (!next && !disconnect.isPending) onClose()
            }}
            title={`Disconnect a container from ${network.name}`}
            description="Removes the container's endpoint from this network. The container keeps running."
            submitLabel="Disconnect container"
            pending={disconnect.isPending}
            submitDisabled={containerId === ''}
            onSubmit={(event) => {
                event.preventDefault()
                if (containerId === '') return
                disconnect.mutate(
                    {
                        networkIdOrName: network.name,
                        containerId,
                    },
                    {
                        onSuccess: () => {
                            onClose()
                        },
                    }
                )
            }}
            error={
                disconnect.error ? errorMessage(disconnect.error) : undefined
            }
        >
            {options.length === 0 ? (
                <InlineAlert tone="info" title="Nothing attached">
                    No container is attached to this network.
                </InlineAlert>
            ) : (
                <Field label="Container" required>
                    <Select
                        value={containerId}
                        onValueChange={setContainerId}
                        options={options}
                    />
                </Field>
            )}
        </FormSheet>
    )
}

export function RemoveNetworkDialog({
    network,
    onClose,
}: {
    network: FleetNetwork
    onClose: () => void
}) {
    const remove = useRemoveDockerNetwork()
    return (
        <ConfirmDialog
            open
            onOpenChange={(next) => {
                if (!next) {
                    remove.reset()
                    onClose()
                }
            }}
            title={`Remove the network ${network.name}?`}
            consequence={`Deletes the Docker network ${network.name} from this node's engine. It must have no attached containers. This cannot be undone.`}
            confirmLabel="Remove network"
            confirmPhrase={network.name}
            pending={remove.isPending}
            onConfirm={() =>
                remove.mutateAsync({ networkIdOrName: network.name })
            }
        >
            {remove.error === null ? null : (
                <InlineAlert tone="danger" title="The network was not removed">
                    {errorMessage(remove.error)}
                </InlineAlert>
            )}
        </ConfirmDialog>
    )
}
