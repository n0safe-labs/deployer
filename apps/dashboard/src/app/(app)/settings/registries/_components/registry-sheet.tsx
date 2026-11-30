'use client'

import { useEffect, useState } from 'react'

import { PasswordInput } from '@/components/password-input'
import { useProbeRegistry, useSaveRegistry } from '@/domains/registries/hooks'
import {
    isValidUrl,
    REGISTRY_TYPES,
    type Registry,
    type RegistryType,
} from '@/domains/registries/mock-data'

import {
    Button,
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    rules,
    Select,
    Switch,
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
            type: (registry?.type ?? 'dockerhub') as RegistryType,
            name: registry?.name ?? 'Docker Hub',
            url: registry?.url ?? 'https://registry-1.docker.io',
            username: registry?.username ?? '',
            token: '',
        },
        rules: {
            name: [rules.required('Enter a name for this registry')],
            url: [rules.required('Enter the registry address')],
        },
        validate: (values) =>
            values.url !== '' && !isValidUrl(values.url)
                ? { url: 'Enter a host like registry.example.com' }
                : {},
    })
    const [skipTest, setSkipTest] = useState(false)
    const probe = useProbeRegistry(registry)
    const save = useSaveRegistry(registry)
    const { url, username, token } = form.values

    // A test result describes the values it ran with: forget it as soon as they change.
    const resetProbe = probe.reset
    useEffect(() => {
        resetProbe()
    }, [url, username, token, resetProbe])

    function changeType(next: string) {
        const preset = REGISTRY_TYPES.find((entry) => entry.value === next)
        if (preset === undefined) return
        const previous = REGISTRY_TYPES.find((entry) => entry.value === form.values.type)
        const nameWasPreset = form.values.name === '' || form.values.name === previous?.name
        form.setValues({
            type: preset.value,
            ...(preset.value === 'custom' ? {} : { url: preset.url }),
            ...(nameWasPreset ? { name: preset.name } : {}),
        })
    }

    const canTest = isValidUrl(url) && !probe.isPending

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={registry ? `Edit ${registry.name}` : 'Add a registry'}
            description="Credentials let the node pull private images. They are checked before they are saved."
            submitLabel={registry ? 'Save registry' : 'Add registry'}
            pending={save.pending}
            error={save.error ? errorMessage(save.error) : undefined}
            onSubmit={form.submit((values) => {
                save.mutate(
                    { ...values, name: values.name.trim(), url: values.url.trim(), username: values.username.trim(), skipTest },
                    { onSuccess: onClose }
                )
            })}
        >
            <Field label="Registry type" required>
                <Select
                    value={form.values.type}
                    onValueChange={changeType}
                    options={REGISTRY_TYPES.map((entry) => ({ value: entry.value, label: entry.label }))}
                />
            </Field>
            <Field label="Name" hint="How this registry is listed here." error={form.error('name')} required>
                <TextInput {...form.bind('name')} autoComplete="off" />
            </Field>
            <Field label="Address" error={form.error('url')} required>
                <TextInput {...form.bind('url')} mono inputMode="url" placeholder="https://registry.example.com" autoComplete="off" />
            </Field>
            <Field label="Username" optional hint="Leave empty for anonymous pulls of public images.">
                <TextInput {...form.bind('username')} autoComplete="off" />
            </Field>
            <Field
                label="Token or password"
                optional
                hint={registry ? 'Leave empty to keep the saved token.' : 'A personal access token works best.'}
            >
                <PasswordInput {...form.bind('token')} autoComplete="new-password" />
            </Field>

            <div className="space-y-3">
                <Button
                    type="button"
                    variant="secondary"
                    loading={probe.pending}
                    disabled={!canTest}
                    onClick={() => probe.mutate(form.values)}
                >
                    Test connection
                </Button>
                {probe.data ? (
                    <InlineAlert
                        tone={probe.data.ok ? 'info' : 'danger'}
                        title={probe.data.ok ? 'Connection works' : 'Connection refused'}
                    >
                        <p>{probe.data.detail}</p>
                    </InlineAlert>
                ) : null}
                {save.error ? (
                    <Switch
                        checked={skipTest}
                        onCheckedChange={setSkipTest}
                        label="Save even if the test fails"
                        description="The registry is marked unauthorized until a test passes."
                    />
                ) : null}
            </div>
        </FormSheet>
    )
}
