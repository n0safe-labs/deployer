import { Plus, ShieldAlert, TerminalSquare, X } from 'lucide-react'

import type { DockerTerminalProfile } from '@deployer/contracts-entities'
import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { TerminalViewer } from '@/components/atomics/organisms/terminal'
import { useCan } from '@/lib/access/permissions'
import { usePlatformRoleValue } from '@/lib/access/platform-role'
import { getDomainErrorPayload } from '@/lib/orpc/typed-errors'

import type { TerminalConnectionState } from '../../../_utils/container-terminal'

interface DockerTerminalSessionViewModel {
    sessionId: string
    profiles: DockerTerminalProfile[]
    output: string[]
    input: string
    closed: boolean
}

const CONNECTION_LABEL: Record<
    TerminalConnectionState,
    {
        text: string
        variant: 'default' | 'secondary' | 'destructive' | 'outline'
    }
> = {
    none: { text: 'Not connected', variant: 'outline' },
    opening: { text: 'Connecting…', variant: 'secondary' },
    connected: { text: 'Connected', variant: 'default' },
    disconnected: { text: 'Disconnected', variant: 'destructive' },
    closed: { text: 'Session closed', variant: 'destructive' },
}

/** The API answers a refused exec with 403/FORBIDDEN — not a broken container. */
function isPermissionDenied(error: unknown): boolean {
    const payload = getDomainErrorPayload(error)
    if (payload) {
        return payload.statusCode === 403 || payload.code === 'FORBIDDEN'
    }
    return false
}

function execRequirement(platformRole: string | null): string {
    const base =
        'Opening a shell needs the maintainer project role (or a platform operator). Ask a project owner to grant it.'
    return platformRole
        ? `${base} Your platform role is "${platformRole}", which does not include container:exec.`
        : base
}

interface DockerContainerTerminalTabProps {
    containerName: string
    connectionState: TerminalConnectionState
    openError: unknown
    /** The output stream dropped while the session is still open on the server. */
    streamError: unknown
    onReconnectStream: () => void
    terminalSessions: DockerTerminalSessionViewModel[]
    activeTerminalSessionId: string | null
    isSending: boolean
    onCreateTerminalSession: () => void
    onActivateTerminalSession: (sessionId: string) => void
    onCloseTerminalSession: (sessionId: string) => void
    onTerminalInputChange: (value: string) => void
    onSend: () => void
    onClearOutput: () => void
    onSendControlInput: (value: string) => void
}

export function DockerContainerTerminalTab({
    containerName,
    connectionState,
    openError,
    streamError,
    onReconnectStream,
    terminalSessions,
    activeTerminalSessionId,
    isSending,
    onCreateTerminalSession,
    onActivateTerminalSession,
    onCloseTerminalSession,
    onTerminalInputChange,
    onSend,
    onClearOutput,
    onSendControlInput,
}: DockerContainerTerminalTabProps) {
    const canExec = useCan('container:exec')
    const platformRole = usePlatformRoleValue()
    const permissionDenied = isPermissionDenied(openError)

    if (!canExec) {
        return (
            <Alert role="alert" className="max-w-2xl">
                <ShieldAlert className="size-4" />
                <AlertTitle>Requires maintainer</AlertTitle>
                <AlertDescription>
                    {execRequirement(platformRole)}
                </AlertDescription>
            </Alert>
        )
    }

    const activeSession = activeTerminalSessionId
        ? (terminalSessions.find(
              (session) => session.sessionId === activeTerminalSessionId
          ) ?? null)
        : null

    const connection = CONNECTION_LABEL[connectionState]
    const openErrorMessage =
        openError instanceof Error
            ? openError.message
            : openError
              ? 'The engine rejected the request.'
              : null
    const streamErrorMessage =
        streamError instanceof Error
            ? streamError.message
            : streamError
              ? 'The terminal stream closed without a reason.'
              : null

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
            <Alert>
                <TerminalSquare className="size-4" />
                <AlertTitle className="flex flex-wrap items-center gap-2">
                    Shell inside{' '}
                    <span className="font-mono">{containerName}</span>
                    <Badge variant={connection.variant} role="status">
                        {connection.text}
                    </Badge>
                </AlertTitle>
                <AlertDescription>
                    Commands run inside the container with that container&apos;s
                    privileges and user, not on the host. Changes you make to
                    its filesystem are lost when the container is removed unless
                    they are in a volume.
                </AlertDescription>
            </Alert>

            {streamErrorMessage ? (
                <Alert variant="destructive" role="status">
                    <AlertTitle>Terminal stream disconnected</AlertTitle>
                    <AlertDescription className="space-y-2">
                        <p>
                            Output stopped arriving. The session may still be
                            open on the server; the transcript above is kept.
                            Reason:{' '}
                            <span className="font-mono text-xs">
                                {streamErrorMessage}
                            </span>
                        </p>
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={onReconnectStream}
                        >
                            Reconnect
                        </Button>
                    </AlertDescription>
                </Alert>
            ) : null}

            {openErrorMessage ? (
                <Alert variant="destructive">
                    <AlertTitle>
                        {permissionDenied
                            ? 'Requires maintainer'
                            : `Could not open a shell in ${containerName}`}
                    </AlertTitle>
                    <AlertDescription className="space-y-2">
                        <p>
                            {permissionDenied
                                ? execRequirement(platformRole)
                                : 'The container may be stopped or have no shell.'}{' '}
                            Reason:{' '}
                            <span className="font-mono text-xs">
                                {openErrorMessage}
                            </span>
                        </p>
                        {permissionDenied ? null : (
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={onCreateTerminalSession}
                            >
                                Retry
                            </Button>
                        )}
                    </AlertDescription>
                </Alert>
            ) : null}

            <div
                role="group"
                aria-label="Terminal sessions"
                className="bg-muted/20 flex flex-wrap items-center gap-2 rounded border p-2"
            >
                {terminalSessions.map((session, index) => {
                    const profile =
                        session.profiles.find(
                            (candidate) => candidate.recommended
                        ) ?? session.profiles[0]
                    const isActive =
                        session.sessionId === activeTerminalSessionId

                    return (
                        <div
                            key={session.sessionId}
                            className={`flex items-center gap-1 rounded border px-1 py-1 ${isActive ? 'border-primary/50 bg-primary/10' : 'border-border bg-background'}`}
                        >
                            <button
                                type="button"
                                aria-pressed={isActive}
                                aria-label={`Terminal ${String(index + 1)}${profile ? `, ${profile.shell} as ${profile.user}` : ''}${session.closed ? ', closed' : ''}`}
                                className="hover:bg-muted inline-flex items-center gap-1 rounded px-2 py-1 text-xs"
                                onClick={() => {
                                    onActivateTerminalSession(session.sessionId)
                                }}
                            >
                                <span className="font-mono">
                                    T{String(index + 1)}
                                </span>
                                {profile ? (
                                    <span className="text-muted-foreground">
                                        {profile.shell}@{profile.user}
                                    </span>
                                ) : null}
                                {session.closed ? (
                                    <Badge variant="outline">closed</Badge>
                                ) : null}
                            </button>

                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="text-muted-foreground hover:text-foreground h-7 w-7 p-0"
                                aria-label={`Close terminal ${String(index + 1)}`}
                                title={`Close terminal ${String(index + 1)}`}
                                onClick={() => {
                                    onCloseTerminalSession(session.sessionId)
                                }}
                            >
                                <X className="h-3.5 w-3.5" />
                            </Button>
                        </div>
                    )
                })}

                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8"
                    onClick={onCreateTerminalSession}
                >
                    <Plus className="mr-1 h-3.5 w-3.5" />
                    New terminal
                </Button>
            </div>

            {activeSession ? (
                <TerminalViewer
                    profiles={activeSession.profiles.map((profile) => ({
                        id: `${activeSession.sessionId}:${profile.shell}:${profile.user}:${profile.workingDir}`,
                        shell: profile.shell,
                        user: profile.user,
                        workingDir: profile.workingDir,
                        recommended: profile.recommended,
                    }))}
                    outputChunks={activeSession.output}
                    inputValue={activeSession.input}
                    sessionId={
                        activeSession.closed ? null : activeSession.sessionId
                    }
                    isSending={isSending || activeSession.closed}
                    onInputChange={onTerminalInputChange}
                    onSend={onSend}
                    onClearOutput={onClearOutput}
                    onSendControlInput={onSendControlInput}
                    description={
                        activeSession.closed
                            ? 'This terminal session is closed. Start a new one to continue.'
                            : `Interactive shell in ${containerName} (persistent stdin/stdout stream).`
                    }
                    openingMessage={
                        activeSession.closed
                            ? 'Session closed.'
                            : 'Opening terminal session...'
                    }
                />
            ) : (
                <div className="text-muted-foreground rounded border border-dashed p-4 text-sm">
                    {connectionState === 'opening'
                        ? 'Opening a shell in the container…'
                        : 'No active terminal session. Use New terminal to open a shell in this container.'}
                </div>
            )}
        </div>
    )
}
