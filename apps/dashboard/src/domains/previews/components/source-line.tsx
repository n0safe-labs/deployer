'use client'

import { Button, StatusMark } from '@deployer/ui/dashboard'

import { nameOfNode } from '../../tree/routing-policy/policy'
import {
    hasValue,
    resolveSetting,
    type Resolved,
} from '../../tree/settings-previews/settings'

import type { TreeState } from '../../tree/core/types'
import type { PreviewWriter } from '../hooks/use-preview-writer'

/** The row this level wrote for a key, if it wrote one (an allow-only row does not count). */
export function ownPreviewEntry(state: TreeState, nodeId: string, key: string) {
    return state.settings.find(
        (entry) =>
            entry.nodeId === nodeId &&
            entry.key === key &&
            entry.envKind === null &&
            hasValue(entry)
    )
}

/**
 * Where a preview setting comes from, whether it was just saved, and the way back to the
 * inherited value. Every preview control has one, because a policy is inherited down the tree.
 */
export function SourceLine({
    state,
    nodeId,
    key,
    fallback,
    writer,
    label,
}: {
    state: TreeState
    nodeId: string
    key: string
    fallback: string
    writer: PreviewWriter
    label: string
}) {
    const resolved: Resolved | null = resolveSetting(state, nodeId, key)
    const own = ownPreviewEntry(state, nodeId, key)
    const source =
        own !== undefined
            ? 'Set here'
            : resolved !== null
              ? `Inherited from ${nameOfNode(state, resolved.fromNodeId)}${resolved.locked ? ' · locked above' : ''}`
              : fallback
    return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-muted-foreground text-xs">{source}</span>
            {writer.savedKey === key ? (
                <StatusMark tone="live" word="Saved" />
            ) : null}
            {own !== undefined ? (
                <Button
                    size="sm"
                    variant="quiet"
                    onClick={() =>
                        void writer.reset(key, `Use the inherited ${label}`)
                    }
                >
                    Use inherited
                </Button>
            ) : null}
        </div>
    )
}
