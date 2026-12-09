/**
 * The 404 for an unknown or unpublished status page.
 *
 * It deliberately says the same thing for both: a visitor must not be able to tell a
 * retired page from an address that never existed.
 */
export default function StatusPageNotFound() {
    return (
        <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-10 sm:py-14">
            <div className="space-y-3">
                <p className="text-muted-foreground text-sm font-medium tracking-wide uppercase">
                    Service status
                </p>
                <h1 className="font-display text-3xl font-bold">
                    Status page not found
                </h1>
                <p className="text-muted-foreground max-w-prose">
                    This address is not published. Check the link you were
                    given, or ask the operator for the current one.
                </p>
            </div>
        </main>
    )
}
