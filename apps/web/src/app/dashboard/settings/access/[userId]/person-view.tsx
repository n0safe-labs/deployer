'use client'

import { useState } from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import type { User } from '@deployer/identity-contracts'

import { EmptyState, PageFrame } from '@/components/dashboard'
import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import { PageError } from '@/components/dashboard/PageStates'
import { useManagedRoles } from '@/domains/roles/hooks'
import { useUser } from '@/domains/user/hooks'
import { useCan, useCapabilities } from '@/lib/access/permissions'
import { useSession } from '@/lib/auth'
import { AuthDashboardSettingsAccess } from '@/routes'
import { usePush } from '@/routes/hooks'

import { HistorySection } from '../_components/history-section'
import {
    PersonActionDialogs,
    type PersonTarget,
} from '../_components/person-action-dialogs'
import { PersonActionMenu } from '../_components/person-action-menu'
import { PlatformAccess } from '../_components/platform-access'
import { SessionsSection } from '../_components/sessions-section'
import { roleLabel } from '../_utils/roles'


const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function DangerZone({
    user,
    onRemove,
}: {
    user: User
    onRemove: () => void
}) {
    const canDelete = useCan('user:delete')
    const { data: session } = useSession()
    const self = session?.user.id === user.id

    return (
        <section aria-labelledby="person-danger" className="space-y-2">
            <h2 id="person-danger" className="text-lg font-semibold">
                Danger zone
            </h2>
            <div className="border-destructive/40 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3">
                <div className="min-w-0">
                    <p className="text-sm font-medium">Delete this person</p>
                    <p className="text-muted-foreground max-w-prose text-sm">
                        Deletes the person&apos;s account, their sessions and
                        their API keys. A project this person owns is not deleted
                        with it: the server refuses while one exists and names
                        the projects, so transfer ownership first.
                    </p>
                </div>
                {canDelete && !self ? (
                    <Button variant="destructive" onClick={onRemove}>
                        Delete person
                    </Button>
                ) : (
                    <p className="text-muted-foreground text-sm">
                        {self
                            ? 'You cannot delete the person you are signed in with.'
                            : 'Deleting a person needs the user:delete capability.'}
                    </p>
                )}
            </div>
        </section>
    )
}

function PersonContent({ userId }: { userId: string }) {
    const canRead = useCan('user:get')
    const canReadRoles = useCan('role:read')
    const canSetPassword = useCan('user:set-password')
    const canList = useCan('user:list')
    const capabilities = useCapabilities()
    const user = useUser(userId)
    const roles = useManagedRoles({ enabled: canReadRoles })
    const { data: session } = useSession()
    const [target, setTarget] = useState<PersonTarget | null>(null)
    const goToAccess = usePush(AuthDashboardSettingsAccess)

    if (!canRead) {
        return (
            <PageFrame
                template="detail"
                eyebrow="Settings · Access"
                title="Person"
            >
                <EmptyState
                    variant="denied"
                    capability="user:get"
                    reason="Reading one account is an account-administration read."
                    action={{
                        label: 'Back to people',
                        href: AuthDashboardSettingsAccess(),
                    }}
                />
            </PageFrame>
        )
    }

    if (!UUID_RE.test(userId)) {
        return (
            <PageFrame
                template="detail"
                eyebrow="Settings · Access"
                title="Person"
            >
                <EmptyState
                    title="Person not found"
                    reason="That address does not name an account."
                    action={{
                        label: 'Back to people',
                        href: AuthDashboardSettingsAccess(),
                    }}
                />
            </PageFrame>
        )
    }

    if (user.isPending) {
        return (
            <PageFrame
                template="detail"
                eyebrow="Settings · Access"
                title="Person"
            >
                <DeferredLoading busy shape="detail" rows={3} />
            </PageFrame>
        )
    }

    if (user.isError) {
        return (
            <PageFrame
                template="detail"
                eyebrow="Settings · Access"
                title="Person"
            >
                <PageError
                    title="Could not load this person"
                    onRetry={() => {
                        void user.refetch()
                    }}
                />
            </PageFrame>
        )
    }

    if (user.data === null) {
        return (
            <PageFrame
                template="detail"
                eyebrow="Settings · Access"
                title="Person"
            >
                <EmptyState
                    title="Person not found"
                    reason="The account may have been removed."
                    action={{
                        label: 'Back to people',
                        href: AuthDashboardSettingsAccess(),
                    }}
                />
            </PageFrame>
        )
    }

    const person = user.data
    const self = session?.user.id === person.id

    return (
        <PageFrame
            template="detail"
            eyebrow="Settings · Access"
            title={person.name}
            chips={[
                <Badge
                    key="state"
                    variant={person.banned === true ? 'destructive' : 'secondary'}
                >
                    {person.banned === true ? 'Suspended' : 'Active'}
                </Badge>,
                <Badge key="role" variant="outline">
                    {roleLabel(roles.data?.data, person.role)}
                    {person.role === undefined ? null : (
                        <span className="font-mono opacity-70">
                            {person.role}
                        </span>
                    )}
                </Badge>,
            ]}
            description={
                <span className="font-mono text-xs">{person.email}</span>
            }
            actions={
                <div className="flex flex-wrap items-center gap-2">
                    {canList ? (
                        <AuthDashboardSettingsAccess.Link className="text-muted-foreground hover:text-foreground text-sm underline underline-offset-4">
                            All people
                        </AuthDashboardSettingsAccess.Link>
                    ) : null}
                    {canSetPassword &&
                    session !== null &&
                    !self ? (
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                                setTarget({ user: person, action: 'password' })
                            }}
                        >
                            Set password
                        </Button>
                    ) : null}
                    <PersonActionMenu
                        user={person}
                        self={self}
                        capabilities={capabilities}
                        label="Actions"
                        onAction={(action) => {
                            setTarget({ user: person, action })
                        }}
                    />
                </div>
            }
        >
            <div className="space-y-8">
                <PlatformAccess
                    roleSlug={person.role}
                    roles={roles.data?.data}
                    canReadRoles={canReadRoles}
                    loading={roles.isPending}
                />
                <SessionsSection
                    userId={person.id}
                    currentSessionId={
                        session?.user.id === person.id
                            ? session.session.id
                            : undefined
                    }
                />
                <HistorySection userId={person.id} />
                <DangerZone
                    user={person}
                    onRemove={() => {
                        setTarget({ user: person, action: 'remove' })
                    }}
                />
            </div>

            <PersonActionDialogs
                target={target}
                onClose={() => {
                    setTarget(null)
                }}
                onRemoved={() => {
                    setTarget(null)
                    goToAccess({})
                }}
            />
        </PageFrame>
    )
}

export function PersonView({ userId }: { userId: string }) {
    return <PersonContent userId={userId} />
}
