'use client'

import { ClipboardPaste, KeyRound } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Textarea } from '@n0safe-labs/ui/components/shadcn/textarea'

import { Field, fieldIds, Heading } from '../ui'
import { tokenProblem } from '../validation'

import type { Draft } from '../machine'

interface Props {
    draft: Draft
    patch: (patch: Partial<Draft>) => void
    attempted: boolean
}

export function TokenStep({ draft, patch, attempted }: Props) {
    const [touched, setTouched] = useState(false)
    const [pasteBlocked, setPasteBlocked] = useState(false)
    const problem = tokenProblem(draft.token)
    const error = touched || attempted ? problem : undefined

    const paste = async () => {
        setPasteBlocked(false)
        try {
            patch({ token: (await navigator.clipboard.readText()).trim() })
            setTouched(true)
        } catch {
            // Clipboard reads need permission and a secure context; say so
            // instead of failing silently.
            setPasteBlocked(true)
        }
    }

    const ids = fieldIds('join-token')
    return (
        <div className="flex flex-col gap-6">
            <Heading
                eyebrow="Join token"
                title="Join an existing cluster"
                description="Paste the join token issued on a node that is already in the cluster. It is valid for one hour."
            />
            <Field
                id="join-token"
                label="Join token"
                info="On a node of the cluster, open Nodes → Diagnostics → Add a node and issue a join token. It is shown once. The token stays in this window and is sent only to your cluster."
                hint={
                    pasteBlocked
                        ? 'Your browser blocked clipboard access. Paste with Ctrl+V or Cmd+V instead.'
                        : undefined
                }
                error={error}
                action={
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1.5 px-2 text-xs"
                        onClick={() => {
                            void paste()
                        }}
                    >
                        <ClipboardPaste className="size-3.5" aria-hidden="true" />
                        Paste
                    </Button>
                }
            >
                <div className="relative">
                    <KeyRound
                        aria-hidden="true"
                        className="text-muted-foreground pointer-events-none absolute top-3 left-3 size-4"
                    />
                    <Textarea
                        id="join-token"
                        value={draft.token}
                        onChange={(event) => {
                            patch({ token: event.target.value })
                        }}
                        onBlur={() => {
                            setTouched(true)
                        }}
                        aria-invalid={error ? true : undefined}
                        aria-describedby={
                            error ? ids.error : pasteBlocked ? ids.hint : undefined
                        }
                        placeholder="Paste the join token"
                        className="min-h-32 pl-9 font-mono text-xs break-all"
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                    />
                </div>
            </Field>
        </div>
    )
}
