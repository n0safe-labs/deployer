import { cn } from '@/lib/utils'

/**
 * A DNS record's state. The lane contract reports `synced | manual | error`;
 * `unchecked` is the honest value for a record nothing has verified yet (the
 * zone table's records, until their Check runs) and for the contract once it
 * grows the value (`wave-4/05` D-12).
 *
 * `STATUS_VOCABULARY` has no `dnsRecord` model yet, so this route owns the one
 * mapping for both tables instead of two local dialects. Report it as a wave-1
 * gap: add `dnsRecord` to `components/dashboard/status/vocabulary.ts` and delete
 * this file.
 */
export type RecordState = 'synced' | 'manual' | 'failed' | 'unchecked'

const WORD: Record<RecordState, string> = {
    synced: 'synced',
    manual: 'manual',
    failed: 'failed',
    unchecked: 'unchecked',
}

const DOT: Record<RecordState, string> = {
    synced: 'bg-status-live',
    manual: 'bg-status-pending',
    failed: 'bg-status-danger',
    unchecked: 'bg-status-idle',
}

export function RecordStateWord({
    state,
    detail,
}: {
    state: RecordState
    detail?: string | null
}) {
    return (
        <span className="flex flex-col gap-0.5" data-record-state={state}>
            <span className="inline-flex items-center gap-1.5 text-sm">
                <span
                    aria-hidden="true"
                    className={cn('size-2 rounded-full', DOT[state])}
                />
                {WORD[state]}
            </span>
            {detail ? (
                <span className="text-muted-foreground text-xs">{detail}</span>
            ) : null}
        </span>
    )
}
