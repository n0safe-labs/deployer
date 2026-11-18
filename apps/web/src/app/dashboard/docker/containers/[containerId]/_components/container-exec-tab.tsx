'use client'

import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'

import type { DockerContainerInspectDetail } from '@deployer/contracts-entities'

import { useCan } from '@/lib/access/permissions'

import { useContainerTerminal } from '../../../_hooks/use-container-terminal'


/**
 * Command runner — the terminal contracts (open, input, stream, close) already
 * exist, so exec keeps a tab. There is no exec history contract: the panel says
 * so and shows only the live session's scrollback. A stopped container or a
 * caller without `container:exec` gets a sentence, not a disabled box.
 */
export function ContainerExecTab({
    id,
    isLive,
    inspectDetail,
}: {
    id: string
    isLive: boolean
    inspectDetail: DockerContainerInspectDetail | null
}) {
    const canExec = useCan('container:exec')
    const available = isLive && canExec
    const terminal = useContainerTerminal({
        id,
        active: available,
        inspectDetail,
        onRequestTerminalTab: () => undefined,
    })
    const [draft, setDraft] = useState('')

    const activeSession =
        terminal.sessions.find(
            (session) => session.sessionId === terminal.activeSessionId
        ) ?? null

    if (!isLive)
        return (
            <p className="text-muted-foreground max-w-prose text-sm">
                This container is not running. A command runner needs a live
                process; start the container from the list and this tab becomes
                available.
            </p>
        )

    if (!canExec)
        return (
            <p className="text-muted-foreground max-w-prose text-sm">
                Running commands needs the <code>container:exec</code>{' '}
                capability. Ask an owner of this node to grant it.
            </p>
        )

    if (terminal.openError)
        return (
            <div className="space-y-2 text-sm" role="alert">
                <p>The shell could not be opened.</p>
                <p className="text-muted-foreground">
                    {terminal.openError instanceof Error
                        ? terminal.openError.message
                        : 'The Docker engine rejected the session.'}
                </p>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                        terminal.createSession()
                    }}
                >
                    Try again
                </Button>
            </div>
        )

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">
                    {terminal.connectionState === 'opening'
                        ? 'Opening a shell…'
                        : terminal.connectionState === 'closed'
                          ? 'The shell is closed.'
                          : terminal.connectionState === 'connected'
                            ? 'Shell connected.'
                            : 'No shell yet.'}
                </span>
                {terminal.sessions.length > 1 ? (
                    <div className="flex flex-wrap items-center gap-1">
                        {terminal.sessions.map((session, index) => (
                            <Button
                                key={session.sessionId}
                                type="button"
                                size="sm"
                                variant={
                                    session.sessionId ===
                                    terminal.activeSessionId
                                        ? 'secondary'
                                        : 'ghost'
                                }
                                onClick={() => {
                                    terminal.activateSession(session.sessionId)
                                }}
                            >
                                Session {index + 1}
                            </Button>
                        ))}
                    </div>
                ) : null}
                <div className="ml-auto flex flex-wrap items-center gap-1.5">
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={terminal.isOpening}
                        onClick={() => {
                            terminal.createSession()
                        }}
                    >
                        New session
                    </Button>
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={!activeSession}
                        onClick={() => {
                            terminal.clearOutput()
                        }}
                    >
                        Clear
                    </Button>
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={!activeSession || activeSession.closed}
                        onClick={() => {
                            if (activeSession)
                                terminal.closeSession(activeSession.sessionId)
                        }}
                    >
                        Close session
                    </Button>
                </div>
            </div>

            <pre
                aria-label="Shell output"
                tabIndex={0}
                className="max-h-[420px] min-h-64 overflow-auto rounded-lg bg-[var(--console-bg)] p-3 font-mono text-xs whitespace-pre-wrap text-[var(--console-fg)]"
            >
                {activeSession && activeSession.output.length > 0
                    ? activeSession.output.join('')
                    : terminal.connectionState === 'opening'
                      ? 'Opening a shell…'
                      : 'No output yet.'}
            </pre>

            <form
                className="flex flex-wrap items-center gap-2"
                onSubmit={(event) => {
                    event.preventDefault()
                    if (draft.trim() === '') return
                    terminal.sendControlInput(`${draft}\n`)
                    setDraft('')
                }}
            >
                <Input
                    aria-label="Command"
                    value={draft}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Command, e.g. ls -la /app"
                    className="h-8 min-w-52 flex-1 font-mono"
                    disabled={!activeSession || activeSession.closed}
                    onChange={(event) => {
                        setDraft(event.target.value)
                    }}
                />
                <Button
                    type="submit"
                    size="sm"
                    disabled={
                        !activeSession ||
                        activeSession.closed ||
                        draft.trim() === ''
                    }
                >
                    Run
                </Button>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!activeSession || activeSession.closed}
                    onClick={() => {
                        terminal.sendControlInput('\u0003')
                    }}
                >
                    Ctrl+C
                </Button>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!activeSession || activeSession.closed}
                    onClick={() => {
                        terminal.sendControlInput('\u0004')
                    }}
                >
                    Ctrl+D
                </Button>
            </form>

            <p className="text-muted-foreground text-xs">
                Command history is not recorded on this engine. The console
                keeps only this session&apos;s scrollback.
            </p>
        </div>
    )
}
