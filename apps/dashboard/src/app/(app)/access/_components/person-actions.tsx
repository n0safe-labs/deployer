'use client'

import { useState } from 'react'

import type { AccessUserRow } from '@deployer/bff-contracts'
import {
    Button,
    ConfirmDialog,
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    notify,
    rules,
    Select,
    TextInput,
    useFormState,
    type ActionMenuItem,
} from '@deployer/ui/dashboard'

import { PasswordInput } from '@/components/forms/password-input'
import {
    useChangeRole,
    useDeletePerson,
    useRevokeAllSessions,
    useRoleCatalogue,
    useSetPassword,
    useSuspension,
    type AccessCapabilities,
} from '@/domains/access/hooks'
import {
    mayAdministerPerson,
    mayImpersonatePerson,
} from '@/domains/access/models/person-model'
import { ACCESS_SECURITY_COPY } from '@/domains/access/models/security-actions-copy'
import { authClient } from '@/lib/auth'
import {
    generatePassword,
    PASSWORD_MAX,
    PASSWORD_MIN,
} from '@/lib/auth/password'

import { StepUpNotice, useStepUpBlocked } from './step-up'

export type PersonAction =
    'role' | 'suspend' | 'sessions' | 'password' | 'impersonate' | 'remove'

export interface PersonTarget {
    person: AccessUserRow
    action: PersonAction
}

/**
 * The verbs for one person, in rising order of consequence with the destructive one last.
 *
 * A verb the caller does not hold is absent, not disabled: the server would refuse it for good.
 * A verb that only needs a passkey proof is disabled while that proof is missing, and the
 * notice above the list says why.
 */
export function personActionItems({
    person,
    caps,
    blocked,
    onAction,
}: {
    person: AccessUserRow
    caps: AccessCapabilities
    blocked: boolean
    onAction: (action: PersonAction) => void
}): ActionMenuItem[] {
    if (person.isYou) return []
    // The server refuses another account to a non-administrator and to an administrator who
    // does not strictly outrank the target. Do not offer verbs that rule will reject.
    if (!mayAdministerPerson(caps.viewer, person)) return []
    const items: ActionMenuItem[] = []
    if (caps.can('user:set-role') && caps.can('role:read')) {
        items.push({
            label: 'Change role',
            disabled: blocked,
            onSelect: () => {
                onAction('role')
            },
        })
    }
    if (caps.can(person.suspended ? 'user:unban' : 'user:ban')) {
        items.push({
            label: person.suspended ? 'Reinstate person' : 'Suspend person',
            disabled: blocked,
            onSelect: () => {
                onAction('suspend')
            },
        })
    }
    if (caps.can('session:delete')) {
        items.push({
            label: ACCESS_SECURITY_COPY.revokeAllSessions,
            disabled: blocked,
            onSelect: () => {
                onAction('sessions')
            },
        })
    }
    if (caps.can('user:set-password')) {
        items.push({
            label: 'Set temporary password',
            disabled: blocked,
            onSelect: () => {
                onAction('password')
            },
        })
    }
    if (
        caps.can('user:impersonate') &&
        mayImpersonatePerson(caps.viewer, person)
    ) {
        items.push({
            label: 'Impersonate',
            disabled: blocked,
            onSelect: () => {
                onAction('impersonate')
            },
        })
    }
    if (caps.can('user:delete')) {
        items.push({
            label: 'Delete person',
            tone: 'danger',
            separatorBefore: items.length > 0,
            disabled: blocked,
            onSelect: () => {
                onAction('remove')
            },
        })
    }
    return items
}

/** `a, b and c`; long lists are counted instead of printed. */
function summarise(keys: readonly string[]): string {
    if (keys.length <= 3) return keys.join(', ')
    return `${keys.slice(0, 3).join(', ')} and ${String(keys.length - 3)} more`
}

function ChangeRoleSheet({
    person,
    onClose,
}: {
    person: AccessUserRow
    onClose: () => void
}) {
    const catalogue = useRoleCatalogue()
    const blocked = useStepUpBlocked()
    const change = useChangeRole(onClose)
    const form = useFormState({
        initial: { role: '' },
        rules: { role: [rules.required('Choose the new role')] },
    })

    const roles = catalogue.data?.roles ?? []
    // The role they already hold is not a change, so it is not offered.
    const options = roles.filter(
        (role) => role.grantable && role.name !== person.role
    )
    const current = roles.find((role) => role.name === person.role)
    const next = roles.find((role) => role.name === form.values.role)
    const before = current?.permissions ?? []
    const after = next?.permissions ?? []
    const gained = after.filter((key) => !before.includes(key))
    const lost = before.filter((key) => !after.includes(key))

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Change the role of ${person.name}`}
            description="Their sessions end when the role changes, so they sign in again with the new access."
            submitLabel="Change role"
            onSubmit={form.submit((values) => {
                change.mutate({
                    params: { id: person.id },
                    body: { role: values.role },
                })
            })}
            pending={change.pending}
            submitDisabled={blocked || catalogue.data === undefined}
            error={change.error ? errorMessage(change.error) : undefined}
        >
            <div className="space-y-4">
                <StepUpNotice quiet />
                {catalogue.isPending ? (
                    <p className="text-muted-foreground">Reading the roles…</p>
                ) : catalogue.isError ? (
                    <InlineAlert tone="danger" title="Couldn’t read the roles">
                        Without the role list there is nothing to choose from.
                        Close this and try again.
                    </InlineAlert>
                ) : (
                    <>
                        <Field
                            label="New role"
                            required
                            hint={`Currently ${current?.label ?? person.roleLabel ?? 'no role'}. Only roles below your own are offered.`}
                            error={form.error('role')}
                        >
                            <Select
                                value={form.values.role}
                                onValueChange={(role) => {
                                    form.set('role', role)
                                }}
                                placeholder="Choose a role"
                                disabled={options.length === 0}
                                options={options.map((role) => ({
                                    value: role.name,
                                    label: role.label,
                                    description: `Rank ${String(role.rank)}`,
                                }))}
                            />
                        </Field>
                        {options.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                No other role ranks below yours, so there is
                                nothing you can assign here.
                            </p>
                        ) : null}
                        {next !== undefined ? (
                            <div className="border-border space-y-2 rounded-lg border p-4 text-sm">
                                <p className="font-medium">What changes</p>
                                {next.description ? (
                                    <p className="text-muted-foreground">
                                        {next.description}
                                    </p>
                                ) : null}
                                {gained.length === 0 && lost.length === 0 ? (
                                    <p className="text-muted-foreground">
                                        The same capabilities as today.
                                    </p>
                                ) : null}
                                {gained.length > 0 ? (
                                    <p>
                                        <span className="font-medium">
                                            Gains
                                        </span>{' '}
                                        <span className="text-muted-foreground">
                                            {summarise(gained)}
                                        </span>
                                    </p>
                                ) : null}
                                {lost.length > 0 ? (
                                    <p>
                                        <span className="font-medium">
                                            Loses
                                        </span>{' '}
                                        <span className="text-muted-foreground">
                                            {summarise(lost)}
                                        </span>
                                    </p>
                                ) : null}
                            </div>
                        ) : null}
                    </>
                )}
            </div>
        </FormSheet>
    )
}

function SuspendDialog({
    person,
    onClose,
}: {
    person: AccessUserRow
    onClose: () => void
}) {
    const suspending = !person.suspended
    const mutation = useSuspension(suspending, onClose)
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`${suspending ? 'Suspend' : 'Reinstate'} ${person.name}?`}
            consequence={
                suspending
                    ? 'Their sessions end and they cannot sign in. Their project access and the projects they own stay as they are.'
                    : 'They can sign in again. Sessions that ended are not restored.'
            }
            confirmLabel={suspending ? 'Suspend person' : 'Reinstate person'}
            destructive={suspending}
            pending={mutation.pending}
            onConfirm={() =>
                mutation.mutateAsync({
                    params: { id: person.id },
                    body: { suspended: suspending },
                })
            }
        />
    )
}

function DeleteDialog({
    person,
    onClose,
    onRemoved,
}: {
    person: AccessUserRow
    onClose: () => void
    onRemoved: () => void
}) {
    const mutation = useDeletePerson(onRemoved)
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Delete ${person.name}?`}
            consequence="Deletes the account, its sessions and its API keys. A project this person owns is not deleted: the server refuses while one exists and names it, so transfer ownership first. This cannot be undone."
            confirmLabel="Delete person"
            confirmPhrase={person.name}
            pending={mutation.pending}
            onConfirm={() =>
                mutation.mutateAsync({ params: { id: person.id } })
            }
        />
    )
}

function RevokeAllSessionsDialog({
    person,
    onClose,
}: {
    person: AccessUserRow
    onClose: () => void
}) {
    const mutation = useRevokeAllSessions(onClose)
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={ACCESS_SECURITY_COPY.revokeAllTitle}
            consequence={ACCESS_SECURITY_COPY.revokeAllConsequence}
            confirmLabel={ACCESS_SECURITY_COPY.revokeAllConfirm}
            pending={mutation.pending}
            onConfirm={() =>
                mutation.mutateAsync({
                    params: { id: person.id },
                })
            }
        />
    )
}

function PasswordSheet({
    person,
    onClose,
}: {
    person: AccessUserRow
    onClose: () => void
}) {
    const blocked = useStepUpBlocked()
    const mutation = useSetPassword(onClose)
    // Bumped by "Generate" so the box remounts with the new password visible: it is read out loud.
    const [generated, setGenerated] = useState(0)
    const form = useFormState({
        initial: { password: '' },
        rules: {
            password: [
                rules.minLength(
                    PASSWORD_MIN,
                    `Use at least ${String(PASSWORD_MIN)} characters`
                ),
            ],
        },
    })

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Set a temporary password for ${person.name}`}
            description="For a platform with no mail: tell them the password yourself. Setting it signs them out everywhere."
            submitLabel="Set password"
            onSubmit={form.submit((values) => {
                mutation.mutate({
                    params: { id: person.id },
                    body: { password: values.password },
                })
            })}
            pending={mutation.pending}
            submitDisabled={blocked}
            error={mutation.error ? errorMessage(mutation.error) : undefined}
        >
            <div className="space-y-4">
                <StepUpNotice quiet />
                <Field
                    label="Temporary password"
                    required
                    hint={`${String(PASSWORD_MIN)} to ${String(PASSWORD_MAX)} characters. It is not shown again once you save: note it down first.`}
                    error={form.error('password')}
                >
                    <PasswordInput
                        key={generated}
                        {...form.bind('password')}
                        defaultShown={generated > 0}
                        autoComplete="new-password"
                        strength
                    />
                </Field>
                <Button
                    size="sm"
                    onClick={() => {
                        form.set('password', generatePassword())
                        setGenerated((count) => count + 1)
                    }}
                >
                    Generate a password
                </Button>
            </div>
        </FormSheet>
    )
}

function ImpersonateSheet({
    person,
    onClose,
}: {
    person: AccessUserRow
    onClose: () => void
}) {
    const blocked = useStepUpBlocked()
    const form = useFormState({
        initial: { reason: '' },
        rules: {
            reason: [
                rules.minLength(5, 'Say why, in at least 5 characters'),
                rules.maxLength(200, 'Use 200 characters or fewer'),
            ],
        },
    })

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Impersonate ${person.name}`}
            description="Act as this person for one hour, read only. The reason goes into the audit log and they are not told."
            submitLabel="Start impersonating"
            onSubmit={form.submit(async (values) => {
                try {
                    const result = await authClient.impersonate({
                        userId: person.id,
                        reason: values.reason.trim(),
                    })
                    if (result.error) {
                        notify.failure('Impersonate', result.error.message)
                        return
                    }
                    notify.success(
                        'Impersonating',
                        `You are acting as ${person.name}, read only.`
                    )
                    window.location.assign('/')
                } catch (error) {
                    notify.failure('Impersonate', error)
                }
            })}
            pending={form.submitting}
            submitDisabled={blocked}
        >
            <div className="space-y-4">
                <StepUpNotice quiet />
                <Field
                    label="Reason"
                    required
                    hint="Recorded in the audit log with your name, such as “Checking why the invitation failed”."
                    error={form.error('reason')}
                >
                    <TextInput
                        {...form.bind('reason')}
                        autoComplete="off"
                        maxLength={200}
                    />
                </Field>
            </div>
        </FormSheet>
    )
}

/**
 * Whichever sheet or dialog the chosen verb opens. Mount ONE per page, with `target` as the open
 * decision, so a list of twenty rows does not hold twenty mutations.
 */
export function PersonActionDialogs({
    target,
    onClose,
    onRemoved,
}: {
    target: PersonTarget | null
    onClose: () => void
    onRemoved: () => void
}) {
    if (target === null) return null
    switch (target.action) {
        case 'role':
            return <ChangeRoleSheet person={target.person} onClose={onClose} />
        case 'suspend':
            return <SuspendDialog person={target.person} onClose={onClose} />
        case 'sessions':
            return (
                <RevokeAllSessionsDialog
                    person={target.person}
                    onClose={onClose}
                />
            )
        case 'password':
            return <PasswordSheet person={target.person} onClose={onClose} />
        case 'impersonate':
            return <ImpersonateSheet person={target.person} onClose={onClose} />
        case 'remove':
            return (
                <DeleteDialog
                    person={target.person}
                    onClose={onClose}
                    onRemoved={onRemoved}
                />
            )
    }
}
