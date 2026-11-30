import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = {
    title: 'Offline — Deployer',
    robots: { index: false, follow: false },
}

/**
 * The service worker's navigation fallback (`apps/web/public/sw.js`).
 *
 * Only a lost connection reaches this page: it is static, needs no session and
 * offers the one useful act — retry. The console is not cached, so a stale page
 * can never claim to be live.
 */
export default function OfflinePage() {
    return (
        <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-4 p-6">
            <p className="text-muted-foreground font-mono text-xs tracking-wide uppercase">
                Not connected
            </p>
            <h1 className="text-xl font-medium">Deployer is offline</h1>
            <p className="text-muted-foreground text-sm">
                The console needs the network: deployment state and the
                operations queue are read live, never from a cache.
            </p>
            <div className="flex items-center gap-3 text-sm">
                <Link
                    href="/dashboard"
                    className="text-foreground underline underline-offset-4"
                >
                    Try again
                </Link>
            </div>
        </main>
    )
}
