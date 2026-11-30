'use client'

import { PasswordInput } from '@/components/password-input'
import { useSaveRegistry } from '@/domains/registries/hooks'
import {
    hostOf,
    isValidHost,
    REGISTRY_TYPES,
    type Registry,
    type RegistryType,
} from '@/domains/registries/model'

import {
    errorMessage,
    Field,
    FormSheet,
    rules,
    Select,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

/** Add or edit a registry. Mounted only while open, with a `key` per target, so state starts fresh. */
export function RegistrySheet({
    registry,
    onClose,
}: {
    /** The registry being edited; null adds a new one. */
    registry: Registry | null
    onClose: () => void
}) {
    const form = useFormState({
        initial: {
            type: (registry?.kind ?? 'dockerhub') as RegistryType,
            name: registry?.name ?? 'Docker Hub',
            host: registry?.host ?? 'docker.io',
            username: registry?.username ?? '',
            password: '',
        },
        rules: {
            name: [rules.required('Enter a name for this registry')],
            host: [rules.required('Enter the registry address')],
            username: [rules.required('Enter the username for this credential')],
        },
        validate: (values) => ({
            ...(values.host !== '' && !isValidHost(values.host)
                ? { host: 'Enter a host like registry.example.com' }
                : {}),
            // Fleet requires a token to create a credential; an edit may keep the stored one.
            ...(registry === null && values.password === ''
                ? { password: 'Enter the token for this credential' }
                : {}),
        }),
    })
    const save = useSaveRegistry(registry, onClose)

    function changeType(next: string) {
        const preset = REGISTRY_TYPES.find((entry) => entry.value === next)
        if (preset === undefined) return
        const previous = REGISTRY_TYPES.find(
            (entry) => entry.value === form.values.type
        )
        const nameWasPreset =
            form.values.name === '' || form.values.name === previous?.name
        form.setValues({
            type: preset.value,
            ...(preset.value === 'custom' ? {} : { host: preset.host }),
            ...(nameWasPreset ? { name: preset.name } : {}),
        })
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={registry ? `Edit ${registry.name}` : 'Add a registry'}
            description="Credentials let the node pull private images. The token is encrypted at rest and never returned."
            submitLabel={registry ? 'Save registry' : 'Add registry'}
            pending={save.pending}
            error={save.error ? errorMessage(save.error) : undefined}
            onSubmit={form.submit((values) => {
                save.mutate({
                    ...values,
                    name: values.name.trim(),
                    host: hostOf(values.host),
                    username: values.username.trim(),
                })
            })}
        >
            <Field label="Registry type" required>
                <Select
                    value={form.values.type}
                    onValueChange={changeType}
                    options={REGISTRY_TYPES.map((entry) => ({
                        value: entry.value,
                        label: entry.label,
                    }))}
                />
            </Field>
            <Field
                label="Name"
                hint="How this registry is listed here."
                error={form.error('name')}
                required
            >
                <TextInput {...form.bind('name')} autoComplete="off" />
            </Field>
            <Field label="Address" error={form.error('host')} required>
                <TextInput
                    {...form.bind('host')}
                    mono
                    inputMode="url"
                    placeholder="registry.example.com"
                    autoComplete="off"
                />
            </Field>
            <Field label="Username" error={form.error('username')} required>
                <TextInput {...form.bind('username')} autoComplete="off" />
            </Field>
            <Field
                label="Token or password"
                required={registry === null}
                error={form.error('password')}
                hint={
                    registry
                        ? 'Leave empty to keep the saved token.'
                        : 'A personal access token works best.'
                }
            >
                <PasswordInput
                    {...form.bind('password')}
                    autoComplete="new-password"
                />
            </Field>
        </FormSheet>
    )
}
