'use client'

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

import { useTerminal } from '@/domains/containers/hooks'
import type { ContainerSubject } from '@/domains/containers/mock-data'
import { PreviewNote } from '@/mocks/preview-note'

import { Button, copyText, EmptyState, notify, Panel } from '@deployer/ui/dashboard'

export function TerminalTab({
    subject,
    running,
}: {
    subject: ContainerSubject
    running: boolean
}) {
    const { session, run, clear } = useTerminal(subject)
    const [value, setValue] = useState('')
    // Position in the history while pressing up/down; null means "typing a new line".
    const [cursor, setCursor] = useState<number | null>(null)
    const [draft, setDraft] = useState('')
    const inputRef = useRef<HTMLInputElement>(null)
    const scrollRef = useRef<HTMLDivElement>(null)

    useEffect(() => {
        const node = scrollRef.current
        if (node) node.scrollTop = node.scrollHeight
    }, [session.lines])

    if (!running) {
        return (
            <div className="space-y-4">
                <PreviewNote what="The terminal" />
                <EmptyState
                    title="No shell while the container is stopped"
                    hint="Start the container to open a terminal in it."
                />
            </div>
        )
    }

    const promptFor = (cwd: string) => `root@${subject.name}:${cwd}#`

    function submit() {
        run(value)
        setValue('')
        setCursor(null)
        setDraft('')
    }

    function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
        const history = session.history
        if (event.key === 'ArrowUp') {
            event.preventDefault()
            if (history.length === 0) return
            const next = cursor === null ? history.length - 1 : Math.max(0, cursor - 1)
            if (cursor === null) setDraft(value)
            setCursor(next)
            setValue(history[next] ?? '')
        } else if (event.key === 'ArrowDown') {
            event.preventDefault()
            if (cursor === null) return
            if (cursor >= history.length - 1) {
                setCursor(null)
                setValue(draft)
            } else {
                setCursor(cursor + 1)
                setValue(history[cursor + 1] ?? '')
            }
        } else if (event.key === 'l' && event.ctrlKey) {
            event.preventDefault()
            clear()
        }
    }

    async function copyOutput() {
        const text = session.lines
            .map((line) => (line.kind === 'input' ? `${promptFor(line.cwd ?? '/')} ${line.text}` : line.text))
            .join('\n')
        const ok = await copyText(text)
        if (ok) notify.success('Terminal output copied')
        else notify.failure('Copy output', new Error('The browser blocked clipboard access. Select the text and copy it by hand.'))
    }

    return (
        <div className="space-y-4">
            <PreviewNote what="The shell and its output">
                <p className="mt-1">Commands run against a sample filesystem, the same one the Files tab shows.</p>
            </PreviewNote>
            <Panel
                title="Terminal"
                meta={subject.name}
                actions={
                    <div className="flex items-center gap-2">
                        <Button size="sm" variant="secondary" onClick={clear}>
                            Clear
                        </Button>
                        <Button
                            size="sm"
                            variant="secondary"
                            disabled={session.lines.length === 0}
                            onClick={() => void copyOutput()}
                        >
                            Copy output
                        </Button>
                    </div>
                }
            >
                <div
                    ref={scrollRef}
                    className="bg-muted/50 focus-within:outline-ring h-[28rem] overflow-auto p-4 font-mono text-sm leading-5 focus-within:outline-2 focus-within:-outline-offset-2"
                    onClick={() => {
                        // A click that selects text must not steal focus from the selection.
                        if (window.getSelection()?.toString() === '') inputRef.current?.focus()
                    }}
                >
                    <div role="log" aria-label={`Terminal output for ${subject.name}`} aria-live="polite">
                        {session.lines.map((line) =>
                            line.kind === 'input' ? (
                                <div key={line.id} className="break-all whitespace-pre-wrap">
                                    <span className="text-live">{promptFor(line.cwd ?? '/')}</span> {line.text}
                                </div>
                            ) : (
                                <pre key={line.id} className="font-mono break-all whitespace-pre-wrap">
                                    {line.text}
                                </pre>
                            )
                        )}
                    </div>
                    <form
                        className="flex items-baseline gap-2"
                        onSubmit={(event) => {
                            event.preventDefault()
                            submit()
                        }}
                    >
                        <span aria-hidden className="text-live shrink-0">
                            {promptFor(session.cwd)}
                        </span>
                        <input
                            ref={inputRef}
                            aria-label={`Shell command in ${session.cwd}`}
                            value={value}
                            onChange={(event) => {
                                setValue(event.target.value)
                                setCursor(null)
                            }}
                            onKeyDown={onKeyDown}
                            autoComplete="off"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            className="text-foreground min-w-0 flex-1 bg-transparent font-mono outline-none"
                        />
                    </form>
                </div>
                <p className="text-muted-foreground border-border border-t px-4 py-2 text-xs">
                    Up and down arrows walk through earlier commands. Ctrl+L clears the screen. Type help for the list of commands.
                </p>
            </Panel>
        </div>
    )
}
