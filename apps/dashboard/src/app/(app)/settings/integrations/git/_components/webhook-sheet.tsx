'use client'

import type { GitProviderConnection } from '@deployer/bff-contracts/modules/previews'
import {
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    TextInput,
    rules,
    useFormState,
} from '@deployer/ui/dashboard'

import { useRegisterGitWebhook } from '@/domains/previews/git-connections/hooks'

/**
 * Register the provider-side webhook for one repository.
 *
 * The platform cannot invent the address the provider must reach: a platform
 * without a public base URL answers with a refusal reason, which the toast and
 * this sheet show instead of pretending the registration happened.
 */
export function WebhookSheet({
    connection,
    open,
    onClose,
}: {
    connection: GitProviderConnection
    open: boolean
    onClose: () => void
}) {
    const form = useFormState<{ repositoryFullName: string }>({
        initial: { repositoryFullName: '' },
        rules: {
            repositoryFullName: [
                rules.required('Enter the repository as owner/name'),
            ],
        },
    })
    const register = useRegisterGitWebhook()

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    form.reset()
                    register.reset()
                    onClose()
                }
            }}
            title={`Register a webhook for ${connection.name}`}
            description="The provider will call this platform when a pull request opens, updates or closes. Registration needs a repository and a public base URL the provider can reach."
            submitLabel="Register webhook"
            pending={register.pending}
            error={register.error ? errorMessage(register.error) : undefined}
            onSubmit={form.submit((values) => {
                register.mutate(
                    {
                        params: { id: connection.id },
                        body: {
                            repositoryFullName:
                                values.repositoryFullName.trim(),
                        },
                    },
                    {
                        onSuccess: (registration) => {
                            if (!registration.registered) return
                            form.reset()
                            onClose()
                        },
                    }
                )
            })}
        >
            <Field
                label="Repository"
                hint="Exactly as the provider names it, for example acme/api."
                error={form.error('repositoryFullName')}
                required
            >
                <TextInput
                    {...form.bind('repositoryFullName')}
                    mono
                    placeholder="owner/repository"
                    autoComplete="off"
                />
            </Field>

            {connection.webhookUrl === null ? (
                <InlineAlert tone="info" title="No webhook URL recorded yet">
                    The platform records the address it asks the provider to
                    call. Without a public base URL the registration is refused
                    with a reason; the connection itself stays usable.
                </InlineAlert>
            ) : (
                <p className="text-muted-foreground text-sm">
                    The recorded delivery address is{' '}
                    <span className="font-mono text-xs">
                        {connection.webhookUrl}
                    </span>
                    .
                </p>
            )}
        </FormSheet>
    )
}
