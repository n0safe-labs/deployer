'use client'

import { useState } from 'react'

import { Badge, Button, InlineAlert } from '@deployer/ui/dashboard'

import { resolveSetting } from '../../tree/settings-previews/settings'
import { previewProvidesFor } from '../core/from-tree'
import { parseProvides, serializeProvides } from '../core/settings'

import { ProvidesEditor } from './provides-editor'
import { SourceLine } from './source-line'

import type { TreeState } from '../../tree/core/types'
import type { PreviewProvides } from '../core/types'
import type { PreviewWriter } from '../hooks/use-preview-writer'

function documentKey(provides: PreviewProvides): string {
    return JSON.stringify(provides)
}

/**
 * What a group allows other previews to do (`previews.provides`).
 *
 * As with triggers, the editor keeps a draft and writes the serialised document on Save. An
 * absent document falls back to the safe default for the node (a database offers a namespaced
 * schema, an app offers a peer preview, production offers nothing). A group's document is the
 * default that services below inherit.
 */
export function ProvidesPanel({
    state,
    nodeId,
    writer,
}: {
    state: TreeState
    nodeId: string
    writer: PreviewWriter
}) {
    const stored = resolveSetting(state, nodeId, 'previews.provides')
    const parsed = parseProvides(stored?.value)
    const fallback = previewProvidesFor(state, nodeId)
    const effective = parsed.provides ?? fallback
    const key = effective === null ? '' : documentKey(effective)
    const [draft, setDraft] = useState<PreviewProvides | null>(() => effective)
    const [seen, setSeen] = useState(key)
    const [localError, setLocalError] = useState<string | null>(null)
    if (key !== seen) {
        setSeen(key)
        setDraft(effective)
    }

    if (draft === null) {
        return (
            <InlineAlert
                tone="warn"
                title="This group or service is not in the tree"
            >
                A provides document belongs to a group or a service. Open it
                after the tree has loaded.
            </InlineAlert>
        )
    }

    const disabled = stored?.locked === true
    const dirty = parsed.provides === null || documentKey(draft) !== key
    const error =
        localError ??
        (writer.error?.key === 'previews.provides'
            ? writer.error.message
            : null)

    const save = () => {
        setLocalError(null)
        void writer.write(
            'previews.provides',
            serializeProvides(draft),
            'Save what other previews may use'
        )
    }

    return (
        <div className="space-y-4">
            {parsed.error !== null ? (
                <InlineAlert
                    tone="warn"
                    title="The saved provides document cannot be read"
                >
                    {`${parsed.error} The safe default is shown below. Saving replaces the unreadable document.`}
                </InlineAlert>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
                <Badge>
                    {parsed.provides === null
                        ? 'Platform default'
                        : 'Stored provides document'}
                </Badge>
                <span className="text-muted-foreground text-sm">
                    {parsed.provides === null
                        ? 'Nothing is stored here yet; this is the safe starting document for the services below. Save it to make it this group’s answer.'
                        : 'Another preview may only use what this document allows.'}
                </span>
            </div>
            <ProvidesEditor
                provides={draft}
                onChange={setDraft}
                disabled={disabled}
                subject="group"
            />
            <SourceLine
                state={state}
                nodeId={nodeId}
                key="previews.provides"
                fallback="No group policy: each service uses its own default"
                writer={writer}
                label="provides document"
            />
            {error !== null ? (
                <InlineAlert
                    tone="warn"
                    title="The provides document was not saved"
                >
                    {error}
                </InlineAlert>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
                <Button
                    variant="primary"
                    size="sm"
                    disabled={disabled || !dirty}
                    onClick={save}
                >
                    Save what previews may use
                </Button>
                {dirty ? (
                    <span className="text-muted-foreground text-sm">
                        Unsaved changes
                    </span>
                ) : null}
            </div>
        </div>
    )
}
