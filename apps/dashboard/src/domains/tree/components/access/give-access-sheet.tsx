'use client'

import { useState } from 'react'

import {
    Button,
    Field,
    FormSheet,
    InlineAlert,
    SegmentedControl,
    Select,
} from '@deployer/ui/dashboard'

import {
    groupRoleSchema,
    useGrantGroupAccess,
    type GroupRole,
} from '../../hooks/access-store'

import { GROUP_ROLE_LABEL, GROUP_ROLES } from './types'

import type { useAccessData } from './use-access-data'

type AccessData = ReturnType<typeof useAccessData>

/**
 * Give one person or everyone holding a platform role a group role. The server ranks the grant
 * against the caller's own role; the sheet offers the four fixed group roles and reports what it
 * refuses.
 */
export function GiveAccessSheet({
    open,
    onOpenChange,
    groupId,
    groupName,
    data,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    groupId: string
    groupName: string
    data: AccessData
}) {
    const create = useGrantGroupAccess()
    const [subjectType, setSubjectType] = useState<'user' | 'role'>('user')
    const [subjectId, setSubjectId] = useState('')
    const [role, setRole] = useState<GroupRole | ''>('')

    const reset = () => {
        setSubjectType('user')
        setSubjectId('')
        setRole('')
    }
    const close = (next: boolean) => {
        if (!next) {
            reset()
            create.reset()
        }
        onOpenChange(next)
    }

    const subjectOptions =
        subjectType === 'user'
            ? data.people.map((person) => ({
                  value: person.id,
                  label: person.label,
                  description: person.detail,
              }))
            : data.roles.map((entry) => ({
                  value: entry.name,
                  label: entry.label,
                  description: `Everyone with the ${entry.name} role`,
              }))
    const subjectChosen = subjectOptions.some(
        (option) => option.value === subjectId
    )

    const peopleFailed =
        data.peopleQuery.isError && data.peopleQuery.data === undefined
    const rolesFailed =
        data.rolesQuery.isError && data.rolesQuery.data === undefined
    const subjectFailed = subjectType === 'user' ? peopleFailed : rolesFailed

    return (
        <FormSheet
            open={open}
            onOpenChange={close}
            title="Give access"
            description={`Choose a person or a platform role, and what they can do in ${groupName}. It applies to everything below.`}
            submitLabel="Give access"
            pending={create.isPending}
            submitDisabled={create.isPending || !subjectChosen || role === ''}
            error={create.error?.message}
            onSubmit={(event) => {
                event.preventDefault()
                if (!subjectChosen || role === '') return
                create.mutate(
                    {
                        groupId,
                        subjectType,
                        subjectId,
                        role,
                    },
                    {
                        onSuccess: () => {
                            close(false)
                        },
                    }
                )
            }}
        >
            <div className="space-y-5">
                <Field label="Give access to" group>
                    <SegmentedControl
                        aria-label="Give access to"
                        value={subjectType}
                        onValueChange={(next) => {
                            setSubjectType(next === 'role' ? 'role' : 'user')
                            setSubjectId('')
                        }}
                        options={[
                            { value: 'user', label: 'A person' },
                            { value: 'role', label: 'A role' },
                        ]}
                    />
                </Field>

                <Field
                    label={subjectType === 'user' ? 'Person' : 'Platform role'}
                    required
                    hint={
                        subjectType === 'user'
                            ? 'Only people with an account can be chosen. Invite someone first if they are not listed.'
                            : 'Everyone holding this platform role receives the group role.'
                    }
                >
                    <Select
                        value={subjectId}
                        onValueChange={setSubjectId}
                        placeholder={
                            subjectType === 'user'
                                ? data.peopleQuery.isPending
                                    ? 'Loading people'
                                    : 'Choose a person'
                                : data.rolesQuery.isPending
                                  ? 'Loading roles'
                                  : 'Choose a role'
                        }
                        disabled={subjectOptions.length === 0}
                        options={subjectOptions}
                    />
                </Field>
                {subjectFailed ? (
                    <InlineAlert
                        tone="warn"
                        title={
                            subjectType === 'user'
                                ? 'People not checked'
                                : 'Roles not checked'
                        }
                        action={
                            <Button
                                size="sm"
                                onClick={() =>
                                    void (subjectType === 'user'
                                        ? data.peopleQuery.refetch()
                                        : data.rolesQuery.refetch())
                                }
                            >
                                Try again
                            </Button>
                        }
                    >
                        {subjectType === 'user'
                            ? 'Couldn’t read the people list, so no one can be chosen. Listing people needs permission to see users.'
                            : 'Couldn’t read the role list, so no platform role can be chosen.'}
                    </InlineAlert>
                ) : null}
                {subjectType === 'user' && data.peoplePartial ? (
                    <p className="text-muted-foreground text-sm">
                        Only the first {String(data.people.length)} people are
                        listed.
                    </p>
                ) : null}

                <Field
                    label="Group role"
                    required
                    hint={`${GROUP_ROLE_LABEL.viewer} can see the group, ${GROUP_ROLE_LABEL.developer} can change services, ${GROUP_ROLE_LABEL.maintainer} can manage settings, and ${GROUP_ROLE_LABEL.owner} can change access.`}
                >
                    <Select
                        value={role}
                        onValueChange={(value) => {
                            const parsed = groupRoleSchema.safeParse(value)
                            if (parsed.success) setRole(parsed.data)
                        }}
                        placeholder="Choose a group role"
                        options={GROUP_ROLES.map((entry) => ({
                            value: entry,
                            label: GROUP_ROLE_LABEL[entry],
                        }))}
                    />
                </Field>
            </div>
        </FormSheet>
    )
}
