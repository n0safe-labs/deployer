import { Info, OctagonX, TriangleAlert, type LucideIcon } from 'lucide-react'

import type { AlertTone } from '../lib/types'

/** Shared by `InlineAlert` and `Banner`: one word, one icon and one tint per tone. */
export const ALERT: Record<
    AlertTone,
    { word: string; icon: LucideIcon; box: string; iconClass: string }
> = {
    info: {
        word: 'Note',
        icon: Info,
        box: 'bg-muted border-border',
        iconClass: 'text-muted-foreground',
    },
    warn: {
        word: 'Warning',
        icon: TriangleAlert,
        box: 'bg-muted border-input',
        iconClass: 'text-foreground',
    },
    danger: {
        word: 'Problem',
        icon: OctagonX,
        box: 'bg-fault-soft border-fault/40',
        iconClass: 'text-fault',
    },
}
