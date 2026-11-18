'use client'

import { Time } from '@/components/dashboard/relative-time'
import { useAuditEvents } from '@/domains/audit/hooks'
import { useCan } from '@/lib/access/permissions'
import { AuthDashboardOperationsAudit } from '@/routes'

/**
 * The person's audit trail, from the same read the audit page mounts. It is a
 * section, not a dialog: "what changed about this account" belongs on the
 * account.
 */
export function HistorySection({ userId }: { userId: string }) {
    const canRead = useCan('audit:read')
    const query = useAuditEvents(
        { targetId: userId, limit: 10 },
        { enabled: canRead }
    )
    const rows = query.data?.pages.flatMap((page) => page.data) ?? []

    return (
        <section aria-labelledby="person-history" className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                    <h2 id="person-history" className="text-lg font-semibold">
                        History
                    </h2>
                    <p className="text-muted-foreground max-w-prose text-sm">
                        Recorded changes whose target is this account, newest
                        first.
                    </p>
                </div>
                {canRead ? (
                    <AuthDashboardOperationsAudit.Link
                        search={{ targetId: userId }}
                        className="text-muted-foreground hover:text-foreground text-sm underline underline-offset-4"
                    >
                        Open in the audit log
                    </AuthDashboardOperationsAudit.Link>
                ) : null}
            </div>

            {!canRead ? (
                <p className="text-muted-foreground max-w-prose text-sm">
                    Reading this history needs the <code>audit:read</code>{' '}
                    capability.
                </p>
            ) : query.isPending ? (
                <p className="text-muted-foreground text-sm">
                    Loading history…
                </p>
            ) : query.isError ? (
                <p className="text-muted-foreground text-sm">
                    The audit log could not be read.{' '}
                    <button
                        type="button"
                        className="underline underline-offset-4"
                        onClick={() => {
                            void query.refetch()
                        }}
                    >
                        Try again
                    </button>
                </p>
            ) : rows.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    No recorded change names this account.
                </p>
            ) : (
                <ul className="border-border/60 divide-border/60 divide-y border-t">
                    {rows.map((row) => (
                        <li
                            key={row.id}
                            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2"
                        >
                            <code className="font-mono text-xs">
                                {row.action}
                            </code>
                            <Time
                                iso={row.createdAt}
                                className="text-muted-foreground text-xs"
                            />
                        </li>
                    ))}
                </ul>
            )}
        </section>
    )
}
