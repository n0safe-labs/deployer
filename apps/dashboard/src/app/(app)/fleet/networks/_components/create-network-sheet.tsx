'use client'

import {
    Field,
    FormSheet,
    Select,
    Switch,
    TextInput,
    errorMessage,
    useFormState,
} from '@deployer/ui/dashboard'

import { useCreateDockerNetwork } from '@/domains/fleet/hooks/network-hooks'
import {
    DOCKER_NETWORK_DRIVERS,
    createNetworkInputFromDraft,
    networkNameProblem,
    networkSubnetProblem,
    type DockerNetworkDriver,
} from '@/domains/fleet/models/network-ops-model'

/** Create a bridge/overlay network with optional subnet, internal and attachable flags. */
export function CreateNetworkSheet({
    existingNames,
    onClose,
}: {
    existingNames: readonly string[]
    onClose: () => void
}) {
    const create = useCreateDockerNetwork()
    const form = useFormState({
        initial: {
            name: '',
            driver: 'bridge' as DockerNetworkDriver,
            subnet: '',
            internal: false,
            attachable: true,
        },
        rules: {
            name: [
                (value: string) =>
                    networkNameProblem(value, existingNames) ?? undefined,
            ],
            subnet: [
                (value: string) => networkSubnetProblem(value) ?? undefined,
            ],
        },
    })
    return (
        <FormSheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title="Create network"
            description="Creates a Docker network on this node's engine. Bridge is local to the node; overlay spans a swarm."
            submitLabel="Create network"
            pending={create.isPending}
            onSubmit={form.submit((values) => {
                const input = createNetworkInputFromDraft({
                    name: values.name,
                    driver: values.driver,
                    subnet: values.subnet,
                    internal: values.internal,
                    attachable: values.attachable,
                })
                if (input === null) return
                create.mutate(input, {
                    onSuccess: () => {
                        onClose()
                    },
                })
            })}
            error={create.error ? errorMessage(create.error) : undefined}
        >
            <Field label="Name" error={form.error('name')} required>
                <TextInput
                    {...form.bind('name')}
                    mono
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                />
            </Field>
            <Field label="Driver" required>
                <Select
                    value={form.values.driver}
                    onValueChange={(next) => {
                        form.set('driver', next as DockerNetworkDriver)
                    }}
                    options={DOCKER_NETWORK_DRIVERS.map((driver) => ({
                        value: driver,
                        label: driver,
                    }))}
                />
            </Field>
            <Field
                label="Subnet"
                hint="Optional IPv4 CIDR, for example 172.30.0.0/24."
                error={form.error('subnet')}
                optional
            >
                <TextInput
                    {...form.bind('subnet')}
                    mono
                    autoComplete="off"
                    placeholder="172.30.0.0/24"
                />
            </Field>
            <Switch
                checked={form.values.internal}
                onCheckedChange={(next) => {
                    form.set('internal', next)
                }}
                label="Internal"
                description="No external route to the network."
            />
            <Switch
                checked={form.values.attachable}
                onCheckedChange={(next) => {
                    form.set('attachable', next)
                }}
                label="Attachable"
                description="Standalone containers can attach to an overlay network."
            />
        </FormSheet>
    )
}
