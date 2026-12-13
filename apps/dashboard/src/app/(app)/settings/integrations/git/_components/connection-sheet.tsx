'use client'

import type { GitProviderConnection } from '@deployer/bff-contracts/modules/previews'
import {
    errorMessage,
    Field,
    FormSheet,
    Select,
    TextInput,
    Textarea,
    rules,
    useFormState,
    type FormErrors,
} from '@deployer/ui/dashboard'

import {
    GIT_PROVIDERS,
    authKindLabel,
    authKindsFor,
    authRequirements,
    baseUrlPlaceholder,
    defaultBaseUrl,
    providerLabel,
    requiresBaseUrl,
} from '@/domains/previews/git-connections/model'
import {
    useCreateGitConnection,
    useUpdateGitConnection,
} from '@/domains/previews/git-connections/hooks'

import type {
    GitConnectionAuthKind,
    GitProvider,
} from '@deployer/bff-contracts/modules/previews'

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- useFormState's Record constraint needs the implicit index signature of an object-literal type
type Values = {
    name: string
    provider: GitProvider
    authKind: GitConnectionAuthKind
    baseUrl: string
    appId: string
    clientId: string
    clientSecret: string
    privateKey: string
    accessToken: string
    username: string
    webhookSecret: string
}

function initialFor(connection: GitProviderConnection | null): Values {
    if (connection !== null) {
        return {
            name: connection.name,
            provider: connection.provider,
            authKind: connection.authKind,
            baseUrl: connection.baseUrl,
            appId: connection.appId ?? '',
            clientId: connection.clientId ?? '',
            clientSecret: '',
            privateKey: '',
            accessToken: '',
            username: connection.username ?? '',
            webhookSecret: '',
        }
    }
    return {
        name: '',
        provider: 'github',
        authKind: 'app',
        baseUrl: defaultBaseUrl('github'),
        appId: '',
        clientId: '',
        clientSecret: '',
        privateKey: '',
        accessToken: '',
        username: '',
        webhookSecret: '',
    }
}

function isHttpUrl(value: string): boolean {
    return /^https?:\/\/\S+$/i.test(value.trim())
}

function credentialLabel(
    provider: GitProvider,
    authKind: GitConnectionAuthKind
): string {
    if (provider === 'bitbucket' && authKind === 'app_password') {
        return 'App password'
    }
    if (provider === 'github') return 'Personal access token'
    return 'Access token'
}

/**
 * Add or edit one git-provider connection.
 *
 * The secret fields are write-only: the edit form starts them empty and a blank
 * field keeps the stored value. The server validates the provider/auth
 * combination; this form asks for what that pair needs instead of offering a
 * credential the provider cannot use.
 */
export function ConnectionSheet({
    open,
    connection,
    onClose,
}: {
    open: boolean
    connection: GitProviderConnection | null
    onClose: () => void
}) {
    const editing = connection !== null
    const form = useFormState<Values>({
        initial: initialFor(connection),
        rules: {
            name: [rules.required('Enter a name')],
        },
        validate: (values) => {
            const errors: FormErrors<Values> = {}
            const base = values.baseUrl.trim()
            if (base === '') {
                if (requiresBaseUrl(values.provider)) {
                    errors.baseUrl = `Enter the ${providerLabel(values.provider)} address`
                }
            } else if (!isHttpUrl(base)) {
                errors.baseUrl =
                    'Start with https://, for example https://gitlab.example.com'
            }
            if (editing) return errors
            const required = authRequirements(values.provider, values.authKind)
            if (required.appId && values.appId.trim() === '') {
                errors.appId = 'Enter the app id'
            }
            if (required.clientId && values.clientId.trim() === '') {
                errors.clientId = 'Enter the client id'
            }
            if (required.clientSecret && values.clientSecret === '') {
                errors.clientSecret = 'Enter the client secret'
            }
            if (required.privateKey && values.privateKey === '') {
                errors.privateKey = 'Paste the private key'
            }
            if (required.accessToken && values.accessToken === '') {
                errors.accessToken = `Enter the ${credentialLabel(
                    values.provider,
                    values.authKind
                ).toLowerCase()}`
            }
            if (required.username && values.username.trim() === '') {
                errors.username = 'Enter the username'
            }
            return errors
        },
    })
    const create = useCreateGitConnection()
    const update = useUpdateGitConnection()
    const mutation = editing ? update : create
    const required = authRequirements(
        form.values.provider,
        form.values.authKind
    )

    const close = (next: boolean) => {
        if (!next) {
            form.reset()
            create.reset()
            update.reset()
            onClose()
        }
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={close}
            title={editing ? `Edit ${connection.name}` : 'Add a git connection'}
            description={
                editing
                    ? 'Leave a secret empty to keep the stored one. The provider and credential kind cannot change; add a new connection to use another account.'
                    : 'One credential per provider account. The platform probes it before saving the status, and every secret is stored encrypted and never shown again.'
            }
            submitLabel={editing ? 'Save connection' : 'Add connection'}
            pending={mutation.pending}
            error={mutation.error ? errorMessage(mutation.error) : undefined}
            onSubmit={form.submit((values) => {
                const base = values.baseUrl.trim()
                const credentials = {
                    ...(required.appId && values.appId.trim() !== ''
                        ? { appId: values.appId.trim() }
                        : {}),
                    ...(required.clientId && values.clientId.trim() !== ''
                        ? { clientId: values.clientId.trim() }
                        : {}),
                    ...(required.clientSecret && values.clientSecret !== ''
                        ? { clientSecret: values.clientSecret }
                        : {}),
                    ...(required.privateKey && values.privateKey !== ''
                        ? { privateKey: values.privateKey }
                        : {}),
                    ...(required.accessToken && values.accessToken !== ''
                        ? { accessToken: values.accessToken }
                        : {}),
                    ...(required.username && values.username.trim() !== ''
                        ? { username: values.username.trim() }
                        : {}),
                    ...(values.webhookSecret === ''
                        ? {}
                        : { webhookSecret: values.webhookSecret }),
                }
                if (editing) {
                    update.mutate(
                        {
                            params: { id: connection.id },
                            body: {
                                name: values.name.trim(),
                                ...(base === '' ? {} : { baseUrl: base }),
                                ...credentials,
                            },
                        },
                        {
                            onSuccess: () => {
                                form.reset()
                                onClose()
                            },
                        }
                    )
                    return
                }
                create.mutate(
                    {
                        name: values.name.trim(),
                        provider: values.provider,
                        authKind: values.authKind,
                        ...(base === '' ? {} : { baseUrl: base }),
                        ...credentials,
                    },
                    {
                        onSuccess: () => {
                            form.reset()
                            onClose()
                        },
                    }
                )
            })}
        >
            <Field label="Name" error={form.error('name')} required>
                <TextInput {...form.bind('name')} autoComplete="off" />
            </Field>

            {editing ? (
                <div className="bg-muted/40 border-border space-y-1 rounded-md border px-3 py-2 text-sm">
                    <p className="font-medium">
                        {providerLabel(form.values.provider)}
                        {' · '}
                        {authKindLabel(form.values.authKind)}
                    </p>
                    <p className="text-muted-foreground text-xs">
                        {connection.accountLogin === null
                            ? 'The probe has not recorded an account.'
                            : `Probed as ${connection.accountLogin}.`}
                    </p>
                </div>
            ) : (
                <>
                    <Field label="Provider" required>
                        <Select
                            value={form.values.provider}
                            onValueChange={(value) => {
                                const provider = value as GitProvider
                                form.setValues({
                                    provider,
                                    authKind:
                                        authKindsFor(provider)[0]?.value ??
                                        'token',
                                    baseUrl: defaultBaseUrl(provider),
                                })
                            }}
                            options={GIT_PROVIDERS.map((provider) => ({
                                value: provider.value,
                                label: provider.label,
                            }))}
                        />
                    </Field>
                    <Field
                        label="Credential kind"
                        hint="The kind of credential this account uses. It cannot be changed after the connection is saved."
                        required
                    >
                        <Select
                            value={form.values.authKind}
                            onValueChange={(value) => {
                                form.set(
                                    'authKind',
                                    value as GitConnectionAuthKind
                                )
                            }}
                            options={authKindsFor(form.values.provider).map(
                                (kind) => ({
                                    value: kind.value,
                                    label: kind.label,
                                })
                            )}
                        />
                    </Field>
                </>
            )}

            <Field
                label="API base URL"
                hint={
                    requiresBaseUrl(form.values.provider)
                        ? 'Required for a self-hosted instance.'
                        : 'Leave the public default unless this is an enterprise or self-hosted instance.'
                }
                error={form.error('baseUrl')}
                required={requiresBaseUrl(form.values.provider)}
                optional={!requiresBaseUrl(form.values.provider)}
            >
                <TextInput
                    {...form.bind('baseUrl')}
                    mono
                    inputMode="url"
                    placeholder={baseUrlPlaceholder(form.values.provider)}
                    autoComplete="off"
                />
            </Field>

            {required.username ? (
                <Field
                    label="Username"
                    hint="The Bitbucket account the app password belongs to."
                    error={form.error('username')}
                    required
                >
                    <TextInput {...form.bind('username')} autoComplete="off" />
                </Field>
            ) : null}

            {required.accessToken ? (
                <Field
                    label={credentialLabel(
                        form.values.provider,
                        form.values.authKind
                    )}
                    hint={
                        editing
                            ? 'Leave empty to keep the stored credential.'
                            : 'A credential with repository read access and permission to write commit statuses.'
                    }
                    error={form.error('accessToken')}
                    required={!editing}
                >
                    <TextInput
                        {...form.bind('accessToken')}
                        type="password"
                        autoComplete="off"
                    />
                </Field>
            ) : null}

            {required.appId ? (
                <Field
                    label="App id"
                    hint="The number at the top of the app's settings page on GitHub."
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

            {required.clientId ? (
                <Field
                    label="Client id"
                    error={form.error('clientId')}
                    required={!editing}
                >
                    <TextInput
                        {...form.bind('clientId')}
                        mono
                        autoComplete="off"
                    />
                </Field>
            ) : null}

            {required.clientSecret ? (
                <Field
                    label="Client secret"
                    error={form.error('clientSecret')}
                    required={!editing}
                >
                    <TextInput
                        {...form.bind('clientSecret')}
                        type="password"
                        autoComplete="off"
                    />
                </Field>
            ) : null}

            {required.privateKey ? (
                <Field
                    label="Private key"
                    hint="Paste the whole .pem file, including the BEGIN and END lines."
                    error={form.error('privateKey')}
                    required={!editing}
                >
                    <Textarea {...form.bind('privateKey')} mono rows={6} />
                </Field>
            ) : null}

            <Field
                label="Webhook secret"
                hint={
                    form.values.provider === 'github' &&
                    form.values.authKind === 'app'
                        ? 'The secret set on the app on GitHub. It signs every delivery.'
                        : 'The secret token you configure on the provider webhook. Without it, deliveries cannot be verified.'
                }
                error={form.error('webhookSecret')}
                optional
            >
                <TextInput
                    {...form.bind('webhookSecret')}
                    type="password"
                    autoComplete="off"
                />
            </Field>
        </FormSheet>
    )
}
