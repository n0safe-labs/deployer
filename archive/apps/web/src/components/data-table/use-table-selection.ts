'use client'

import { useCallback, useEffect, useMemo } from 'react'

/**
 * Selection for a list that acts in bulk (`wave-3/17`, `wave-4/21 §3`).
 *
 * `?sel=` is the store: the selection survives reload and Back, and a link
 * carries it. Two rules come from the table contract:
 *
 * - **≤ `MAX_SELECTION` ids.** A bulk action over more rows than that needs a
 *   mutation that takes a predicate, not a longer id list.
 * - **Pruned against the read.** An id the current read does not contain is
 *   dropped, so a departed row cannot be acted on after a reload.
 *
 * `selectAllMatching` is the "select all N matching" affordance: it takes the
 * caller's matching ids, keeps what the actor may act on, and stops at the cap.
 */

/** `?sel=` never carries more ids than this. */
export const MAX_SELECTION = 50

export interface TableSelectionOptions {
    /** Ids in `?sel=`, in URL order. */
    ids: readonly string[]
    /** Writes the whole selection back (`?sel=`); an empty array clears it. */
    onChange: (ids: string[]) => void
    /** Ids present in the read and actionable by the actor. */
    available: ReadonlySet<string>
}

export interface TableSelection {
    /** The URL selection, narrowed to ids the read still has. */
    selected: ReadonlySet<string>
    /** Writes a selection, dropping ids outside `available` and above the cap. */
    setSelected: (next: ReadonlySet<string>) => void
    /** Selects the matching ids up to the cap. Returns how many were kept. */
    selectAllMatching: (matching: readonly string[]) => number
    clear: () => void
    cap: number
}

export function useTableSelection({
    ids,
    onChange,
    available,
}: TableSelectionOptions): TableSelection {
    const selected = useMemo(
        () =>
            new Set(
                ids.filter((id) => available.has(id)).slice(0, MAX_SELECTION)
            ),
        [available, ids]
    )

    // A row that left the read leaves the URL too. Guarded on the count so the
    // write cannot loop: the pruned set is always a subset of `ids`.
    useEffect(() => {
        if (selected.size === ids.length) return
        onChange([...selected])
    }, [ids.length, onChange, selected])

    const setSelected = useCallback(
        (next: ReadonlySet<string>) => {
            onChange(
                [...next]
                    .filter((id) => available.has(id))
                    .slice(0, MAX_SELECTION)
            )
        },
        [available, onChange]
    )

    const selectAllMatching = useCallback(
        (matching: readonly string[]) => {
            const kept = [...new Set(matching)]
                .filter((id) => available.has(id))
                .slice(0, MAX_SELECTION)
            onChange(kept)
            return kept.length
        },
        [available, onChange]
    )

    const clear = useCallback(() => {
        onChange([])
    }, [onChange])

    return {
        selected,
        setSelected,
        selectAllMatching,
        clear,
        cap: MAX_SELECTION,
    }
}
