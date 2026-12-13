'use client'

import type { BuildRegistryCredential } from '@deployer/bff-contracts'
import {
    errorMessage,
    Field,
    FormSheet,
    rules,
    Switch,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import { PasswordInput } from '@/components/forms/password-input'
import { useSaveRegistryCredential } from '@/domains/builds/hooks'
import { normalizeRegistryHost, registryHostHint } from '@/domains/builds/model'

/**
 * Add or update one project's registry credential.
 *
 * The password is write-only: on update an empty field keeps the stored secret,
 * and a credential with no stored password still requires one here. The host is
 * normalized before it is sent, and the hint says what will be saved.
 */
export function RegistryCredentialSheet({
    projectId,
    credential,
    onClose,
}: {
    projectId: string
    /** The credential being edited; null adds a new one. */
    credential: BuildRegistryCredential | null
    onClose: () => void
}) {
    const form = useFormState({
        initial: {
            name: credential?.name ?? '',
            host: credential?.host ?? '',
            username: credential?.username ?? '',
            password: '',
            isActive: credential?.isActive ?? true,
        },
        rules: {
            name: [rules.required('Enter a name for this credential')],
            host: [rules.required('Enter the registry host')],
            username: [rules.required('Enter the username')],
        },
        validate: (values) => ({
            ...(values.host !== '' &&
            normalizeRegistryHost(values.host) === null
                ? { host: 'Enter a host like ghcr.io or registry.example:5000' }
                : {}),
            // Creating needs a secret; editing keeps one, but only if it exists.
            ...(credential?.hasPassword !== true && values.password === ''
                ? {
                      password:
                          'Enter the password or token for this credential',
                  }
                : {}),
        }),
    })
    const save = useSaveRegistryCredential()
    const hint = registryHostHint(form.values.host)
    const needsPassword = credential?.hasPassword !== true

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={
                credential === null
                    ? 'Add a registry credential'
                    : `Edit ${credential.name}`
            }
            description="Builds use this credential to push and pull. The password is sealed at rest and is never returned."
            submitLabel={
                credential === null ? 'Add credential' : 'Save credential'
            }
            pending={save.pending}
            error={save.error ? errorMessage(save.error) : undefined}
            onSubmit={form.submit((values) => {
                const host = normalizeRegistryHost(values.host)
                if (host === null) return
                save.mutate(
                    {
                        ...(credential === null ? {} : { id: credential.id }),
                        projectId,
                        name: values.name.trim(),
                        host,
                        username: values.username.trim(),
                        isActive: values.isActive,
                        ...(values.password === ''
                            ? {}
                            : { password: values.password }),
                    },
                    { onSuccess: onClose }
                )
            })}
        >
            <Field
                label="Name"
                hint="How this credential is listed on the project."
                error={form.error('name')}
                required
            >
                <TextInput {...form.bind('name')} autoComplete="off" />
            </Field>
            <Field
                label="Host"
                hint={
                    hint ??
                    'The host only, no scheme or path: ghcr.io or registry.example:5000.'
                }
                error={form.error('host')}
                required
            >
                <TextInput
                    {...form.bind('host')}
                    mono
                    inputMode="url"
                    placeholder="ghcr.io"
                    autoComplete="off"
                />
            </Field>
            <Field label="Username" error={form.error('username')} required>
                <TextInput {...form.bind('username')} autoComplete="off" />
            </Field>
            <Field
                label="Password or token"
                required={needsPassword}
                error={form.error('password')}
                hint={
                    credential === null
                        ? 'A personal access token works best.'
                        : credential.hasPassword
                          ? 'A password is saved. Leave this empty to keep it.'
                          : 'No password is saved for this credential; enter one or the registry will refuse it.'
                }
            >
                <PasswordInput
                    {...form.bind('password')}
                    autoComplete="new-password"
                />
            </Field>
            <Switch
                checked={form.values.isActive}
                onCheckedChange={(checked) => {
                    form.set('isActive', checked)
                }}
                label="Enabled"
                description="A disabled credential is kept but never used; pushes and private pulls fall back to the platform credential or anonymous access."
            />
        </FormSheet>
    )
}
