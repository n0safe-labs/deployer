'use client'

import type { IntegrationGithubApp } from '@deployer/bff-contracts'
import {
    errorMessage,
    Field,
    FormSheet,
    Select,
    rules,
    TextInput,
    Textarea,
    useFormState,
    type FormErrors,
} from '@deployer/ui/dashboard'

import {
    useCreateBitbucketAccount,
    useCreateGiteaAccount,
    useCreateGithubApp,
    useCreateGithubToken,
    useCreateGitlabAccount,
    useUpdateGithubApp,
} from '../hooks'

interface SheetProps {
    open: boolean
    onOpenChange: (open: boolean) => void
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- useFormState's Record constraint needs the implicit index signature of an object-literal type
type AppValues = {
    name: string
    appId: string
    clientId: string
    clientSecret: string
    privateKey: string
    webhookSecret: string
}

const EMPTY_APP: AppValues = {
    name: '',
    appId: '',
    clientId: '',
    clientSecret: '',
    privateKey: '',
    webhookSecret: '',
}

/** Add a GitHub App you already created on GitHub, from its credentials. */
export function AddGithubAppSheet({ open, onOpenChange }: SheetProps) {
    const form = useFormState<AppValues>({
        initial: EMPTY_APP,
        rules: {
            name: [rules.required('Enter a name')],
            appId: [rules.required('Enter the app id')],
            clientId: [rules.required('Enter the client id')],
            clientSecret: [rules.required('Enter the client secret')],
            privateKey: [rules.required('Paste the private key')],
            webhookSecret: [rules.required('Enter the webhook secret')],
        },
    })
    const create = useCreateGithubApp()

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    form.reset()
                    create.reset()
                }
                onOpenChange(next)
            }}
            title="Add a GitHub app"
            description="Use this when the app already exists on GitHub. Secrets are stored encrypted and never shown again."
            submitLabel="Add GitHub app"
            pending={create.pending}
            error={create.error ? errorMessage(create.error) : undefined}
            onSubmit={form.submit((values) => {
                create.mutate(
                    { ...values, name: values.name.trim() },
                    {
                        onSuccess: () => {
                            form.reset()
                            onOpenChange(false)
                        },
                    }
                )
            })}
        >
            <Field label="Name" error={form.error('name')} required>
                <TextInput {...form.bind('name')} autoComplete="off" />
            </Field>
            <Field
                label="App id"
                hint="The number at the top of the app's settings page on GitHub."
                error={form.error('appId')}
                required
            >
                <TextInput {...form.bind('appId')} mono autoComplete="off" />
            </Field>
            <Field label="Client id" error={form.error('clientId')} required>
                <TextInput {...form.bind('clientId')} mono autoComplete="off" />
            </Field>
            <Field
                label="Client secret"
                error={form.error('clientSecret')}
                required
            >
                <TextInput
                    {...form.bind('clientSecret')}
                    type="password"
                    autoComplete="off"
                />
            </Field>
            <Field
                label="Private key"
                hint="Paste the whole .pem file, including the BEGIN and END lines."
                error={form.error('privateKey')}
                required
            >
                <Textarea {...form.bind('privateKey')} mono rows={6} />
            </Field>
            <Field
                label="Webhook secret"
                hint="The secret set on the app on GitHub. It signs every delivery."
                error={form.error('webhookSecret')}
                required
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

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- useFormState's Record constraint needs the implicit index signature of an object-literal type
type TokenValues = { name: string; token: string }

/** Add a personal access token as a GitHub provider. */
export function AddGithubTokenSheet({ open, onOpenChange }: SheetProps) {
    const form = useFormState<TokenValues>({
        initial: { name: '', token: '' },
        rules: {
            name: [rules.required('Enter a name')],
            token: [rules.required('Paste the access token')],
        },
    })
    const create = useCreateGithubToken()

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    form.reset()
                    create.reset()
                }
                onOpenChange(next)
            }}
            title="Add a GitHub access token"
            description="A token reaches the repositories its owner can. It is stored encrypted and never shown again."
            submitLabel="Add GitHub token"
            pending={create.pending}
            error={create.error ? errorMessage(create.error) : undefined}
            onSubmit={form.submit((values) => {
                create.mutate(
                    { name: values.name.trim(), token: values.token },
                    {
                        onSuccess: () => {
                            form.reset()
                            onOpenChange(false)
                        },
                    }
                )
            })}
        >
            <Field label="Name" error={form.error('name')} required>
                <TextInput {...form.bind('name')} autoComplete="off" />
            </Field>
            <Field
                label="Access token"
                hint="A personal access token with read access to the repositories you deploy."
                error={form.error('token')}
                required
            >
                <TextInput
                    {...form.bind('token')}
                    type="password"
                    autoComplete="off"
                />
            </Field>
        </FormSheet>
    )
}

/** Rename a GitHub app or rotate its secrets. A field left empty keeps what is stored. */
export function EditGithubAppSheet({
    app,
    onOpenChange,
}: {
    app: IntegrationGithubApp | null
    onOpenChange: (open: boolean) => void
}) {
    const form = useFormState<AppValues>({
        initial: { ...EMPTY_APP, name: app?.name ?? '' },
        rules: { name: [rules.required('Enter a name')] },
    })
    const update = useUpdateGithubApp()
    const isApp = app?.kind === 'app'

    return (
        <FormSheet
            open={app !== null}
            onOpenChange={(next) => {
                if (!next) {
                    form.reset()
                    update.reset()
                }
                onOpenChange(next)
            }}
            title={app === null ? 'Edit GitHub app' : `Edit ${app.name}`}
            description={
                isApp
                    ? 'Leave a secret empty to keep the stored one.'
                    : 'A token has only a name to change. To use another token, add a new one.'
            }
            submitLabel="Save GitHub app"
            pending={update.pending}
            error={update.error ? errorMessage(update.error) : undefined}
            onSubmit={form.submit((values) => {
                if (app === null) return
                const body = {
                    name: values.name.trim(),
                    ...(isApp && values.clientId !== ''
                        ? { clientId: values.clientId }
                        : {}),
                    ...(isApp && values.clientSecret !== ''
                        ? { clientSecret: values.clientSecret }
                        : {}),
                    ...(isApp && values.privateKey !== ''
                        ? { privateKey: values.privateKey }
                        : {}),
                    ...(isApp && values.webhookSecret !== ''
                        ? { webhookSecret: values.webhookSecret }
                        : {}),
                }
                update.mutate(
                    { params: { id: app.id }, body },
                    {
                        onSuccess: () => {
                            form.reset()
                            onOpenChange(false)
                        },
                    }
                )
            })}
        >
            <Field label="Name" error={form.error('name')} required>
                <TextInput {...form.bind('name')} autoComplete="off" />
            </Field>
            {isApp ? (
                <>
                    <Field
                        label="Client id"
                        hint={
                            app.appId === null
                                ? undefined
                                : `App id ${app.appId} cannot change. Add a new app to use another one.`
                        }
                        optional
                    >
                        <TextInput
                            {...form.bind('clientId')}
                            mono
                            autoComplete="off"
                        />
                    </Field>
                    <Field label="Client secret" optional>
                        <TextInput
                            {...form.bind('clientSecret')}
                            type="password"
                            autoComplete="off"
                        />
                    </Field>
                    <Field label="Private key" optional>
                        <Textarea {...form.bind('privateKey')} mono rows={5} />
                    </Field>
                    <Field label="Webhook secret" optional>
                        <TextInput
                            {...form.bind('webhookSecret')}
                            type="password"
                            autoComplete="off"
                        />
                    </Field>
                </>
            ) : null}
        </FormSheet>
    )
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- useFormState's Record constraint needs the implicit index signature of an object-literal type
type GitlabValues = {
    name: string
    url: string
    accessToken: string
    webhookSecret: string
}

/** Add a GitLab account: an instance address, an access token, and the webhook secret. */
export function AddGitlabSheet({ open, onOpenChange }: SheetProps) {
    const form = useFormState<GitlabValues>({
        initial: {
            name: '',
            url: 'https://gitlab.com',
            accessToken: '',
            webhookSecret: '',
        },
        rules: {
            name: [rules.required('Enter a name')],
            url: [
                rules.required('Enter the GitLab address'),
                (value: string) =>
                    value.trim() === '' || /^https?:\/\/\S+$/.test(value.trim())
                        ? undefined
                        : 'Start with https://, for example https://gitlab.example.com',
            ],
            accessToken: [rules.required('Paste the access token')],
        },
    })
    const create = useCreateGitlabAccount()

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    form.reset()
                    create.reset()
                }
                onOpenChange(next)
            }}
            title="Add a GitLab account"
            description="A personal or project access token with read access to the repositories you deploy. It is stored encrypted and never shown again."
            submitLabel="Add GitLab account"
            pending={create.pending}
            error={create.error ? errorMessage(create.error) : undefined}
            onSubmit={form.submit((values) => {
                create.mutate(
                    {
                        name: values.name.trim(),
                        url: values.url.trim(),
                        accessToken: values.accessToken,
                        ...(values.webhookSecret.trim() === ''
                            ? {}
                            : { webhookSecret: values.webhookSecret.trim() }),
                    },
                    {
                        onSuccess: () => {
                            form.reset()
                            onOpenChange(false)
                        },
                    }
                )
            })}
        >
            <Field label="Name" error={form.error('name')} required>
                <TextInput {...form.bind('name')} autoComplete="off" />
            </Field>
            <Field
                label="GitLab address"
                hint="The instance, for example https://gitlab.example.com."
                error={form.error('url')}
                required
            >
                <TextInput
                    {...form.bind('url')}
                    mono
                    inputMode="url"
                    autoComplete="off"
                />
            </Field>
            <Field
                label="Access token"
                hint="A token with read access to the repositories you deploy."
                error={form.error('accessToken')}
                required
            >
                <TextInput
                    {...form.bind('accessToken')}
                    type="password"
                    autoComplete="off"
                />
            </Field>
            <Field
                label="Webhook secret"
                hint="Optional. Paste the same secret token you configure on the GitLab project webhook; without it, deliveries are rejected."
                error={form.error('webhookSecret')}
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

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- useFormState's Record constraint needs the implicit index signature of an object-literal type
type GiteaValues = {
    name: string
    url: string
    accessToken: string
    webhookSecret: string
}

/** Add a Gitea account: an instance address, an access token, and the webhook secret. */
export function AddGiteaSheet({ open, onOpenChange }: SheetProps) {
    const form = useFormState<GiteaValues>({
        initial: {
            name: '',
            url: '',
            accessToken: '',
            webhookSecret: '',
        },
        rules: {
            name: [rules.required('Enter a name')],
            url: [
                rules.required('Enter the Gitea address'),
                (value: string) =>
                    value.trim() === '' || /^https?:\/\/\S+$/.test(value.trim())
                        ? undefined
                        : 'Start with https://, for example https://gitea.example.com',
            ],
            accessToken: [rules.required('Paste the access token')],
        },
    })
    const create = useCreateGiteaAccount()

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    form.reset()
                    create.reset()
                }
                onOpenChange(next)
            }}
            title="Add a Gitea account"
            description="An access token with read access to the repositories you deploy. It is stored encrypted and never shown again."
            submitLabel="Add Gitea account"
            pending={create.pending}
            error={create.error ? errorMessage(create.error) : undefined}
            onSubmit={form.submit((values) => {
                create.mutate(
                    {
                        name: values.name.trim(),
                        url: values.url.trim(),
                        accessToken: values.accessToken,
                        ...(values.webhookSecret.trim() === ''
                            ? {}
                            : { webhookSecret: values.webhookSecret.trim() }),
                    },
                    {
                        onSuccess: () => {
                            form.reset()
                            onOpenChange(false)
                        },
                    }
                )
            })}
        >
            <Field label="Name" error={form.error('name')} required>
                <TextInput {...form.bind('name')} autoComplete="off" />
            </Field>
            <Field
                label="Gitea address"
                hint="The instance, for example https://gitea.example.com."
                error={form.error('url')}
                required
            >
                <TextInput
                    {...form.bind('url')}
                    mono
                    inputMode="url"
                    autoComplete="off"
                />
            </Field>
            <Field
                label="Access token"
                hint="A token with read access to the repositories you deploy."
                error={form.error('accessToken')}
                required
            >
                <TextInput
                    {...form.bind('accessToken')}
                    type="password"
                    autoComplete="off"
                />
            </Field>
            <Field
                label="Webhook secret"
                hint="Optional. Configure the same secret on the Gitea webhook; without it, deliveries are rejected."
                error={form.error('webhookSecret')}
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

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- useFormState's Record constraint needs the implicit index signature of an object-literal type
type BitbucketValues = {
    name: string
    workspace: string
    username: string
    authType: 'app_password' | 'access_token'
    accessToken: string
    webhookSecret: string
}

/** Add a Bitbucket Cloud account: workspace, credential and optional webhook secret. */
export function AddBitbucketSheet({ open, onOpenChange }: SheetProps) {
    const form = useFormState<BitbucketValues>({
        initial: {
            name: '',
            workspace: '',
            username: '',
            authType: 'app_password',
            accessToken: '',
            webhookSecret: '',
        },
        rules: {
            name: [rules.required('Enter a name')],
            workspace: [rules.required('Enter the Bitbucket workspace')],
            accessToken: [
                rules.required('Paste the app password or access token'),
            ],
        },
        validate: (values) => {
            const errors: FormErrors<BitbucketValues> = {}
            if (
                values.authType === 'app_password' &&
                values.username.trim() === ''
            ) {
                errors.username = 'Enter the Bitbucket username'
            }
            return errors
        },
    })
    const create = useCreateBitbucketAccount()

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    form.reset()
                    create.reset()
                }
                onOpenChange(next)
            }}
            title="Add a Bitbucket Cloud account"
            description="A workspace and app password or access token. The credential is stored encrypted and never shown again."
            submitLabel="Add Bitbucket account"
            pending={create.pending}
            error={create.error ? errorMessage(create.error) : undefined}
            onSubmit={form.submit((values) => {
                create.mutate(
                    {
                        name: values.name.trim(),
                        workspace: values.workspace.trim(),
                        authType: values.authType,
                        ...(values.authType === 'app_password' &&
                        values.username.trim() !== ''
                            ? { username: values.username.trim() }
                            : {}),
                        accessToken: values.accessToken,
                        ...(values.webhookSecret.trim() === ''
                            ? {}
                            : { webhookSecret: values.webhookSecret.trim() }),
                    },
                    {
                        onSuccess: () => {
                            form.reset()
                            onOpenChange(false)
                        },
                    }
                )
            })}
        >
            <Field label="Name" error={form.error('name')} required>
                <TextInput {...form.bind('name')} autoComplete="off" />
            </Field>
            <Field
                label="Workspace"
                hint="The workspace slug, as in bitbucket.org/<workspace>."
                error={form.error('workspace')}
                required
            >
                <TextInput
                    {...form.bind('workspace')}
                    mono
                    autoComplete="off"
                />
            </Field>
            <Field label="Credential kind" required>
                <Select
                    value={form.values.authType}
                    onValueChange={(value) => {
                        form.set(
                            'authType',
                            value === 'access_token'
                                ? 'access_token'
                                : 'app_password'
                        )
                    }}
                    options={[
                        { value: 'app_password', label: 'App password' },
                        { value: 'access_token', label: 'Access token' },
                    ]}
                />
            </Field>
            {form.values.authType === 'app_password' ? (
                <Field label="Username" error={form.error('username')} required>
                    <TextInput {...form.bind('username')} autoComplete="off" />
                </Field>
            ) : null}
            <Field
                label={
                    form.values.authType === 'app_password'
                        ? 'App password'
                        : 'Access token'
                }
                error={form.error('accessToken')}
                required
            >
                <TextInput
                    {...form.bind('accessToken')}
                    type="password"
                    autoComplete="off"
                />
            </Field>
            <Field
                label="Webhook secret"
                hint="Optional. Configure the same secret on the Bitbucket webhook; without it, deliveries are rejected."
                error={form.error('webhookSecret')}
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
