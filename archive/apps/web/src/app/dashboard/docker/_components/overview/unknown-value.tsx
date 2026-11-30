/**
 * `—` as a value, with the reason it is unknown.
 *
 * The review rule: an unread fact is never `0`, `0 %` or a date. The visible
 * glyph is an em dash; the reason rides in the tooltip and in the accessible
 * text, so a screenshot and a screen reader both say why.
 */
export function UnknownValue({
    field,
    reason,
}: {
    /** What the fact would be, e.g. "Daemon version". */
    field: string
    /** Which collector or contract has not landed. */
    reason: string
}) {
    return (
        <span
            className="text-muted-foreground tabular-nums"
            title={`${field}: ${reason}`}
        >
            —<span className="sr-only"> {reason}</span>
        </span>
    )
}
