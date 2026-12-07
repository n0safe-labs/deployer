'use client'

import { useMemo, useState } from 'react'

import {
    Checkbox,
    Field,
    FormSheet,
    InlineAlert,
    SegmentedControl,
    Select,
    Switch,
    Button,
} from '@deployer/ui/dashboard'

import {
    describeEnvKinds,
    ENV_KIND_LABEL,
    grantProblem,
    grantReach,
    normalizeEnvKinds,
    offeredRoles,
    roleById,
    type GrantDraft,
    type GrantSubject,
    type GroupGrant,
} from '../../access'
import { groupById } from '../../path'
import { ENV_KINDS, type EnvKind, type TreeState } from '../../types'

import { PermissionList } from './permission-list'

import type { useAccessData } from './use-access-data'

type AccessData = ReturnType<typeof useAccessData>

function plural(count: number, one: string, many: string): string {
    return `${String(count)} ${count === 1 ? one : many}`
}

/** Give a person or a team a role on this group, see what it reaches, then confirm. */
export function GiveAccessSheet({
    open,
    onOpenChange,
    state,
    groupId,
    grants,
    data,
    onGive,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    state: TreeState
    groupId: string
    grants: readonly GroupGrant[]
    data: AccessData
    onGive: (draft: GrantDraft) => void
}) {
    const group = groupById(state, groupId)
    const groupName = group?.name ?? 'this group'
    const [kind, setKind] = useState<'user' | 'team'>('user')
    const [subjectId, setSubjectId] = useState('')
    const [roleId, setRoleId] = useState('')
    const [subtree, setSubtree] = useState<'subtree' | 'here'>('subtree')
    const [limited, setLimited] = useState(false)
    const [kinds, setKinds] = useState<EnvKind[]>(['production'])

    const reset = () => {
        setKind('user')
        setSubjectId('')
        setRoleId('')
        setSubtree('subtree')
        setLimited(false)
        setKinds(['production'])
    }
    const close = (next: boolean) => {
        if (!next) reset()
        onOpenChange(next)
    }

    const subjects: readonly GrantSubject[] =
        kind === 'user' ? data.people : data.teams.items
    const subject = subjects.find((entry) => entry.id === subjectId)
    const role = roleById(data.roles, roleId)
    const offered = useMemo(() => offeredRoles(data.roles), [data.roles])

    const draft: GrantDraft | null =
        subject === undefined || role === undefined
            ? null
            : {
                  groupId,
                  subject: {
                      kind: subject.kind,
                      id: subject.id,
                      label: subject.label,
                      ...(subject.detail === undefined
                          ? {}
                          : { detail: subject.detail }),
                  },
                  roleId: role.id,
                  applyToSubtree: subtree === 'subtree',
                  envKinds: limited ? normalizeEnvKinds(kinds) : null,
              }
    const problem =
        draft === null ? null : grantProblem(grants, state, data.roles, draft)
    const reach = grantReach(state, data.roles, {
        groupId,
        roleId,
        applyToSubtree: subtree === 'subtree',
    })

    const peopleFailed =
        data.peopleQuery.isError && data.peopleQuery.data === undefined
    const rolesFailed =
        data.rolesQuery.isError && data.rolesQuery.data === undefined

    const preview =
        draft === null
            ? null
            : `This gives ${draft.subject.label} ${plural(reach.permissions, 'permission', 'permissions')} in ${groupName} ${
                  draft.applyToSubtree
                      ? `and ${plural(reach.services, 'service', 'services')} below.`
                      : `only, with ${plural(reach.services, 'service', 'services')} placed directly in it.`
              }${draft.envKinds === null ? '' : ` Only in ${describeEnvKinds(draft.envKinds).toLowerCase()}.`}`

    return (
        <FormSheet
            open={open}
            onOpenChange={close}
            title="Give access"
            description={`Choose who, and what they can do in ${groupName}. It applies to everything below unless you limit it.`}
            submitLabel="Give access"
            submitDisabled={draft === null || problem !== null}
            onSubmit={(event) => {
                event.preventDefault()
                if (draft === null || problem !== null) return
                onGive(draft)
                reset()
            }}
        >
            <div className="space-y-5">
                {data.teams.available ? (
                    <Field label="Give access to" group>
                        <SegmentedControl
                            aria-label="Give access to"
                            value={kind}
                            onValueChange={(next) => {
                                setKind(next === 'team' ? 'team' : 'user')
                                setSubjectId('')
                            }}
                            options={[
                                { value: 'user', label: 'A person' },
                                { value: 'team', label: 'A team' },
                            ]}
                        />
                    </Field>
                ) : null}

                <Field
                    label={kind === 'user' ? 'Person' : 'Team'}
                    required
                    hint={
                        kind === 'user'
                            ? 'Only people with an account can be chosen. Invite someone first if they are not listed.'
                            : undefined
                    }
                >
                    <Select
                        value={subjectId}
                        onValueChange={setSubjectId}
                        placeholder={
                            data.peopleQuery.isPending && kind === 'user'
                                ? 'Loading people'
                                : kind === 'user'
                                  ? 'Choose a person'
                                  : 'Choose a team'
                        }
                        disabled={subjects.length === 0}
                        options={subjects.map((entry) => ({
                            value: entry.id,
                            label: entry.label,
                            ...(entry.detail === undefined
                                ? {}
                                : { description: entry.detail }),
                        }))}
                    />
                </Field>
                {peopleFailed && kind === 'user' ? (
                    <InlineAlert
                        tone="warn"
                        title="People not checked"
                        action={
                            <Button
                                size="sm"
                                onClick={() => void data.peopleQuery.refetch()}
                            >
                                Try again
                            </Button>
                        }
                    >
                        Couldn’t read the people list, so no one can be chosen.
                        Listing people needs permission to see users.
                    </InlineAlert>
                ) : null}
                {data.peoplePartial && kind === 'user' ? (
                    <p className="text-muted-foreground text-sm">
                        Only the first {String(data.people.length)} people are
                        listed.
                    </p>
                ) : null}

                <Field
                    label="Role"
                    required
                    hint="What they can do. Roles are managed under Access, Roles."
                >
                    <Select
                        value={roleId}
                        onValueChange={setRoleId}
                        placeholder={
                            data.rolesQuery.isPending
                                ? 'Loading roles'
                                : 'Choose a role'
                        }
                        disabled={offered.length === 0}
                        options={offered.map((entry) => ({
                            value: entry.id,
                            label: entry.label,
                            description: plural(
                                entry.permissions.length,
                                'permission',
                                'permissions'
                            ),
                        }))}
                    />
                </Field>
                {rolesFailed ? (
                    <InlineAlert tone="warn" title="Roles not checked">
                        Couldn’t read the role list, so no role can be offered.
                    </InlineAlert>
                ) : null}
                {role === undefined ? null : (
                    <div className="border-border bg-muted/40 rounded-lg border p-3">
                        <p className="mb-2 text-sm font-medium">
                            {role.label} can
                        </p>
                        <PermissionList
                            permissions={role.permissions}
                            info={data.info}
                        />
                    </div>
                )}

                <Field label="Applies to" group>
                    <SegmentedControl
                        aria-label="Applies to"
                        value={subtree}
                        onValueChange={(next) => {
                            setSubtree(next === 'here' ? 'here' : 'subtree')
                        }}
                        options={[
                            { value: 'subtree', label: 'This group and below' },
                            { value: 'here', label: 'This group only' },
                        ]}
                    />
                </Field>

                <Field label="Environments" group>
                    <div className="space-y-2">
                        <Switch
                            checked={!limited}
                            onCheckedChange={(next) => {
                                setLimited(!next)
                            }}
                            label="All environments"
                            description="Turn off to limit the permissions to some kinds of environment."
                        />
                        {limited ? (
                            <div className="space-y-1.5 pl-1">
                                {ENV_KINDS.map((entry) => (
                                    <Checkbox
                                        key={entry}
                                        label={ENV_KIND_LABEL[entry]}
                                        checked={kinds.includes(entry)}
                                        onCheckedChange={(next) => {
                                            setKinds((current) =>
                                                next
                                                    ? [...current, entry]
                                                    : current.filter(
                                                          (item) =>
                                                              item !== entry
                                                      )
                                            )
                                        }}
                                    />
                                ))}
                            </div>
                        ) : null}
                    </div>
                </Field>

                <div aria-live="polite">
                    {problem !== null ? (
                        <InlineAlert tone="warn">{problem}</InlineAlert>
                    ) : preview === null ? null : (
                        <InlineAlert tone="info">{preview}</InlineAlert>
                    )}
                </div>
            </div>
        </FormSheet>
    )
}
