'use client'

import { StatusMark, Duration, cn } from '@deployer/ui/dashboard'

import type { ProgressTask, TaskStatus } from '@/lib/setup/tasks/tasks'

const STATUS: Record<
    TaskStatus,
    { tone: 'idle' | 'motion' | 'live' | 'fault'; word: string }
> = {
    pending: { tone: 'idle', word: 'Waiting' },
    running: { tone: 'motion', word: 'Running' },
    done: { tone: 'live', word: 'Done' },
    error: { tone: 'fault', word: 'Failed' },
}

/**
 * The install steps, exactly as the stream reported them.
 *
 * Each row says its state in a word and a shape (orange, the half disc, only for a step that is
 * running right now). A running or failed step shows the last line it logged, so you see what it is
 * doing without opening the log. Nothing here is estimated: no percentage, no time remaining.
 */
export function TaskList({
    tasks,
    className,
}: {
    tasks: readonly ProgressTask[]
    className?: string
}) {
    return (
        <ol className={cn('divide-border divide-y', className)}>
            {tasks.map((task) => {
                const status = STATUS[task.status]
                const last = task.logs.at(-1)
                return (
                    <li
                        key={task.id}
                        className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:gap-4"
                    >
                        <div className="sm:w-28 sm:shrink-0">
                            <StatusMark tone={status.tone} word={status.word} />
                        </div>
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="font-medium">
                                {task.label}
                                {task.status === 'done' &&
                                task.durationMs !== undefined ? (
                                    <span className="text-muted-foreground font-normal">
                                        {' '}
                                        · <Duration ms={task.durationMs} />
                                    </span>
                                ) : null}
                            </p>
                            {task.status === 'pending' ||
                            task.status === 'done' ? (
                                <p className="text-muted-foreground">
                                    {task.description}
                                </p>
                            ) : null}
                            {task.status === 'running' && last !== undefined ? (
                                <p className="text-muted-foreground font-mono text-xs break-words">
                                    {last}
                                </p>
                            ) : null}
                            {task.status === 'error' ? (
                                <p className="text-fault break-words">
                                    {task.error ?? last ?? 'This step failed.'}
                                </p>
                            ) : null}
                        </div>
                    </li>
                )
            })}
        </ol>
    )
}
