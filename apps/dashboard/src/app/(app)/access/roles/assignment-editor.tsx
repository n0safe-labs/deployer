'use client'

import { useMemo, useState } from 'react'

import type { AccessRole, AccessRoleScopeOption } from '@deployer/bff-contracts'
import {
    errorMessage,
    Field,
    FormSheet,
    Select,
    Textarea,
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
} from '@/domains/access/models/role-model'
import { CONDITION_COPY } from '@/domains/access/models/condition-copy'
import {
    grantConditionParams,
    GRANT_CONDITION_HINT,
    GRANT_CONDITION_LABEL,
    localDateTimeToIso,
    type GrantConditionKind,
} from '@/domains/access/models/template-model'

import { StepUpNotice, useStepUpBlocked } from '../_components/step-up'

type ConditionKind = 'none' | GrantConditionKind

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
    const [effect, setEffect] = useState<'allow' | 'deny'>('allow')
    const [expiresAt, setExpiresAt] = useState('')
    const [reason, setReason] = useState('')
    const [conditionKind, setConditionKind] = useState<ConditionKind>('none')
    const [ownerId, setOwnerId] = useState('')
    const [environmentKind, setEnvironmentKind] = useState('')
    const [notBefore, setNotBefore] = useState('')
    const [notAfter, setNotAfter] = useState('')
    const [ip, setIp] = useState('')
    const [cidr, setCidr] = useState('')
    const [ipFrom, setIpFrom] = useState('')
    const [ipTo, setIpTo] = useState('')
    const [weekdays, setWeekdays] = useState<number[]>([])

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
    const expiry = localDateTimeToIso(expiresAt)
    const expiryInvalid = expiresAt.trim() !== '' && expiry === null
    const reasonRequired = effect === 'deny' && reason.trim() === ''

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
            effect,
            expiresAt: expiry,
            condition:
                conditionKind === 'none'
                    ? null
                    : {
                          kind: conditionKind,
                          params: grantConditionParams(conditionKind, {
                              ownerId,
                              environmentKind,
                              notBefore,
                              notAfter,
                              ip,
                              cidr,
                              ipFrom,
                              ipTo,
                              weekdays,
                          }),
                      },
            reason: reason.trim() === '' ? null : reason.trim(),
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
                mismatch !== null ||
                expiryInvalid ||
                reasonRequired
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
                <Field
                    label="Effect"
                    required
                    hint="A deny is an explicit refusal and always needs a reason. The server caps any grant at 365 days."
                >
                    <Select
                        aria-label="Effect"
                        value={effect}
                        onValueChange={(value) => {
                            if (value === 'allow' || value === 'deny') {
                                setEffect(value)
                            }
                        }}
                        options={[
                            { value: 'allow', label: 'Allow' },
                            { value: 'deny', label: 'Deny' },
                        ]}
                    />
                </Field>
                <Field
                    label="Expires"
                    optional
                    error={
                        expiryInvalid
                            ? 'Enter a date and time, or leave it blank'
                            : undefined
                    }
                    hint="When the grant stops applying. A deny is capped at 365 days by the server."
                >
                    <TextInput
                        type="datetime-local"
                        value={expiresAt}
                        onChange={(event) => {
                            setExpiresAt(event.target.value)
                        }}
                    />
                </Field>
                <Field
                    label="Reason"
                    required={effect === 'deny'}
                    optional={effect !== 'deny'}
                    hint={
                        effect === 'deny'
                            ? 'A deny must say why. The identity service refuses a deny without one.'
                            : 'Why this grant exists. Shown in the assignment and the audit trail.'
                    }
                >
                    <Textarea
                        value={reason}
                        onChange={(event) => {
                            setReason(event.target.value)
                        }}
                        rows={2}
                        maxLength={280}
                        placeholder={
                            effect === 'deny'
                                ? 'Why this person must not hold the role here'
                                : 'Why this grant exists'
                        }
                    />
                </Field>
                <Field label="Condition" optional>
                    <Select
                        aria-label="Condition"
                        value={conditionKind}
                        onValueChange={(value) => {
                            if (
                                value === 'none' ||
                                value === 'owner' ||
                                value === 'environment' ||
                                value === 'time' ||
                                value === 'ip' ||
                                value === 'cidr' ||
                                value === 'ip-range' ||
                                value === 'weekday'
                            ) {
                                setConditionKind(value)
                                setOwnerId('')
                                setEnvironmentKind('')
                                setNotBefore('')
                                setNotAfter('')
                                setIp('')
                                setCidr('')
                                setIpFrom('')
                                setIpTo('')
                                setWeekdays([])
                            }
                        }}
                        options={[
                            { value: 'none', label: 'No condition' },
                            { value: 'owner', label: 'Owner' },
                            { value: 'environment', label: 'Environment' },
                            { value: 'time', label: 'Time' },
                            { value: 'ip', label: 'IP range' },
                            {
                                value: 'cidr',
                                label: CONDITION_COPY.cidrOption,
                            },
                            {
                                value: 'ip-range',
                                label: CONDITION_COPY.ipRangeOption,
                            },
                            {
                                value: 'weekday',
                                label: CONDITION_COPY.weekdayOption,
                            },
                        ]}
                    />
                </Field>
                {conditionKind === 'none' ? null : conditionKind === 'time' ? (
                    <>
                        <Field
                            label="Not before (`notBefore`)"
                            optional
                            hint={GRANT_CONDITION_HINT.time}
                        >
                            <TextInput
                                type="datetime-local"
                                value={notBefore}
                                onChange={(event) => {
                                    setNotBefore(event.target.value)
                                }}
                            />
                        </Field>
                        <Field label="Not after (`notAfter`)" optional>
                            <TextInput
                                type="datetime-local"
                                value={notAfter}
                                onChange={(event) => {
                                    setNotAfter(event.target.value)
                                }}
                            />
                        </Field>
                    </>
                ) : conditionKind === 'ip-range' ? (
                    <>
                        <Field
                            label={CONDITION_COPY.ipRangeFromLabel}
                            optional
                            hint={GRANT_CONDITION_HINT['ip-range']}
                        >
                            <TextInput
                                value={ipFrom}
                                onChange={(event) => {
                                    setIpFrom(event.target.value)
                                }}
                                mono
                                autoComplete="off"
                                placeholder={CONDITION_COPY.ipFromPlaceholder}
                            />
                        </Field>
                        <Field label={CONDITION_COPY.ipRangeToLabel} optional>
                            <TextInput
                                value={ipTo}
                                onChange={(event) => {
                                    setIpTo(event.target.value)
                                }}
                                mono
                                autoComplete="off"
                                placeholder={CONDITION_COPY.ipToPlaceholder}
                            />
                        </Field>
                    </>
                ) : conditionKind === 'weekday' ? (
                    <Field
                        label={GRANT_CONDITION_LABEL.weekday}
                        optional
                        hint={GRANT_CONDITION_HINT.weekday}
                    >
                        <div className="flex flex-wrap gap-3">
                            {CONDITION_COPY.weekdays.map((day) => (
                                <label
                                    key={day.value}
                                    className="flex items-center gap-2 text-sm"
                                >
                                    <input
                                        type="checkbox"
                                        checked={weekdays.includes(day.value)}
                                        onChange={(event) => {
                                            const checked = event.target.checked
                                            setWeekdays((current) =>
                                                checked
                                                    ? [
                                                          ...new Set([
                                                              ...current,
                                                              day.value,
                                                          ]),
                                                      ].sort(
                                                          (left, right) =>
                                                              left - right
                                                      )
                                                    : current.filter(
                                                          (value) =>
                                                              value !==
                                                              day.value
                                                      )
                                            )
                                        }}
                                    />
                                    <span>{day.label}</span>
                                </label>
                            ))}
                        </div>
                    </Field>
                ) : (
                    <Field
                        label={GRANT_CONDITION_LABEL[conditionKind]}
                        optional
                        hint={GRANT_CONDITION_HINT[conditionKind]}
                    >
                        {conditionKind === 'owner' ? (
                            <TextInput
                                value={ownerId}
                                onChange={(event) => {
                                    setOwnerId(event.target.value)
                                }}
                                mono
                                autoComplete="off"
                                placeholder="owner account id"
                            />
                        ) : conditionKind === 'environment' ? (
                            <TextInput
                                value={environmentKind}
                                onChange={(event) => {
                                    setEnvironmentKind(event.target.value)
                                }}
                                mono
                                autoComplete="off"
                                placeholder="staging or production"
                            />
                        ) : conditionKind === 'cidr' ? (
                            <TextInput
                                value={cidr}
                                onChange={(event) => {
                                    setCidr(event.target.value)
                                }}
                                mono
                                autoComplete="off"
                                placeholder={CONDITION_COPY.cidrPlaceholder}
                            />
                        ) : (
                            <TextInput
                                value={ip}
                                onChange={(event) => {
                                    setIp(event.target.value)
                                }}
                                mono
                                autoComplete="off"
                                placeholder="10.0.0.0/8"
                            />
                        )}
                    </Field>
                )}
                {conditionKind === 'ip' || conditionKind === 'environment' ? (
                    <p className="text-muted-foreground text-sm">
                        An {conditionKind} condition is evaluated against
                        request facts. The preview evaluates it when the request
                        IP or environment kind is supplied; when the fact is
                        missing the server refuses rather than allowing.
                    </p>
                ) : null}
                {conditionKind === 'cidr' ||
                conditionKind === 'ip-range' ||
                conditionKind === 'weekday' ? (
                    <p className="text-muted-foreground text-sm">
                        {CONDITION_COPY.requestFactNote}
                    </p>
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
