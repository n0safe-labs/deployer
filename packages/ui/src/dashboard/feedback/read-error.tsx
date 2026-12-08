import { MonoId } from '../data/mono-id'
import { Button } from '../input/button'

/**
 * A failed read. It says what could not be read and that this is not the same as "nothing
 * there", and offers the retry in place. Use it instead of an empty state when the request
 * failed: a failed read is "not checked", never `0`.
 *
 * When the failure carries machine-readable facts, pass them: a quiet mono line names the status
 * and code, and the correlation id is copyable. `onCopyDiagnostics` adds the "Copy diagnostics"
 * action; without it the component renders exactly as it always did.
 */
export function ReadError({
    what,
    onRetry,
    status,
    code,
    correlationId,
    details,
    onCopyDiagnostics,
}: {
    /** The thing that could not be read, lowercase: "releases", "the fleet". */
    what: string
    onRetry?: () => void
    /** The HTTP status behind the failed read, when it is known. */
    status?: number
    /** The contract or transport code, when it is known. */
    code?: string
    /** The server's correlation id for this request, when it is known. */
    correlationId?: string
    /** A short sanitized reason. Never a response body or JSON. */
    details?: string
    /** When given, shows "Copy diagnostics"; the caller owns the text and the toast. */
    onCopyDiagnostics?: () => void
}) {
    const meta = [status === undefined ? undefined : String(status), code]
        .filter((part): part is string => part !== undefined && part !== '')
        .join(' · ')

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
                {meta === '' && correlationId === undefined ? null : (
                    <p className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs">
                        {meta === '' ? null : <span>{meta}</span>}
                        {correlationId === undefined ? null : (
                            <MonoId
                                value={correlationId}
                                label="correlation id"
                            />
                        )}
                    </p>
                )}
                {details === undefined ? null : (
                    <p className="text-muted-foreground mt-1 font-mono text-xs break-words">
                        {details}
                    </p>
                )}
            </div>
            {onCopyDiagnostics ? (
                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        variant="quiet"
                        size="sm"
                        onClick={onCopyDiagnostics}
                    >
                        Copy diagnostics
                    </Button>
                    {onRetry ? (
                        <Button size="sm" onClick={onRetry}>
                            Try again
                        </Button>
                    ) : null}
                </div>
            ) : onRetry ? (
                <Button size="sm" onClick={onRetry}>
                    Try again
                </Button>
            ) : null}
        </div>
    )
}
