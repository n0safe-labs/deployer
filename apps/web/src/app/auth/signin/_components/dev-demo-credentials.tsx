'use client'

/**
 * Seeded demo account. Rendered ONLY when `demoCredentialsEnabled()` is true,
 * i.e. when `NEXT_PUBLIC_SHOW_DEV_CREDENTIALS` is explicitly opted in — see
 * `../../_utils/dev-only.ts` (WEB-024).
 */
export function DevDemoCredentials() {
    return (
        <div className="bg-muted/50 rounded-lg border border-dashed p-4 text-sm">
            <p className="text-foreground mb-1 font-medium">
                Development only: seeded admin
            </p>
            <p className="text-muted-foreground">
                Email <code className="font-mono">admin@admin.com</code> ·
                password <code className="font-mono">adminadmin</code>
            </p>
        </div>
    )
}
