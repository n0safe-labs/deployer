'use client'


import { PartialBanner } from '@/components/dashboard/PageStates'
import { useUserCount } from '@/domains/user/hooks'
import { formatNumber } from '@/lib/format'
import { AuthDashboardSettingsAccess } from '@/routes'

function CountLink({
    value,
    href,
}: {
    value: number | undefined
    /** Search already serialized, e.g. `{ role: 'admin' }`. */
    href: { role?: string; status?: string }
}) {
    const text =
        value === undefined ? (
            <span className="text-muted-foreground tabular-nums">—</span>
        ) : (
            <span className="tabular-nums">{formatNumber(value)}</span>
        )
    if (value === undefined) return text
    return (
        <AuthDashboardSettingsAccess.Link
            search={href}
            className="font-medium underline underline-offset-4"
        >
            {text}
        </AuthDashboardSettingsAccess.Link>
    )
}

/**
 * The review lens: the server counts that tell an operator whether the
 * platform's access is still what they think it is. Project-membership coverage
 * is absent rather than approximated: the API has no membership-by-person read
 * yet, and a number derived from the caller's own projects would be a lie.
 */
export function ReviewSection({ accounts }: { accounts: number | undefined }) {
    const superAdmins = useUserCount({ role: 'superAdmin' })
    const admins = useUserCount({ role: 'admin' })
    const suspended = useUserCount({ banned: true })

    const failed = [superAdmins, admins, suspended].some(
        (query) => query.isError
    )

    const rows = [
        {
            label: 'Super admins',
            detail: 'Hold every capability, including platform secrets and impersonation.',
            value: superAdmins.data?.count,
            href: { role: 'superAdmin' },
        },
        {
            label: 'Admins',
            detail: 'Administer people and roles without the system-level capabilities.',
            value: admins.data?.count,
            href: { role: 'admin' },
        },
        {
            label: 'Suspended accounts',
            detail: 'Cannot sign in. Their project memberships and owned projects are untouched.',
            value: suspended.data?.count,
            href: { status: 'banned' },
        },
    ]

    return (
        <div className="space-y-4">
            {failed ? (
                <PartialBanner
                    message="Some review counts could not be read."
                    sources={[
                        superAdmins.isError ? 'super admins' : '',
                        admins.isError ? 'admins' : '',
                        suspended.isError ? 'suspended accounts' : '',
                    ].filter((source) => source !== '')}
                    onRetry={() => {
                        void superAdmins.refetch()
                        void admins.refetch()
                        void suspended.refetch()
                    }}
                />
            ) : null}

            <p className="text-muted-foreground text-sm">
                {accounts === undefined
                    ? 'Accounts are loading.'
                    : `${formatNumber(accounts)} accounts on this platform.`}
            </p>

            <ul className="border-border/60 divide-border/60 divide-y border-y">
                {rows.map((row) => (
                    <li
                        key={row.label}
                        className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3"
                    >
                        <div className="min-w-0">
                            <p className="text-sm font-medium">{row.label}</p>
                            <p className="text-muted-foreground max-w-prose text-sm">
                                {row.detail}
                            </p>
                        </div>
                        <CountLink value={row.value} href={row.href} />
                    </li>
                ))}
            </ul>

            <p className="text-muted-foreground max-w-prose text-sm">
                Project-membership coverage is not shown: the platform has no
                read that lists a person’s projects across the fleet, and a
                count built from the projects you share with them would
                understate the truth.
            </p>
        </div>
    )
}
