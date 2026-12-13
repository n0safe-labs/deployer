/**
 * What a tunnel detail view would show and the API does not provide yet. Said once, small and
 * muted, so nobody looks for it or mistakes a missing number for a zero. Nothing here is mocked.
 */
export function NotAvailableYet() {
    return (
        <section
            aria-labelledby="tunnel-gaps"
            className="border-border text-muted-foreground space-y-2 rounded-lg border border-dashed p-4 text-sm"
        >
            <h3 id="tunnel-gaps" className="text-foreground font-medium">
                Not available yet
            </h3>
            <p>
                The platform does not read these from the provider, so no tunnel
                can show them:
            </p>
            <ul className="list-disc space-y-1 pl-5">
                <li>
                    The connectors running each tunnel: their origin address,
                    data centre, version and uptime.
                </li>
                <li>
                    The public hostnames and services each tunnel routes to.
                </li>
                <li>The traffic each tunnel carries.</li>
            </ul>
        </section>
    )
}
