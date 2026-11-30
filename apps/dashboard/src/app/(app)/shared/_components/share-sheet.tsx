'use client'

import { useState } from 'react'

import { useProjectContext } from '@/domains/tree/use-project-groups'
import { shareService } from '@/domains/topology/shared-store'
import { uniquePorts, type GrantScope, type SharedBacking, type SharedPort } from '@/domains/topology/shared'
import { useMockMutation } from '@/mocks/use-mock'

import { Checkbox, Field, FormSheet, RadioGroup, Select, TextInput } from '@deployer/ui/dashboard'

import { GrantFields, type ProjectOption } from './grant-fields'

/** Turns "5432, 6432" into ports; anything that is not a port number is reported, never guessed. */
export function parseExtraPorts(text: string): { ports: SharedPort[]; invalid: string[] } {
    const ports: SharedPort[] = []
    const invalid: string[] = []
    for (const part of text.split(',').map((item) => item.trim()).filter((item) => item !== '')) {
        const number = Number(part)
        if (Number.isInteger(number) && number >= 1 && number <= 65535) {
            ports.push({ name: `port-${String(number)}`, number, protocol: 'tcp' })
        } else {
            invalid.push(part)
        }
    }
    return { ports, invalid }
}

interface ShareInput {
    name: string
    ownerProject: ProjectOption
    description: string
    image: string
    ports: SharedPort[]
    backing: SharedBacking
    projects: ProjectOption[]
    scope: GrantScope
}

/** Make one of a real project's services global: pick it, choose the ports to share, set the first grants. */
export function ShareSheet({
    projects,
    onClose,
    onShared,
}: {
    projects: readonly ProjectOption[]
    onClose: () => void
    onShared: (id: string) => void
}) {
    const [ownerId, setOwnerId] = useState('')
    const [serviceId, setServiceId] = useState('')
    const [name, setName] = useState('')
    const [mainPort, setMainPort] = useState(true)
    const [extra, setExtra] = useState('')
    const [backing, setBacking] = useState<SharedBacking>('non-production')
    const [granted, setGranted] = useState<ReadonlySet<string>>(new Set())
    const [scope, setScope] = useState<GrantScope>('non-production')
    const [errors, setErrors] = useState<Record<string, string>>({})

    const detail = useProjectContext(ownerId)
    const services = ownerId === '' ? [] : detail.services
    const service = services.find((item) => item.id === serviceId)
    const owner = projects.find((project) => project.id === ownerId)

    const share = useMockMutation<ShareInput, string>({
        label: 'Share service',
        success: (_, variables) => `${variables.name} is now shared`,
        run: (variables) =>
            shareService({
                name: variables.name,
                description: variables.description,
                image: variables.image,
                ownerProjectId: variables.ownerProject.id,
                ownerName: variables.ownerProject.name,
                ports: variables.ports,
                backing: variables.backing,
                grants: { projects: variables.projects, scope: variables.scope },
            }),
        onSuccess: (id) => {
            onShared(id)
            onClose()
        },
    })

    const submit = () => {
        const next: Record<string, string> = {}
        if (!owner) next.owner = 'Choose the project that runs the service.'
        if (!service) next.service = 'Choose the service to share.'
        if (name.trim() === '') next.name = 'Enter a name for the shared service.'
        const extras = parseExtraPorts(extra)
        if (extras.invalid.length > 0) next.ports = `Not a port number: ${extras.invalid.join(', ')}. Use numbers from 1 to 65535.`
        const ports = uniquePorts([
            ...(mainPort && service?.port != null
                ? [
                      {
                          name: service?.type === 'database' ? 'database' : 'http',
                          number: service?.port ?? 0,
                          protocol: service?.type === 'database' ? ('tcp' as const) : ('http' as const),
                      },
                  ]
                : []),
            ...extras.ports,
        ])
        if (!next.ports && ports.length === 0) next.ports = 'Share at least one port.'
        setErrors(next)
        if (Object.keys(next).length > 0 || !owner || !service) return
        share.mutate({
            name: name.trim(),
            ownerProject: owner,
            description: `Shared from ${owner.name}.`,
            image: 'Not reported',
            ports,
            backing,
            projects: projects.filter((project) => granted.has(project.id)),
            scope,
        })
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title="Share a service"
            description="Make one of your services global so other projects can consume it under grants. The service keeps running where it is."
            submitLabel="Share service"
            pending={share.pending}
            size="lg"
            onSubmit={(event) => {
                event.preventDefault()
                submit()
            }}
        >
            <Field label="Project" {...(errors.owner ? { error: errors.owner } : {})} required>
                <Select
                    value={ownerId}
                    onValueChange={(value) => {
                        setOwnerId(value)
                        setServiceId('')
                    }}
                    placeholder="Choose a project"
                    options={projects.map((project) => ({ value: project.id, label: project.name }))}
                />
            </Field>
            <Field
                label="Service"
                {...(errors.service ? { error: errors.service } : {})}
                {...(ownerId !== '' && detail.pending ? { hint: 'Reading the group’s services.' } : {})}
                required
            >
                <Select
                    value={serviceId}
                    onValueChange={(value) => {
                        setServiceId(value)
                        const picked = services.find((item) => item.id === value)
                        if (picked && name === '') setName(`shared-${picked.name}`)
                    }}
                    placeholder={ownerId === '' ? 'Choose a project first' : 'Choose a service'}
                    disabled={ownerId === '' || services.length === 0}
                    options={services.map((item) => ({ value: item.id, label: item.name, description: item.type }))}
                />
            </Field>
            <Field label="Shared name" hint="How other projects see it." {...(errors.name ? { error: errors.name } : {})} required>
                <TextInput
                    value={name}
                    onChange={(event) => {
                        setName(event.target.value)
                    }}
                    autoComplete="off"
                />
            </Field>
            <Field label="Ports to share" group {...(errors.ports ? { error: errors.ports } : {})}>
                <div className="space-y-3">
                    {service?.port != null ? (
                        <Checkbox
                            label={`Port ${String(service?.port ?? 0)}`}
                            description="The port the service declares."
                            checked={mainPort}
                            onCheckedChange={setMainPort}
                        />
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            {service ? 'This service declares no port.' : 'Choose a service to see its port.'}
                        </p>
                    )}
                    <TextInput
                        aria-label="Other ports"
                        mono
                        placeholder="Other ports, comma separated"
                        value={extra}
                        onChange={(event) => {
                            setExtra(event.target.value)
                        }}
                    />
                </div>
            </Field>
            <Field label="Data it holds" group>
                <RadioGroup
                    value={backing}
                    onValueChange={(value) => {
                        setBacking(value as SharedBacking)
                    }}
                    options={[
                        { value: 'non-production', label: 'Non-production data', description: 'Safe to reset. Tools, caches, test databases.' },
                        { value: 'production', label: 'Production data', description: 'Real customer data. Grants to non-production are flagged.' },
                    ]}
                />
            </Field>
            <GrantFields
                projects={projects}
                selected={granted}
                onSelectedChange={setGranted}
                scope={scope}
                onScopeChange={setScope}
                backing={backing}
            />
        </FormSheet>
    )
}
