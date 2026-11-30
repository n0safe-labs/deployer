'use client'

import { useMemo } from 'react'

import { PreviewBadge } from '@/mocks/preview-note'

import { buildPipeline, type StageState } from '../model'

import { Duration, Panel, StatusMark, type Tone } from '@deployer/ui/dashboard'

import type { ReleaseDetail } from '@deployer/bff-contracts'

const STATE: Record<StageState, { tone: Tone; word: string; rule: string }> = {
    done: { tone: 'live', word: 'Done', rule: 'border-live' },
    running: { tone: 'motion', word: 'Running', rule: 'border-motion' },
    failed: { tone: 'fault', word: 'Failed', rule: 'border-fault' },
    cancelled: { tone: 'idle', word: 'Cancelled', rule: 'border-border' },
    waiting: { tone: 'idle', word: 'Waiting', rule: 'border-border' },
}

/**
 * The seven stages of a release, left to right (top to bottom on a phone). The current stage is
 * in motion, a failed one in fault. Queue time, deploy time and the build total are the runtime's;
 * how the build splits into cloning, building and pushing, and the health check time, are sample.
 */
export function PipelinePanel({ release }: { release: ReleaseDetail }) {
    const stages = useMemo(() => buildPipeline(release), [release])
    const current = stages.find((stage) => stage.state === 'running' || stage.state === 'failed')
    const summary = stages
        .map((stage) => `${stage.label} ${STATE[stage.state].word.toLowerCase()}`)
        .join(', ')

    return (
        <Panel
            title="Pipeline"
            meta={<PreviewBadge />}
            description="The runtime reports the build as one phase. Its split into cloning, building and pushing, and the health check time, are sample data."
            padded
        >
            <p className="sr-only">{summary}</p>
            <ol aria-label="Release stages" className="grid gap-3 lg:grid-cols-7 lg:gap-2">
                {stages.map((stage) => {
                    const look = STATE[stage.state]
                    return (
                        <li
                            key={stage.id}
                            aria-current={current?.id === stage.id ? 'step' : undefined}
                            className={`${look.rule} min-w-0 space-y-1 border-l-4 pl-3 lg:border-t-4 lg:border-l-0 lg:pt-2 lg:pl-0`}
                        >
                            <p className={stage.state === 'waiting' ? 'text-muted-foreground text-sm font-medium' : 'text-sm font-medium'}>
                                {stage.label}
                            </p>
                            <StatusMark tone={look.tone} word={look.word} />
                            <p className="text-muted-foreground text-xs">
                                {stage.durationMs === null ? (
                                    ' '
                                ) : (
                                    <>
                                        {stage.estimated ? 'about ' : ''}
                                        <Duration ms={stage.durationMs} />
                                    </>
                                )}
                            </p>
                        </li>
                    )
                })}
            </ol>
        </Panel>
    )
}
