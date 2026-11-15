'use client'

import { RotateCcw, Siren } from 'lucide-react'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { cn } from '@/lib/utils'

import {
    deploymentFailure,
    type FailureLogLine,
} from '../../../../../_utils/deployment-failure'

/**
 * Failure card for ONE deployment run: the stage a log line recorded, the
 * cause that was actually stored, the last lines of output, and a retry.
 *
 * When the row only has a bare `errorMessage`, the card says the stage was not
 * recorded rather than guessing one (`deployment-failure.ts`).
 */
export function DeploymentFailureCard({
    status,
    errorMessage,
    logs,
    logsHref,
    logsFailed,
    note,
    onRetry,
    retrying,
}: {
    status: string
    errorMessage: string | null
    /** Already-fetched lines; the card never triggers its own query. */
    logs: readonly FailureLogLine[] | null
    /** In-page anchor so "open logs" never points at another surface. */
    logsHref: string
    /** True when the logs query failed, so the card does not claim to be loading. */
    logsFailed?: boolean
    /** The WEB-112 "previous run stays live" sentence, when true. */
    note?: string | null
    onRetry: () => void
    retrying: boolean
}) {
    const failure = deploymentFailure({
        status,
        errorMessage,
        logs: logs ?? [],
    })
    if (!failure) return null

    return (
        <Alert variant="destructive">
            <Siren className="size-4" />
            <AlertTitle>Deployment failed</AlertTitle>
            <AlertDescription>
                <p>
                    {failure.stage
                        ? `Failed ${failure.stage}.`
                        : 'The run did not record which stage it reached.'}
                </p>
                <p className="mt-1 font-medium break-words">{failure.cause}</p>
                {note ? <p className="mt-1">{note}</p> : null}

                {logs === null ? (
                    <p className="mt-2">
                        {logsFailed
                            ? 'The output could not be loaded here.'
                            : 'The last lines of output are still loading.'}{' '}
                        <a
                            href={logsHref}
                            className="font-medium underline underline-offset-2"
                        >
                            Open the full output
                        </a>
                    </p>
                ) : failure.excerpt.length > 0 ? (
                    <div className="mt-2">
                        <p className="text-xs">
                            Last {failure.excerpt.length} line
                            {failure.excerpt.length === 1 ? '' : 's'} of output:
                        </p>
                        <pre
                            className={cn(
                                'mt-1 max-h-56 overflow-auto rounded-md border',
                                'border-destructive/30 bg-background/60 p-2',
                                'font-mono text-xs break-words whitespace-pre-wrap'
                            )}
                        >
                            {failure.excerpt.map((line, index) => (
                                <span
                                    key={`${String(index)}-${line.message}`}
                                    className={
                                        line.level === 'error'
                                            ? 'text-destructive'
                                            : undefined
                                    }
                                >
                                    [{line.level}] {line.message}
                                    {'\n'}
                                </span>
                            ))}
                        </pre>
                    </div>
                ) : (
                    <p className="mt-2">This run wrote no log lines.</p>
                )}

                {failure.retryable ? (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={onRetry}
                            disabled={retrying}
                        >
                            <RotateCcw className="size-3.5" />
                            {retrying ? 'Queueing…' : 'Retry this step'}
                        </Button>
                        <span className="text-xs">
                            Retry queues a new run from the same source; it does
                            not resume midway.
                        </span>
                    </div>
                ) : null}
            </AlertDescription>
        </Alert>
    )
}
