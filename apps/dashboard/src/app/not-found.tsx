import { Button } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { App, Groups } from '@/routes'

import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Page not found' }

/**
 * No route matches. Says what was not found and where to go from here. Rendered inside the root
 * layout (so theme and fonts apply) but outside the shell: it works signed out too.
 */
export default function NotFound() {
    return (
        <main className="grid min-h-dvh place-items-center p-4">
            <div className="border-border bg-card max-w-xl space-y-4 rounded-lg border p-6">
                <div className="space-y-1">
                    <h1 className="font-display text-xl leading-[26px] font-semibold">
                        This page does not exist
                    </h1>
                    <p className="text-muted-foreground">
                        The address may be mistyped, or the thing it named was
                        deleted. Go back to the Board, or press ⌘K (Ctrl K)
                        there to search for it.
                    </p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button asChild variant="primary">
                        <AppLink href={App()}>Go to the Board</AppLink>
                    </Button>
                    <Button asChild variant="secondary">
                        <AppLink href={Groups()}>Browse groups</AppLink>
                    </Button>
                </div>
            </div>
        </main>
    )
}
