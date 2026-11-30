import { Button } from '../input/button'

/**
 * A failed read. It says what could not be read and that this is not the same as "nothing
 * there", and offers the retry in place. Use it instead of an empty state when the request
 * failed: a failed read is "not checked", never `0`.
 */
export function ReadError({
    what,
    onRetry,
}: {
    /** The thing that could not be read, lowercase: "releases", "the fleet". */
    what: string
    onRetry?: () => void
}) {
    return (
        <div
            role="status"
            className="bg-fault-soft flex flex-wrap items-center justify-between gap-3 px-4 py-4"
        >
            <div>
                <p className="text-fault font-medium">Couldn’t read {what}</p>
                <p className="text-muted-foreground">
                    This isn’t the same as nothing being there. Try again, and
                    check that the API is reachable if it keeps failing.
                </p>
            </div>
            {onRetry ? (
                <Button size="sm" onClick={onRetry}>
                    Try again
                </Button>
            ) : null}
        </div>
    )
}
