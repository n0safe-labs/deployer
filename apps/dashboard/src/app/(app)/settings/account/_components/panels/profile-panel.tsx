'use client'

import { useState } from 'react'

import {
    Avatar,
    Badge,
    Button,
    Field,
    FormSheet,
    InlineAlert,
    KeyValueList,
    NotChecked,
    Panel,
    ReadError,
    SkeletonCard,
    Time,
    TextInput,
    errorMessage,
    rules,
    useFormState,
} from '@deployer/ui/dashboard'

import { RECOVERY_COPY } from '@/domains/identity-security/recovery-copy'
import { emailChangeGate } from '@/domains/identity-security/recovery-model'
import { roleLabel } from '@/domains/settings/format'
import {
    useAccount,
    useChangeEmail,
    useRecoveryStatus,
    useUpdateProfile,
} from '@/domains/settings/hooks'

/** The display name: remounted by its parent when the saved name changes, so it never goes stale. */
function NameForm({
    initialName,
    readOnly,
}: {
    initialName: string
    readOnly: boolean
}) {
    const save = useUpdateProfile()
    const form = useFormState({
        initial: { name: initialName },
        rules: {
            name: [
                rules.required('Enter a display name'),
                rules.maxLength(120, 'Use 120 characters or fewer'),
            ],
        },
    })

    return (
        <form
            onSubmit={form.submit((values) => {
                save.mutate(values.name.trim())
            })}
            noValidate
            className="flex flex-wrap items-end gap-3"
        >
            <Field
                label="Display name"
                hint="Shown to other people across the dashboard."
                error={form.error('name')}
                required
                className="min-w-64 flex-1"
            >
                <TextInput
                    {...form.bind('name')}
                    autoComplete="name"
                    maxLength={120}
                    disabled={readOnly}
                />
            </Field>
            <Button
                type="submit"
                variant="primary"
                loading={save.pending}
                disabled={readOnly || !form.dirty}
            >
                Save name
            </Button>
        </form>
    )
}

function ChangeEmailSheet({
    open,
    onOpenChange,
    currentEmail,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    currentEmail: string
}) {
    const change = useChangeEmail()
    const form = useFormState({
        initial: { email: '' },
        rules: { email: [rules.email('Enter the new email address')] },
        validate: (values) =>
            values.email.trim().toLowerCase() === currentEmail.toLowerCase()
                ? { email: 'That is already your email address' }
                : {},
    })

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) form.reset()
                onOpenChange(next)
            }}
            title="Change email address"
            description={`A confirmation goes to the new address and a warning to ${currentEmail}. Nothing changes until the link is followed.`}
            submitLabel="Request email change"
            pending={change.pending}
            onSubmit={form.submit((values) => {
                change.mutate(values.email.trim(), {
                    onSuccess: () => {
                        form.reset()
                        onOpenChange(false)
                    },
                })
            })}
            error={change.error ? errorMessage(change.error) : undefined}
        >
            <Field
                label="New email address"
                hint="Your sign-in email stays the same until you follow the link sent here."
                error={form.error('email')}
                required
            >
                <TextInput
                    {...form.bind('email')}
                    type="email"
                    autoComplete="email"
                />
            </Field>
        </FormSheet>
    )
}

/** Who you are on this platform: name, email, role, and since when. */
export function ProfilePanel({ readOnly = false }: { readOnly?: boolean }) {
    const query = useAccount()
    const recovery = useRecoveryStatus()
    const data = query.data
    const profile = data?.profile ?? null
    const [emailOpen, setEmailOpen] = useState(false)
    const retry = () => void query.refetch()
    const emailGate = emailChangeGate(recovery.data)

    let body
    if (query.isPending) {
        body = <SkeletonCard lines={4} />
    } else if (query.isError && !data) {
        body = <ReadError what="your profile" onRetry={retry} />
    } else if (profile === null) {
        body = (
            <NotChecked sources={['your profile']} onRetry={retry}>
                Your name, email and role could not be read, so none of them are
                shown.
            </NotChecked>
        )
    } else {
        body = (
            <div className="space-y-6">
                {readOnly ? (
                    <p className="text-muted-foreground">
                        Profile changes are disabled because this session is
                        impersonating another account and is read-only.
                    </p>
                ) : null}
                <div className="flex items-center gap-4">
                    <Avatar
                        name={profile.name}
                        src={profile.image ?? undefined}
                    />
                    <div className="min-w-0">
                        <p className="font-medium break-words">
                            {profile.name}
                        </p>
                        <p className="text-muted-foreground break-words">
                            {profile.email}
                        </p>
                    </div>
                </div>
                <NameForm
                    key={profile.name}
                    initialName={profile.name}
                    readOnly={readOnly}
                />
                <KeyValueList
                    items={[
                        {
                            label: 'Email address',
                            value: (
                                <span className="flex flex-wrap items-center gap-2">
                                    {profile.email}
                                    <Badge>
                                        {profile.emailVerified
                                            ? 'Verified'
                                            : 'Not verified'}
                                    </Badge>
                                    <Button
                                        size="sm"
                                        disabled={
                                            readOnly || !emailGate.available
                                        }
                                        onClick={() => {
                                            setEmailOpen(true)
                                        }}
                                    >
                                        Change email address
                                    </Button>
                                </span>
                            ),
                        },
                        {
                            label: 'Platform role',
                            value: roleLabel(profile.role),
                        },
                        {
                            label: 'Member since',
                            value: (
                                <Time
                                    value={profile.createdAt}
                                    mode="absolute"
                                />
                            ),
                        },
                    ]}
                />
                {emailGate.available ? null : (
                    <InlineAlert
                        tone={recovery.isError ? 'danger' : 'warn'}
                        title={RECOVERY_COPY.emailChangeUnavailableTitle}
                    >
                        <p>{emailGate.note}</p>
                        {emailGate.reason === null ? null : (
                            <p className="font-mono text-xs">
                                {emailGate.reason}
                            </p>
                        )}
                    </InlineAlert>
                )}
                <ChangeEmailSheet
                    open={emailOpen}
                    onOpenChange={setEmailOpen}
                    currentEmail={profile.email}
                />
            </div>
        )
    }

    return (
        <Panel
            title="Profile"
            description="How you appear to other people on this platform."
            padded
        >
            {body}
        </Panel>
    )
}
