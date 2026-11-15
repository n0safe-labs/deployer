'use client'

import { ShieldX } from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { AuthDashboard } from '@/routes'

/**
 * NoAccess — the one surface for a resource the viewer may not see.
 *
 * Deliberately identical for FORBIDDEN and NOT_FOUND: any extra detail would
 * tell a non-member whether a project or service exists.
 */
export function NoAccess() {
    return (
        <div
            role="alert"
            className="flex min-h-[60vh] flex-col items-center justify-center px-6 py-16"
        >
            <div className="max-w-md space-y-5 text-center">
                <div className="flex justify-center">
                    <div className="bg-muted flex size-14 items-center justify-center rounded-full">
                        <ShieldX
                            className="text-muted-foreground size-7"
                            aria-hidden
                        />
                    </div>
                </div>
                <div className="space-y-1.5">
                    <h1 className="text-lg font-semibold tracking-tight">
                        You don&apos;t have access
                    </h1>
                    <p className="text-muted-foreground text-sm">
                        Ask an owner.
                    </p>
                </div>
                <Button asChild variant="outline" size="sm">
                    <AuthDashboard.Link>Back to dashboard</AuthDashboard.Link>
                </Button>
            </div>
        </div>
    )
}
