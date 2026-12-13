'use client'

import {
    errorMessage,
    Field,
    FormSheet,
    Select,
    Switch,
    Textarea,
    TextInput,
    rules,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    useCreateChatopsConnection,
    useUpdateChatopsConnection,
} from '@/domains/chatops/hooks'
import {
    CHATOPS_PROVIDERS,
    capabilitiesText,
    capabilityList,
    parseUserMappingsText,
    providerLabel,
    secretFieldsFor,
    userMappingsText,
    type ChatopsConnection,
    type ChatopsProvider,
} from '@/domains/chatops/model'

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- useFormState's Record constraint needs the implicit index signature of an object-literal type
type Values = {
    name: string
    provider: ChatopsProvider
    workspaceId: string
    signingSecret: string
    botToken: string
    publicKey: string
    appId: string
    capabilities: string
    userMappings: string
    enabled: boolean
}

function initialFor(connection: ChatopsConnection | null): Values {
    if (connection !== null) {
        return {
            name: connection.name,
            provider: connection.provider,
            workspaceId: connection.workspaceId,
            signingSecret: '',
            botToken: '',
            publicKey: '',
            appId: connection.appId ?? '',
            capabilities: capabilitiesText(connection.capabilities),
            userMappings: userMappingsText(connection.userMappings),
            enabled: connection.isEnabled,
        }
    }
    return {
        name: '',
        provider: 'slack',
        workspaceId: '',
        signingSecret: '',
        botToken: '',
        publicKey: '',
        appId: '',
        capabilities: '',
        userMappings: '',
        enabled: true,
    }
}

/**
 * Add or edit one ChatOps connection.
 *
 * Secrets are write-only password fields: the edit form starts them empty, a
 * blank field keeps the stored value, and the configured state is shown as
 * its own hint. A stored secret is never rendered.
 */
export function ConnectionSheet({
    connection,
    onClose,
}: {
    connection: ChatopsConnection | null
    onClose: () => void
}) {
    const editing = connection !== null
    const form = useFormState<Values>({
        initial: initialFor(connection),
        rules: {
            name: [rules.required('Enter a name for this connection')],
            workspaceId: [rules.required('Enter the workspace or server id')],
        },
        validate: (values) => {
            const problems: Partial<Record<keyof Values, string>> = {}
            const needed = secretFieldsFor(values.provider)
            if (!editing) {
                if (needed.signingSecret && values.signingSecret === '') {
                    problems.signingSecret =
                        'Enter the signing secret so deliveries can be verified'
                }
                if (needed.botToken && values.botToken === '') {
                    problems.botToken =
                        'Enter the bot token the connection posts with'
                }
                if (needed.publicKey && values.publicKey === '') {
                    problems.publicKey = 'Enter the application public key'
                }
                if (needed.appId && values.appId.trim() === '') {
                    problems.appId = 'Enter the app id'
                }
            }
            const parsed = parseUserMappingsText(values.userMappings)
            if (parsed.problem !== null) {
                problems.userMappings = `“${parsed.problem}” is not externalId=userId`
            }
            return problems
        },
    })
    const create = useCreateChatopsConnection()
    const update = useUpdateChatopsConnection(connection?.id ?? '')
    const mutation = editing ? update : create
    const needed = secretFieldsFor(form.values.provider)

    const secretHint = (configured: boolean): string =>
        editing && configured
            ? 'Configured. Leave empty to keep the stored value.'
            : editing
              ? 'Not configured yet.'
              : 'Written once, stored sealed, never shown again.'

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={editing ? `Edit ${connection.name}` : 'Add a connection'}
            description="Commands from chat run only against enabled connections. Secrets are write-only: type a new one to replace it, leave the field empty to keep it."
            submitLabel={editing ? 'Save connection' : 'Add connection'}
            pending={mutation.pending}
            error={mutation.error ? errorMessage(mutation.error) : undefined}
            onSubmit={form.submit((values) => {
                const parsed = parseUserMappingsText(values.userMappings)
                const input = {
                    name: values.name.trim(),
                    provider: values.provider,
                    workspaceId: values.workspaceId.trim(),
                    ...(values.signingSecret === ''
                        ? {}
                        : { signingSecret: values.signingSecret }),
                    ...(values.botToken === ''
                        ? {}
                        : { botToken: values.botToken }),
                    ...(values.publicKey === ''
                        ? {}
                        : { publicKey: values.publicKey }),
                    ...(values.appId.trim() === ''
                        ? {}
                        : { appId: values.appId.trim() }),
                    capabilities: capabilityList(values.capabilities),
                    userMappings: parsed.mappings,
                    isEnabled: values.enabled,
                }
                if (editing) {
                    update.mutate(input, { onSuccess: onClose })
                } else {
                    create.mutate(
                        {
                            ...input,
                            scope: 'platform',
                            projectId: null,
                            appId: input.appId ?? null,
                            publicKey: input.publicKey ?? null,
                        },
                        { onSuccess: onClose }
                    )
                }
            })}
        >
            <Field label="Name" error={form.error('name')} required>
                <TextInput {...form.bind('name')} autoComplete="off" />
            </Field>

            {editing ? (
                <div className="bg-muted/40 border-border rounded-md border px-3 py-2 text-sm">
                    <p className="font-medium">
                        {providerLabel(connection.provider)}
                    </p>
                    <p className="text-muted-foreground text-xs">
                        The provider cannot change after the connection is
                        saved; add a new connection for another workspace.
                    </p>
                </div>
            ) : (
                <Field label="Provider" required>
                    <Select
                        value={form.values.provider}
                        onValueChange={(value) => {
                            form.set('provider', value as ChatopsProvider)
                        }}
                        options={CHATOPS_PROVIDERS.map((provider) => ({
                            value: provider,
                            label: providerLabel(provider),
                        }))}
                    />
                </Field>
            )}

            <Field
                label="Workspace id"
                hint="The team, server or tenant id commands are accepted from."
                error={form.error('workspaceId')}
                required
            >
                <TextInput
                    {...form.bind('workspaceId')}
                    mono
                    autoComplete="off"
                />
            </Field>

            {needed.signingSecret ? (
                <Field
                    label="Signing secret"
                    hint={secretHint(
                        connection?.signingSecretConfigured ?? false
                    )}
                    error={form.error('signingSecret')}
                    required={!editing}
                >
                    <TextInput
                        {...form.bind('signingSecret')}
                        type="password"
                        mono
                        autoComplete="new-password"
                    />
                </Field>
            ) : null}

            {needed.botToken ? (
                <Field
                    label="Bot token"
                    hint={secretHint(connection?.botTokenConfigured ?? false)}
                    error={form.error('botToken')}
                    required={!editing}
                >
                    <TextInput
                        {...form.bind('botToken')}
                        type="password"
                        mono
                        autoComplete="new-password"
                    />
                </Field>
            ) : null}

            {needed.publicKey ? (
                <Field
                    label="Public key"
                    hint={secretHint(connection?.publicKeyConfigured ?? false)}
                    error={form.error('publicKey')}
                    required={!editing}
                >
                    <TextInput
                        {...form.bind('publicKey')}
                        mono
                        autoComplete="off"
                    />
                </Field>
            ) : null}

            {needed.appId ? (
                <Field
                    label="App id"
                    error={form.error('appId')}
                    required={!editing}
                >
                    <TextInput
                        {...form.bind('appId')}
                        mono
                        autoComplete="off"
                    />
                </Field>
            ) : null}

            <Field
                label="Capabilities"
                hint="Commands this connection may run, comma separated (for example: deploy, rollback, status)."
                error={form.error('capabilities')}
            >
                <TextInput
                    {...form.bind('capabilities')}
                    mono
                    autoComplete="off"
                />
            </Field>

            <Field
                label="User mappings"
                hint="One externalId=userId per line, optionally externalId=userId:role (default viewer). Commands from an unmapped chat user are refused."
                error={form.error('userMappings')}
            >
                <Textarea
                    {...form.bind('userMappings')}
                    mono
                    rows={4}
                    placeholder={'U0123ASYNC=mathis'}
                />
            </Field>

            <Switch
                checked={form.values.enabled}
                onCheckedChange={(checked) => {
                    form.set('enabled', checked)
                }}
                label="Enabled"
                description="A disabled connection keeps its configuration and stops accepting commands."
            />
        </FormSheet>
    )
}
