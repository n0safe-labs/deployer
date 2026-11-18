'use client'

import { ShieldAlert } from 'lucide-react'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { AuthDashboardSettingsApprovals } from '@/routes'

/**
 * The awaiting-approval banner (WEB-045).
 *
 * Mounted at the top of the approvals page and exported for the service header:
 * the projects owner can render it on a service whose project requires approval
 * for production. It deliberately carries no approve button — deciding needs the
 * full card (digest, reason, expiry) on the inbox page.
 */
export function AwaitingApprovalBanner({
    count,
    canApprove,
}: {
    count: number
    canApprove: boolean
}) {
    if (count === 0) return null
    return (
        <Alert>
            <ShieldAlert className="size-4" />
            <AlertTitle>
                {count} action{count === 1 ? '' : 's'} waiting for a second
                person
            </AlertTitle>
            <AlertDescription className="space-y-2">
                <p>
                    {canApprove
                        ? 'Approving binds you to the exact action shown: it is single-use and cannot be replayed for another resource.'
                        : 'You can see the queue, but deciding needs approval:approve.'}
                </p>
                <Button asChild size="sm" variant="outline">
                    <AuthDashboardSettingsApprovals.Link>
                        Review requests
                    </AuthDashboardSettingsApprovals.Link>
                </Button>
            </AlertDescription>
        </Alert>
    )
}
