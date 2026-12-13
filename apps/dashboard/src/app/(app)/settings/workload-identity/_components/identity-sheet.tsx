'use client'

import {
    errorMessage,
    Field,
    FormSheet,
    Select,
    TextInput,
    rules,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    useCreateWorkloadIdentity,
    useUpdateWorkloadIdentity,
} from '@/domains/workload-identity/hooks'
import {
    WORKLOAD_GRANTABLE_ROLES,
    scopeList,
    scopesText,
    type WorkloadIdentity,
} from '@/domains/workload-identity/model'

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- useFormState's Record constraint needs the implicit index signature of an object-literal type
type Values = {
    name: string
    issuer: string
    subject: string
    audience: string
    projectId: string
    environmentId: string
    grantedRole: string
    allowedScopes: string
    maxTtlSeconds: string
    expiresAt: string
}

function initialFor(identity: WorkloadIdentity | null): Values {
    if (identity !== null) {
        return {
            name: identity.name,
            issuer: identity.issuer,
            subject: identity.subject,
            audience: identity.audience,
            projectId: identity.projectId ?? '',
            environmentId: identity.environmentId ?? '',
            grantedRole: identity.grantedRole,
            allowedScopes: scopesText(identity.allowedScopes),
            maxTtlSeconds: String(identity.maxTtlSeconds),
            expiresAt:
                identity.expiresAt === null
                    ? ''
                    : identity.expiresAt.slice(0, 10),
        }
    }
    return {
        name: '',
        issuer: '',
        subject: '',
        audience: '',
        projectId: '',
        environmentId: '',
        grantedRole: WORKLOAD_GRANTABLE_ROLES[0] ?? 'viewer',
        allowedScopes: '',
        maxTtlSeconds: '3600',
        expiresAt: '',
    }
}

/**
 * Add or edit one workload identity.
 *
 * The row is a cap, not a credential: it names the issuer, subject and
 * audience a workload must prove, and the most a token exchange may grant.
 * Project/environment ids are optional — empty means the identity is not
 * narrowed to one scope.
 */
export function IdentitySheet({
    identity,
    onClose,
}: {
    identity: WorkloadIdentity | null
    onClose: () => void
}) {
    const editing = identity !== null
    const form = useFormState<Values>({
        initial: initialFor(identity),
        rules: {
            name: [rules.required('Enter a name for this identity')],
            issuer: [rules.required('Enter the token issuer URL')],
            subject: [rules.required('Enter the subject claim to match')],
            audience: [rules.required('Enter the expected audience')],
            grantedRole: [rules.required('Choose the role an exchange grants')],
        },
        validate: (values) => {
            const problems: Partial<Record<keyof Values, string>> = {}
            const ttl = Number(values.maxTtlSeconds)
            if (
                values.maxTtlSeconds.trim() === '' ||
                !Number.isInteger(ttl) ||
                ttl < 60 ||
                ttl > 3600
            ) {
                problems.maxTtlSeconds =
                    'Enter 60 to 3600 seconds — an exchanged token never lives longer'
            }
            return problems
        },
    })
    const create = useCreateWorkloadIdentity()
    const update = useUpdateWorkloadIdentity(identity?.id ?? '')
    const mutation = editing ? update : create

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={editing ? `Edit ${identity.name}` : 'Add an identity'}
            description="A workload proves itself to the issuer; this row caps what its token exchange may grant. There is no secret to copy."
            submitLabel={editing ? 'Save identity' : 'Add identity'}
            pending={mutation.pending}
            error={mutation.error ? errorMessage(mutation.error) : undefined}
            onSubmit={form.submit((values) => {
                const input = {
                    name: values.name.trim(),
                    issuer: values.issuer.trim(),
                    subject: values.subject.trim(),
                    audience: values.audience.trim(),
                    ...(values.projectId.trim() === ''
                        ? {}
                        : { projectId: values.projectId.trim() }),
                    ...(values.environmentId.trim() === ''
                        ? {}
                        : { environmentId: values.environmentId.trim() }),
                    grantedRole: values.grantedRole,
                    allowedScopes: scopeList(values.allowedScopes),
                    maxTtlSeconds: Number(values.maxTtlSeconds),
                    ...(values.expiresAt === ''
                        ? {}
                        : {
                              expiresAt: new Date(
                                  values.expiresAt
                              ).toISOString(),
                          }),
                }
                if (editing) {
                    update.mutate(input, { onSuccess: onClose })
                } else {
                    create.mutate(
                        {
                            ...input,
                            serviceId: null,
                            projectId: input.projectId ?? null,
                            environmentId: input.environmentId ?? null,
                            expiresAt: input.expiresAt ?? null,
                        },
                        { onSuccess: onClose }
                    )
                }
            })}
        >
            <Field label="Name" error={form.error('name')} required>
                <TextInput {...form.bind('name')} autoComplete="off" />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Issuer" error={form.error('issuer')} required>
                    <TextInput
                        {...form.bind('issuer')}
                        mono
                        inputMode="url"
                        placeholder="https://oidc.example.com"
                        autoComplete="off"
                    />
                </Field>
                <Field label="Subject" error={form.error('subject')} required>
                    <TextInput
                        {...form.bind('subject')}
                        mono
                        autoComplete="off"
                    />
                </Field>
            </div>

            <Field label="Audience" error={form.error('audience')} required>
                <TextInput {...form.bind('audience')} mono autoComplete="off" />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Project id"
                    hint="Empty: not narrowed to one project."
                    optional
                >
                    <TextInput
                        {...form.bind('projectId')}
                        mono
                        autoComplete="off"
                    />
                </Field>
                <Field
                    label="Environment id"
                    hint="Empty: not narrowed to one environment."
                    optional
                >
                    <TextInput
                        {...form.bind('environmentId')}
                        mono
                        autoComplete="off"
                    />
                </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Granted role"
                    hint="The ceiling an exchange may grant."
                    error={form.error('grantedRole')}
                    required
                >
                    <Select
                        value={form.values.grantedRole}
                        onValueChange={(value) => {
                            form.set('grantedRole', value)
                        }}
                        options={WORKLOAD_GRANTABLE_ROLES.map((role) => ({
                            value: role,
                            label: role,
                        }))}
                    />
                </Field>
                <Field
                    label="Max TTL (seconds)"
                    hint="How long one exchanged token may live."
                    error={form.error('maxTtlSeconds')}
                    required
                >
                    <TextInput
                        {...form.bind('maxTtlSeconds')}
                        type="number"
                        inputMode="numeric"
                    />
                </Field>
            </div>

            <Field
                label="Allowed scopes"
                hint="Capabilities an exchange may request, comma separated. Empty allows the granted role's full set."
            >
                <TextInput
                    {...form.bind('allowedScopes')}
                    mono
                    autoComplete="off"
                />
            </Field>

            <Field
                label="Expires"
                hint="Empty: the identity does not expire on its own."
                optional
            >
                <TextInput {...form.bind('expiresAt')} type="date" />
            </Field>
        </FormSheet>
    )
}
