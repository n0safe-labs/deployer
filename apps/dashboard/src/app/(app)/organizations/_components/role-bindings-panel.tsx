'use client'

import { useState } from 'react'

import type {
    OrganizationEffectiveAccessQuery,
    OrganizationRoleBinding,
    OrganizationRoleBindingScopeType,
} from '@deployer/bff-contracts/modules/organizations'
import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Field,
    FormSheet,
    Panel,
    ReadError,
    Select,
    TextInput,
    Time,
    errorMessage,
    useFormState,
    type ActionMenuItem,
} from '@deployer/ui/dashboard'

import {
    isRoleBindingRole,
    isRoleBindingScopeType,
    isRoleBindingSubjectType,
    isValidRoleBindingScope,
    ROLE_BINDING_SCOPE_TYPE_OPTIONS,
    ROLE_BINDING_SUBJECT_TYPE_OPTIONS,
    roleBindingRolesFor,
    roleBindingScopeSummary,
    roleBindingSubjectSummary,
} from '@/domains/organizations/models/role-bindings'
import {
    useCreateRoleBinding,
    useEffectiveAccess,
    useOrganizationRoleBindings,
    useRemoveRoleBinding,
} from '@/domains/organizations/hooks'

const CREATE_INITIAL = {
    subjectType: 'user',
    subjectId: '',
    role: 'member',
    scopeType: 'organization',
    scopeId: '',
}

function CreateRoleBindingSheet({
    organizationId,
    open,
    canGrantOwner,
    onClose,
}: {
    organizationId: string
    open: boolean
    canGrantOwner: boolean
    onClose: () => void
}) {
    const form = useFormState({
        initial: CREATE_INITIAL,
        validate: (values) => {
            const errors: Partial<Record<keyof typeof CREATE_INITIAL, string>> =
                {}
            if (!isRoleBindingSubjectType(values.subjectType)) {
                errors.subjectType = 'Choose a subject type'
            }
            if (values.subjectId.trim() === '') {
                errors.subjectId = 'Enter the subject id'
            }
            if (!isRoleBindingRole(values.role)) {
                errors.role = 'Choose a role'
            }
            if (!isRoleBindingScopeType(values.scopeType)) {
                errors.scopeType = 'Choose a scope type'
            } else if (
                !isValidRoleBindingScope(
                    values.scopeType,
                    values.scopeType === 'organization' ? '' : values.scopeId
                )
            ) {
                errors.scopeId = 'Enter the target id for this scope'
            }
            return errors
        },
    })
    const create = useCreateRoleBinding(() => {
        form.reset()
        onClose()
    })
    const roles = roleBindingRolesFor(canGrantOwner)

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    form.reset()
                    onClose()
                }
            }}
            title="Add role binding"
            description="Bind a role to a user, SCIM group or service at an organization or narrower scope."
            submitLabel="Add role binding"
            pending={create.pending}
            onSubmit={form.submit((values) => {
                const { subjectType, subjectId, role, scopeType, scopeId } =
                    values
                if (
                    !isRoleBindingSubjectType(subjectType) ||
                    !isRoleBindingRole(role) ||
                    !isRoleBindingScopeType(scopeType) ||
                    subjectId.trim() === ''
                ) {
                    return
                }
                const trimmedScopeId = scopeId.trim()
                if (
                    scopeType !== 'organization' &&
                    !isValidRoleBindingScope(scopeType, trimmedScopeId)
                ) {
                    return
                }
                create.mutate({
                    params: { organizationId },
                    body: {
                        subjectType,
                        subjectId: subjectId.trim(),
                        role,
                        scopeType,
                        scopeId:
                            scopeType === 'organization'
                                ? null
                                : trimmedScopeId,
                    },
                })
            })}
            error={create.error ? errorMessage(create.error) : undefined}
        >
            <Field
                label="Subject type"
                required
                hint="Who receives the role."
                error={form.error('subjectType')}
            >
                <Select
                    value={form.values.subjectType}
                    onValueChange={(value) => {
                        if (isRoleBindingSubjectType(value)) {
                            form.set('subjectType', value)
                        }
                    }}
                    options={ROLE_BINDING_SUBJECT_TYPE_OPTIONS.map(
                        (option) => ({
                            value: option.value,
                            label: option.label,
                            description: option.description,
                        })
                    )}
                />
            </Field>
            <Field
                label="Subject id"
                required
                hint="The user, SCIM group or service id inside this organization."
                error={form.error('subjectId')}
            >
                <TextInput
                    {...form.bind('subjectId')}
                    mono
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                />
            </Field>
            <Field
                label="Role"
                required
                hint="You cannot grant a role above your own organization role."
                error={form.error('role')}
            >
                <Select
                    value={form.values.role}
                    onValueChange={(value) => {
                        if (isRoleBindingRole(value)) {
                            form.set('role', value)
                        }
                    }}
                    options={roles.map((option) => ({
                        value: option.value,
                        label: option.label,
                        description: option.description,
                    }))}
                />
            </Field>
            <Field
                label="Scope type"
                required
                hint="Organization bindings apply to every descendant scope."
                error={form.error('scopeType')}
            >
                <Select
                    value={form.values.scopeType}
                    onValueChange={(value) => {
                        if (isRoleBindingScopeType(value)) {
                            form.set('scopeType', value)
                            if (value === 'organization') {
                                form.set('scopeId', '')
                            }
                        }
                    }}
                    options={ROLE_BINDING_SCOPE_TYPE_OPTIONS.map((option) => ({
                        value: option.value,
                        label: option.label,
                        description: option.description,
                    }))}
                />
            </Field>
            {form.values.scopeType !== 'organization' ? (
                <Field
                    label="Scope id"
                    required
                    hint="The project, environment or service id the binding targets."
                    error={form.error('scopeId')}
                >
                    <TextInput
                        {...form.bind('scopeId')}
                        mono
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                    />
                </Field>
            ) : null}
        </FormSheet>
    )
}

function RemoveRoleBindingDialog({
    organizationId,
    binding,
    onClose,
}: {
    organizationId: string
    binding: OrganizationRoleBinding
    onClose: () => void
}) {
    const remove = useRemoveRoleBinding(onClose)
    return (
        <ConfirmDialog
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title="Remove this role binding?"
            consequence="The subject stops receiving this role from this binding. A membership or another binding can still grant access."
            confirmLabel="Remove role binding"
            pending={remove.pending}
            onConfirm={() =>
                remove.mutateAsync({
                    params: { organizationId, bindingId: binding.id },
                })
            }
        />
    )
}

function EffectiveAccessPanel({ organizationId }: { organizationId: string }) {
    const [subjectId, setSubjectId] = useState('')
    const [scopeType, setScopeType] =
        useState<OrganizationRoleBindingScopeType>('organization')
    const [scopeId, setScopeId] = useState('')
    const [scopeError, setScopeError] = useState<string | null>(null)
    const [query, setQuery] = useState<OrganizationEffectiveAccessQuery | null>(
        null
    )
    const result = useEffectiveAccess(organizationId, query ?? {}, {
        enabled: query !== null,
    })

    return (
        <Panel
            title="Effective access"
            description="Resolve what a subject effectively holds at a target scope."
            padded
        >
            <form
                noValidate
                className="grid gap-4 sm:grid-cols-3"
                onSubmit={(event) => {
                    event.preventDefault()
                    const trimmedScopeId =
                        scopeType === 'organization' ? '' : scopeId.trim()
                    if (scopeType !== 'organization' && trimmedScopeId === '') {
                        setScopeError('Enter the target id for this scope')
                        return
                    }
                    setScopeError(null)
                    setQuery({
                        ...(subjectId.trim() === ''
                            ? {}
                            : { subjectId: subjectId.trim() }),
                        scopeType,
                        ...(scopeType === 'organization'
                            ? {}
                            : { scopeId: trimmedScopeId }),
                    })
                }}
            >
                <Field
                    label="Subject id"
                    hint="Leave empty to resolve your own access."
                >
                    <TextInput
                        value={subjectId}
                        onChange={(event) => {
                            setSubjectId(event.target.value)
                        }}
                        mono
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                    />
                </Field>
                <Field label="Scope type">
                    <Select
                        value={scopeType}
                        onValueChange={(value) => {
                            if (isRoleBindingScopeType(value)) {
                                setScopeType(value)
                                if (value === 'organization') setScopeId('')
                            }
                        }}
                        options={ROLE_BINDING_SCOPE_TYPE_OPTIONS.map(
                            (option) => ({
                                value: option.value,
                                label: option.label,
                            })
                        )}
                    />
                </Field>
                {scopeType !== 'organization' ? (
                    <Field label="Scope id" error={scopeError ?? undefined}>
                        <TextInput
                            value={scopeId}
                            onChange={(event) => {
                                setScopeId(event.target.value)
                            }}
                            mono
                            autoComplete="off"
                            autoCapitalize="none"
                            spellCheck={false}
                        />
                    </Field>
                ) : (
                    <div className="flex items-end">
                        <Button type="submit">Check access</Button>
                    </div>
                )}
                {scopeType !== 'organization' ? (
                    <div className="flex items-end sm:col-span-3">
                        <Button type="submit">Check access</Button>
                    </div>
                ) : null}
            </form>
            {result.isError ? (
                <p className="text-fault mt-3 text-sm" role="alert">
                    {errorMessage(result.error)}
                </p>
            ) : null}
            {result.data !== undefined ? (
                <div className="mt-4 space-y-2 text-sm">
                    <p className="font-medium">
                        {result.data.roleLabel ?? 'No access'}
                    </p>
                    {result.data.role === null ? (
                        <p className="text-muted-foreground">
                            No membership or binding grants access at this
                            scope.
                        </p>
                    ) : (
                        <>
                            <p className="text-muted-foreground">Permissions</p>
                            <ul className="flex flex-wrap gap-1">
                                {result.data.permissions.map((permission) => (
                                    <li
                                        key={permission}
                                        className="bg-muted rounded px-1.5 py-0.5 font-mono text-xs"
                                    >
                                        {permission}
                                    </li>
                                ))}
                            </ul>
                            <p className="text-muted-foreground">Sources</p>
                            <ul className="space-y-1">
                                {result.data.sources.map((source, index) => (
                                    <li
                                        key={`${source.bindingId ?? 'membership'}:${String(index)}`}
                                    >
                                        {source.roleLabel} · {source.kind}
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}
                </div>
            ) : null}
        </Panel>
    )
}

/** Tenant-scoped role bindings and effective-access preview for the active organization. */
export function RoleBindingsPanel({
    organizationId,
    canGrantOwner,
}: {
    organizationId: string
    canGrantOwner: boolean
}) {
    const bindings = useOrganizationRoleBindings(organizationId)
    const [creating, setCreating] = useState(false)
    const [target, setTarget] = useState<OrganizationRoleBinding | null>(null)

    function actionsFor(
        binding: OrganizationRoleBinding
    ): readonly ActionMenuItem[] {
        return [
            {
                label: 'Remove binding',
                tone: 'danger',
                onSelect: () => {
                    setTarget(binding)
                },
            },
        ]
    }

    const addButton = (
        <Button
            variant="primary"
            onClick={() => {
                setCreating(true)
            }}
        >
            Add role binding
        </Button>
    )

    return (
        <>
            <DataTable
                caption="Role bindings"
                rows={bindings.data?.items ?? []}
                getRowId={(binding) => binding.id}
                columns={[
                    {
                        id: 'subject',
                        header: 'Subject',
                        primary: true,
                        cell: (binding) => (
                            <span className="truncate">
                                {roleBindingSubjectSummary(binding)}
                            </span>
                        ),
                    },
                    {
                        id: 'role',
                        header: 'Role',
                        cell: (binding) => binding.roleLabel,
                    },
                    {
                        id: 'scope',
                        header: 'Scope',
                        cell: (binding) => roleBindingScopeSummary(binding),
                    },
                    {
                        id: 'granted',
                        header: 'Granted',
                        align: 'end',
                        hideBelow: 'md',
                        cell: (binding) => <Time value={binding.createdAt} />,
                    },
                ]}
                toolbar={
                    <div className="flex flex-wrap items-center justify-end gap-3">
                        {addButton}
                    </div>
                }
                loading={bindings.isPending}
                error={
                    bindings.isError && bindings.data === undefined ? (
                        <ReadError
                            what="the role binding list"
                            onRetry={() => void bindings.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No role bindings"
                        hint="Membership roles still apply. Add a binding to grant a role at the organization or a narrower scope."
                        action={addButton}
                    />
                }
                rowActions={actionsFor}
                rowActionsLabel={(binding) => `Actions for ${binding.id}`}
            />
            <CreateRoleBindingSheet
                organizationId={organizationId}
                open={creating}
                canGrantOwner={canGrantOwner}
                onClose={() => {
                    setCreating(false)
                }}
            />
            {target === null ? null : (
                <RemoveRoleBindingDialog
                    organizationId={organizationId}
                    binding={target}
                    onClose={() => {
                        setTarget(null)
                    }}
                />
            )}
            <EffectiveAccessPanel organizationId={organizationId} />
        </>
    )
}
