'use client'

import { useState } from 'react'

import { useCreateNetwork } from '@/domains/swarm/hooks'
import {
    defaultGateway,
    parseCidr,
    usableHosts,
    validateNetworkName,
    validateSubnet,
} from '@/domains/swarm/model'

import {
    Checkbox,
    Field,
    FormSheet,
    RadioGroup,
    TextInput,
    useFormState,
    formatNumber,
} from '@deployer/ui/dashboard'

type Values = {
    name: string
    subnet: string
}

export function CreateNetworkSheet({
    open,
    onOpenChange,
    existing,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    existing: readonly { name: string; subnet: string | null }[]
}) {
    const create = useCreateNetwork()
    const [driver, setDriver] = useState<'overlay' | 'bridge'>('overlay')
    const [attachable, setAttachable] = useState(false)
    const [encrypted, setEncrypted] = useState(false)

    const form = useFormState<Values>({
        initial: { name: '', subnet: '' },
        validate: (values) => {
            const name = validateNetworkName(
                values.name,
                existing.map((network) => network.name)
            )
            const subnet = validateSubnet(values.subnet, existing)
            return {
                ...(name === null ? {} : { name }),
                ...(subnet === null ? {} : { subnet }),
            }
        },
    })

    const close = () => {
        form.reset()
        setDriver('overlay')
        setAttachable(false)
        setEncrypted(false)
        onOpenChange(false)
    }

    const cidr = form.values.subnet.trim() === '' ? null : parseCidr(form.values.subnet)
    const subnetOk = cidr !== null && form.errors.subnet === undefined

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) close()
                else onOpenChange(true)
            }}
            title="Create network"
            description="A network lets services and containers reach each other by name."
            submitLabel="Create network"
            pending={create.pending}
            onSubmit={form.submit(async (values) => {
                try {
                    await create.mutateAsync({
                        name: values.name.trim(),
                        driver,
                        subnet: values.subnet.trim(),
                        attachable,
                        encrypted,
                    })
                    close()
                } catch {
                    // The toast already said what failed; the sheet stays open for another try.
                }
            })}
        >
            <Field label="Name" hint="Letters, numbers, dots, dashes and underscores." error={form.error('name')} required>
                <TextInput {...form.bind('name')} autoComplete="off" mono />
            </Field>

            <Field label="Driver" group>
                <RadioGroup
                    value={driver}
                    onValueChange={(value) => {
                        setDriver(value === 'bridge' ? 'bridge' : 'overlay')
                        if (value === 'bridge') setEncrypted(false)
                    }}
                    options={[
                        {
                            value: 'overlay',
                            label: 'Overlay',
                            description: 'Spans every node in the swarm. Use it for services.',
                        },
                        {
                            value: 'bridge',
                            label: 'Bridge',
                            description: 'Local to this node. Use it for standalone containers.',
                        },
                    ]}
                />
            </Field>

            <Field
                label="Subnet"
                optional
                hint={
                    subnetOk && cidr
                        ? `Gateway ${defaultGateway(cidr)}, ${formatNumber(usableHosts(cidr))} usable addresses.`
                        : 'Like 10.30.0.0/24. Leave empty and the engine picks a free block.'
                }
                error={form.error('subnet')}
            >
                <TextInput {...form.bind('subnet')} mono inputMode="decimal" autoComplete="off" placeholder="10.30.0.0/24" />
            </Field>

            <div className="space-y-4">
                <Checkbox
                    checked={attachable}
                    onCheckedChange={setAttachable}
                    label="Allow standalone containers to attach"
                    description="Without this, only services can join the network."
                />
                <Checkbox
                    checked={encrypted}
                    disabled={driver !== 'overlay'}
                    onCheckedChange={setEncrypted}
                    label="Encrypt traffic between nodes"
                    description={
                        driver === 'overlay'
                            ? 'Encrypts the overlay data plane with IPsec. It costs some throughput.'
                            : 'Only overlay networks cross nodes, so only they can be encrypted.'
                    }
                />
            </div>
        </FormSheet>
    )
}
