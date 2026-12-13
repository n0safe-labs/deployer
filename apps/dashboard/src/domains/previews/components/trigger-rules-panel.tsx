'use client'

import { useState } from 'react'

import { Badge, Button, InlineAlert } from '@deployer/ui/dashboard'

import { resolveSetting } from '../../tree/settings-previews/settings'
import { defaultTriggers } from '../core/defaults'
import { parseTriggerRules, serializeTriggerRules } from '../core/settings'

import { SourceLine } from './source-line'
import { TriggerEditor, triggerRuleProblems } from './trigger-editor'

import type { TreeState } from '../../tree/core/types'
import type { TriggerRule } from '../core/types'
import type { PreviewWriter } from '../hooks/use-preview-writer'

function ruleKey(rules: readonly TriggerRule[]): string {
    return JSON.stringify(rules)
}

/**
 * The trigger-rule document (`previews.triggers`).
 *
 * The editor works on a local draft so typing a condition does not write a settings row on every
 * keystroke; Save serialises the list and writes it through `setSetting`. The effective document
 * is read with `resolveSetting`, so a group above shows here as inherited and this group may
 * replace it for every service below.
 */
export function TriggerRulesPanel({
    state,
    nodeId,
    writer,
}: {
    state: TreeState
    nodeId: string
    writer: PreviewWriter
}) {
    const stored = resolveSetting(state, nodeId, 'previews.triggers')
    const parsed = parseTriggerRules(stored?.value)
    const effective = parsed.rules ?? defaultTriggers()
    const key = ruleKey(effective)
    const [draft, setDraft] = useState<TriggerRule[]>(() => effective)
    const [seen, setSeen] = useState(key)
    const [localError, setLocalError] = useState<string | null>(null)
    if (key !== seen) {
        setSeen(key)
        setDraft(effective)
    }

    const disabled = stored?.locked === true
    const problems = draft.flatMap((rule) => triggerRuleProblems(rule))
    const dirty = parsed.rules === null || JSON.stringify(draft) !== key
    const error =
        localError ??
        (writer.error?.key === 'previews.triggers'
            ? writer.error.message
            : null)

    const save = () => {
        if (problems.length > 0) {
            setLocalError(problems[0] ?? 'Finish the trigger rules first.')
            return
        }
        setLocalError(null)
        void writer.write(
            'previews.triggers',
            serializeTriggerRules(draft),
            'Save the trigger rules'
        )
    }

    return (
        <div className="space-y-4">
            {parsed.error !== null ? (
                <InlineAlert
                    tone="warn"
                    title="The saved trigger rules cannot be read"
                >
                    {`${parsed.error} The safe default is shown below. Saving replaces the unreadable document.`}
                </InlineAlert>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
                <Badge>
                    {parsed.rules === null
                        ? 'Platform default'
                        : 'Stored trigger rules'}
                </Badge>
                <span className="text-muted-foreground text-sm">
                    {parsed.rules === null
                        ? 'Nothing is stored here yet; this is the safe default. Save it to make it this group’s policy.'
                        : 'The first matching rule decides what happens.'}
                </span>
            </div>
            <TriggerEditor
                rules={draft}
                onChange={setDraft}
                disabled={disabled}
            />
            <SourceLine
                state={state}
                nodeId={nodeId}
                key="previews.triggers"
                fallback="Platform default: a pull request opens or ends a preview"
                writer={writer}
                label="trigger rules"
            />
            {error !== null ? (
                <InlineAlert
                    tone="warn"
                    title="The trigger rules were not saved"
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
                    Save trigger rules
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
