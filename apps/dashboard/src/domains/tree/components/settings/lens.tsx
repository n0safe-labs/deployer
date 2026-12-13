'use client'

import {
    Code,
    FlaskConical,
    Rocket,
    Shapes,
    type LucideIcon,
} from 'lucide-react'

import { visibleEnvironments } from '../../environments/environments'
import { ENV_KINDS, type EnvKind, type TreeState } from '../../core/types'

/**
 * Names and glyphs for kinds of environment. The lens itself (the pill, `?env=`) lives in
 * `lens-model.ts` and `lens-pill.tsx`.
 */

export const KIND_LABEL: Record<EnvKind, string> = {
    production: 'Production',
    staging: 'Staging',
    development: 'Development',
    custom: 'Other',
}

export const KIND_ICON: Record<EnvKind, LucideIcon> = {
    production: Rocket,
    staging: FlaskConical,
    development: Code,
    custom: Shapes,
}

export function kindLabel(kind: EnvKind): string {
    return KIND_LABEL[kind]
}

/** The kinds of environment this node can see (declared on it or on a group above). */
export function lensKinds(state: TreeState, nodeId: string): EnvKind[] {
    const visible = visibleEnvironments(state, nodeId)
    return ENV_KINDS.filter((kind) =>
        visible.some((entry) => entry.kind === kind)
    )
}

/** A small icon for a kind, with its name for screen readers. */
export function KindGlyph({
    kind,
    className,
}: {
    kind: EnvKind
    className?: string
}) {
    const Icon = KIND_ICON[kind]
    return <Icon aria-hidden className={className ?? 'size-3.5 shrink-0'} />
}
