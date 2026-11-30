import { Info, Lock } from 'lucide-react'

import type { Availability } from '../../schema/types'

/** The reason a setting cannot be changed here, as a quiet sentence with a glyph. */
export function Reason({ availability }: { availability: Availability }) {
    if (availability.state !== 'disabled') return null
    const Glyph = availability.because === 'enforced' ? Lock : Info
    return (
        <span className="text-muted-foreground flex items-start gap-1.5 text-xs">
            <Glyph aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span>{availability.reason}</span>
        </span>
    )
}
