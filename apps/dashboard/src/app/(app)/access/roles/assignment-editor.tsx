'use client'

import { useMemo, useState } from 'react'

import type { AccessRole, AccessRoleScopeOption } from '@deployer/bff-contracts'
import {
    errorMessage,
    Field,
    FormSheet,
    Select,
    TextInput,
} from '@deployer/ui/dashboard'

import { useAssignRole, usePeople } from '@/domains/access/hooks'
import {
    assignmentMismatch,
    optionsForScope,
    refusalExplanation,
    roleScopeLabel,
    scopeNeedsResource,
    type RoleScope,
} from '@/domains/access/role-model'

import { StepUpNotice, useStepUpBlocked } from '../_components/step-up'

const PEOPLE = {
    q: '',
    role: '',
    status: 'all' as const,
    sort: 'name' as const,
    direction: 'asc' as const,
    limit: 100,
    offset: 0,
}

/**
 * Assign one custom role to one person at the role's scope.
 *
 * The slider is the ROLE's scope, not a free choice: a project role cannot be assigned at
 * environment scope, and the server refuses it. Picking the resource is the only other decision,
 * and a role bound to one resource preselects it.
 */
export function AssignmentEditor({
    roles,
    scopeOptions,
    initialRoleId = '',
    onClose,
}: {
    roles: readonly AccessRole[]
    scopeOptions: readonly AccessRoleScopeOption[]
    /** The row's "Assign" action preselects its role. */
    initialRoleId?: string
    onClose: () => void
}) {
    const people = usePeople(PEOPLE)
    const blocked = useStepUpBlocked()
    const assign = useAssignRole(onClose)
    const custom = useMemo(
        () => roles.filter((role) => !role.isSystem),
        [roles]
    )
    const [subjectId, setSubjectId] = useState('')
    const [roleId, setRoleId] = useState(initialRoleId)
    const [scopeId, setScopeId] = useState(
        custom.find((entry) => entry.id === initialRoleId)?.resourceId ?? ''
    )

    const role = custom.find((entry) => entry.id === roleId)
    const scope: RoleScope = role?.scope ?? 'global'
    const resourceOptions = optionsForScope(scope, scopeOptions)
    const chosenScopeId = scopeId !== '' ? scopeId : (role?.resourceId ?? '')
    const mismatch =
        role === undefined
            ? null
            : assignmentMismatch({
                  roleScope: role.scope,
                  roleResourceId: role.resourceId,
                  scope,
                  scopeId: chosenScopeId === '' ? null : chosenScopeId,
              })

    const submit = () => {
        if (role === undefined || subjectId === '') return
        assign.mutate({
            subjectType: 'user',
            subjectId,
            roleId: role.id,
            scope,
            scopeId: scopeNeedsResource(scope)
                ? chosenScopeId === ''
                    ? null
                    : chosenScopeId
                : null,
        })
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title="Assign a role"
            description="A role assignment is additive to the person's built-in role and is limited to the scope you choose."
            submitLabel="Assign role"
            onSubmit={submit}
            pending={assign.pending}
            submitDisabled={
                blocked ||
                role === undefined ||
                subjectId === '' ||
                mismatch !== null
            }
            error={
                assign.error
                    ? refusalExplanation(assign.error) ||
                      errorMessage(assign.error)
                    : undefined
            }
        >
            <div className="space-y-4">
                <StepUpNotice quiet />
                <Field
                    label="Person"
                    required
                    hint="Only people the directory returned are offered."
                    error={
                        people.isError
                            ? 'The people list could not be read.'
                            : undefined
                    }
                >
                    <Select
                        aria-label="Person"
                        value={subjectId}
                        onValueChange={setSubjectId}
                        placeholder="Choose a person"
                        disabled={people.isPending}
                        options={(people.data?.items ?? []).map((person) => ({
                            value: person.id,
                            label: person.name,
                            description: person.email,
                        }))}
                    />
                </Field>
                <Field
                    label="Role"
                    required
                    hint="Built-in roles are assigned through the account or project membership, not here."
                >
                    <Select
                        aria-label="Role"
                        value={roleId}
                        onValueChange={(value) => {
                            setRoleId(value)
                            const chosen = custom.find(
                                (entry) => entry.id === value
                            )
                            setScopeId(chosen?.resourceId ?? '')
                        }}
                        placeholder="Choose a custom role"
                        disabled={custom.length === 0}
                        options={custom.map((entry) => ({
                            value: entry.id,
                            label: entry.label,
                            description: `${roleScopeLabel(entry.scope)} · rank ${String(entry.rank)}`,
                        }))}
                    />
                </Field>
                {role !== undefined ? (
                    <p className="text-muted-foreground text-sm">
                        This grant applies at{' '}
                        <span className="text-foreground">
                            {roleScopeLabel(scope).toLowerCase()}
                        </span>{' '}
                        scope and can never exceed the role’s{' '}
                        {String(role.permissions.length)} capabilities.
                    </p>
                ) : null}
                {role !== undefined && scopeNeedsResource(scope) ? (
                    <Field
                        label={`${roleScopeLabel(scope)} resource`}
                        required
                        hint={
                            role.resourceId !== null
                                ? 'The role is bound to this resource.'
                                : 'Choose the resource this grant is limited to.'
                        }
                    >
                        {role.resourceId !== null ? (
                            <p className="text-sm">
                                {scopeId || role.resourceId}
                            </p>
                        ) : resourceOptions.length > 0 ? (
                            <Select
                                aria-label={`${roleScopeLabel(scope)} resource`}
                                value={scopeId}
                                onValueChange={setScopeId}
                                placeholder={`Choose a ${roleScopeLabel(scope).toLowerCase()}`}
                                options={resourceOptions.map((option) => ({
                                    value: option.id,
                                    label: option.label,
                                }))}
                            />
                        ) : (
                            <TextInput
                                value={scopeId}
                                onChange={(event) => {
                                    setScopeId(event.target.value)
                                }}
                                mono
                                placeholder={`${roleScopeLabel(scope).toLowerCase()} id`}
                            />
                        )}
                    </Field>
                ) : null}
                {mismatch !== null ? (
                    <div className="border-fault/40 bg-fault/5 rounded-lg border p-3 text-sm">
                        {mismatch}
                    </div>
                ) : null}
                {custom.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        There is no custom role to assign yet. Create one from
                        the roles table first.
                    </p>
                ) : null}
            </div>
        </FormSheet>
    )
}
