'use client'

import { CodeBlock, StatusMark } from '@deployer/ui/dashboard'

import type { EvidenceView } from '@/domains/builds/model'

/**
 * A status word plus the server's own reason, with the word carrying the tone.
 *
 * `showCommand` renders the manual command beside the word: an unavailable SBOM
 * or a missing provenance statement is only useful when the operator can see the
 * exact command that produces it. The artifact sheet renders its command in a
 * labelled block of its own, so it leaves this off.
 */
export function EvidenceStatus({
    view,
    showCommand = false,
}: {
    view: EvidenceView
    showCommand?: boolean
}) {
    return (
        <span className="flex min-w-0 flex-col gap-1">
            <StatusMark tone={view.tone} word={view.word} />
            {view.note === null ? null : (
                <span className="text-muted-foreground text-xs break-words">
                    {view.note}
                </span>
            )}
            {showCommand && view.command !== null ? (
                <CodeBlock
                    label="Manual command"
                    code={view.command}
                    lang="shell"
                    maxHeight="8rem"
                />
            ) : null}
        </span>
    )
}
