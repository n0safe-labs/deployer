import { Button } from '../input/button'

/**
 * "There is no such thing" — the answer to a dead link.
 *
 * Distinct from `ReadError` on purpose: retrying a 404 can never succeed, and the old
 * "couldn't read this project … check the API is reachable" wording sent operators to the
 * wrong problem. Says what is missing and offers the way back instead of a retry.
 */
export function Missing({
    what,
    hint,
    action,
}: {
    /** The thing that does not exist, lowercase: "this project", "that release". */
    what: string
    hint?: string
    action?: { label: string; href?: string; onClick?: () => void }
}) {
    return (
        <div
            role="status"
            className="border-border bg-card rounded-lg border px-4 py-6"
        >
            <p className="text-foreground font-medium">There is no {what}</p>
            <p className="text-muted-foreground mt-1">
                {hint ??
                    'It may have been deleted, or the link may be from before it existed.'}
            </p>
            {action ? (
                <div className="mt-4">
                    {action.href === undefined ? (
                        <Button size="sm" onClick={action.onClick}>
                            {action.label}
                        </Button>
                    ) : (
                        <Button size="sm" asChild>
                            <a href={action.href}>{action.label}</a>
                        </Button>
                    )}
                </div>
            ) : null}
        </div>
    )
}
