'use client'

import {
    Field,
    FormSheet,
    TextInput,
    errorMessage,
    useFormState,
} from '@deployer/ui/dashboard'

import { useCreateTunnel } from '../../hooks'

import { TUNNEL_NAME_MAX, validateTunnelName } from '../models/tunnel-model'

/** Create a tunnel on one account: a name, and a plain statement of what that does and does not do. */
export function CreateTunnelSheet({
    providerId,
    providerName,
    takenNames,
    onClose,
}: {
    providerId: string
    providerName: string
    /** Names already on the account, so a duplicate is refused before the request. */
    takenNames: readonly string[]
    onClose: () => void
}) {
    const create = useCreateTunnel()
    const form = useFormState({
        initial: { name: '' },
        rules: {
            name: [
                (value: string) => validateTunnelName(value.trim(), takenNames),
            ],
        },
    })
    return (
        <FormSheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title="Create a tunnel"
            description={`Creates the tunnel in ${providerName}; it runs nothing until a connector uses it.`}
            submitLabel="Create the tunnel"
            pending={create.pending}
            onSubmit={form.submit((values) => {
                create.mutate(
                    { providerId, name: values.name.trim() },
                    { onSuccess: onClose }
                )
            })}
            error={create.error ? errorMessage(create.error) : undefined}
        >
            <Field
                label="Name"
                hint={`Lowercase letters, digits and dashes, up to ${String(TUNNEL_NAME_MAX)} characters.`}
                error={form.error('name')}
                required
            >
                <TextInput
                    {...form.bind('name')}
                    mono
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                />
            </Field>
        </FormSheet>
    )
}
