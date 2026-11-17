'use client'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import { useUserCount } from '@/domains/user/hooks'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

/**
 * The access review lens (`/settings/users?view=review`).
 *
 * Every number is a server count over the whole directory, never a length of the
 * loaded page: the page it sits on exists because a page-local count once told an
 * operator that a real account did not exist.
 *
 * The 2FA row is deliberately not a number. The user list exposes no per-account
 * second-factor state, and a fabricated `0` would read as "every super admin has
 * 2FA" — the opposite of a review.
 */
function ReviewCount({
    label,
    description,
    count,
    loading,
    error,
    onShow,
    showLabel,
    tone,
}: {
    label: string
    description: string
    count: number | undefined
    loading: boolean
    error: unknown
    onShow?: () => void
    showLabel?: string
    tone?: 'warning'
}) {
    return (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b py-3 last:border-b-0">
            <div className="min-w-0 space-y-0.5">
                <p className="font-medium">{label}</p>
                <p className="text-muted-foreground text-sm">{description}</p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
                {error === null || error === undefined ? (
                    <Badge variant={tone === 'warning' ? 'destructive' : 'secondary'}>
                        {loading ? '…' : (count ?? '—')}
                    </Badge>
                ) : (
                    <span
                        className="text-muted-foreground text-xs"
                        title={getErrorMessage(error)}
                    >
                        could not count
                    </span>
                )}
                {onShow === undefined ? null : (
                    <Button size="sm" variant="outline" onClick={onShow}>
                        {showLabel ?? 'Show'}
                    </Button>
                )}
            </div>
        </div>
    )
}

export function AccessReview({
    enabled,
    onShow,
}: {
    /** `user:list` — the capability every count here needs. */
    enabled: boolean
    onShow: (patch: { role?: string; status?: 'active' | 'banned' }) => void
}) {
    const superAdmins = useUserCount({ role: 'superAdmin' }, { enabled })
    const admins = useUserCount({ role: 'admin' }, { enabled })
    const suspended = useUserCount({ banned: true }, { enabled })
    const onlyOne =
        superAdmins.data !== undefined && superAdmins.data.count <= 1

    return (
        <Card>
            <CardHeader>
                <CardTitle>Access review</CardTitle>
                <CardDescription>
                    What is worth a second look, counted across the whole
                    directory. Pending invitations are listed in the card above;
                    this view does not repeat a number it does not read.
                </CardDescription>
            </CardHeader>
            <CardContent>
                {enabled ? null : (
                    <p className="text-muted-foreground mb-2 text-sm">
                        Counting accounts needs the user:list capability. The
                        review is read-only and shows no numbers without it.
                    </p>
                )}
                <ReviewCount
                    label="Super admins"
                    description="Full platform access, including system configuration."
                    count={superAdmins.data?.count}
                    loading={superAdmins.isLoading}
                    error={superAdmins.error}
                    onShow={
                        enabled
                            ? () => {
                                  onShow({ role: 'superAdmin', status: undefined })
                              }
                            : undefined
                    }
                    tone={onlyOne ? 'warning' : undefined}
                />
                {onlyOne ? (
                    <p className="text-destructive py-2 text-sm">
                        Only one super admin. Demoting, suspending or removing
                        this account would leave nobody able to restore platform
                        access.
                    </p>
                ) : null}
                <ReviewCount
                    label="Admins"
                    description="Platform administration without system access."
                    count={admins.data?.count}
                    loading={admins.isLoading}
                    error={admins.error}
                    onShow={
                        enabled
                            ? () => {
                                  onShow({ role: 'admin', status: undefined })
                              }
                            : undefined
                    }
                />
                <ReviewCount
                    label="Suspended accounts"
                    description="Signed out and unable to sign in until the ban is lifted."
                    count={suspended.data?.count}
                    loading={suspended.isLoading}
                    error={suspended.error}
                    onShow={
                        enabled
                            ? () => {
                                  onShow({ status: 'banned' })
                              }
                            : undefined
                    }
                    showLabel="Show suspended"
                />
                <div className="flex flex-wrap items-start justify-between gap-3 py-3">
                    <div className="min-w-0 space-y-0.5">
                        <p className="font-medium">
                            Super admins without 2FA
                        </p>
                        <p className="text-muted-foreground text-sm">
                            Not counted: the user list exposes no per-account
                            second-factor state. Shown as unavailable rather than
                            as zero, which would read as &quot;none&quot;.
                        </p>
                    </div>
                    <Badge variant="outline">Not available</Badge>
                </div>
            </CardContent>
        </Card>
    )
}
