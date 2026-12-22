'use client'

import { useState } from 'react'

import {
    Button,
    InlineAlert,
    PageFrame,
    PageHeader,
} from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'
import { copy } from '@/domains/dr/copy'
import {
    DRILL_STATUS_FILTERS,
    EXECUTION_MODE_FILTERS,
    EXECUTION_STATUS_FILTERS,
    type FailoverDrillStatusFilter,
    type FailoverModeFilter,
    type FailoverStatusFilter,
} from '@/domains/dr/models/screen-model'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'

import { DrillDetail } from './drill-detail'
import { DrillSheet } from './drill-sheet'
import { DrillsPanel } from './drills-panel'
import { ExecutionDetail } from './execution-detail'
import { ExecutionSheet } from './execution-sheet'
import { ExecutionsPanel } from './executions-panel'

const SCREEN = {
    execEnv: param.string(),
    execMode: param.oneOf(EXECUTION_MODE_FILTERS, 'all'),
    execStatus: param.oneOf(EXECUTION_STATUS_FILTERS, 'all'),
    drillEnv: param.string(),
    drillStatus: param.oneOf(DRILL_STATUS_FILTERS, 'all'),
    execution: param.string(),
    drill: param.string(),
}

export function DrScreen() {
    const { state, set } = useUrlState(SCREEN)
    const canOperate = useCan('cluster:operate')
    const [executionSheetOpen, setExecutionSheetOpen] = useState(false)
    const [drillSheetOpen, setDrillSheetOpen] = useState(false)

    const selectedExecutionId = state.execution === '' ? null : state.execution
    const selectedDrillId = state.drill === '' ? null : state.drill

    return (
        <PageFrame>
            <PageHeader
                title={copy.page.title}
                description={copy.page.description}
                actions={
                    canOperate ? (
                        <Button
                            variant="primary"
                            onClick={() => {
                                setExecutionSheetOpen(true)
                            }}
                        >
                            {copy.executions.createButton}
                        </Button>
                    ) : undefined
                }
            />

            {canOperate ? null : (
                <InlineAlert tone="info" title={copy.page.readOnlyTitle}>
                    {copy.page.readOnlyHint}
                </InlineAlert>
            )}

            <ExecutionsPanel
                environmentId={state.execEnv}
                mode={state.execMode}
                status={state.execStatus}
                canOperate={canOperate}
                onFiltersChange={(patch) => {
                    set({
                        ...(patch.environmentId === undefined
                            ? {}
                            : { execEnv: patch.environmentId }),
                        ...(patch.mode === undefined
                            ? {}
                            : { execMode: patch.mode as FailoverModeFilter }),
                        ...(patch.status === undefined
                            ? {}
                            : {
                                  execStatus:
                                      patch.status as FailoverStatusFilter,
                              }),
                    })
                }}
                onSelectExecution={(executionId) => {
                    set({ execution: executionId })
                }}
                onCreate={() => {
                    setExecutionSheetOpen(true)
                }}
            />

            {selectedExecutionId === null ? null : (
                <ExecutionDetail
                    key={selectedExecutionId}
                    executionId={selectedExecutionId}
                    canOperate={canOperate}
                    onClose={() => {
                        set({ execution: '' })
                    }}
                />
            )}

            <DrillsPanel
                environmentId={state.drillEnv}
                status={state.drillStatus}
                canOperate={canOperate}
                onFiltersChange={(patch) => {
                    set({
                        ...(patch.environmentId === undefined
                            ? {}
                            : { drillEnv: patch.environmentId }),
                        ...(patch.status === undefined
                            ? {}
                            : {
                                  drillStatus:
                                      patch.status as FailoverDrillStatusFilter,
                              }),
                    })
                }}
                onSelectDrill={(drillId) => {
                    set({ drill: drillId })
                }}
                onCreate={() => {
                    setDrillSheetOpen(true)
                }}
            />

            {selectedDrillId === null ? null : (
                <DrillDetail
                    key={selectedDrillId}
                    drillId={selectedDrillId}
                    canOperate={canOperate}
                    onClose={() => {
                        set({ drill: '' })
                    }}
                    onOpenExecution={(executionId) => {
                        set({ execution: executionId, drill: '' })
                    }}
                />
            )}

            {executionSheetOpen ? (
                <ExecutionSheet
                    onClose={() => {
                        setExecutionSheetOpen(false)
                    }}
                    onCreated={(execution) => {
                        setExecutionSheetOpen(false)
                        set({ execution: execution.id })
                    }}
                />
            ) : null}

            {drillSheetOpen ? (
                <DrillSheet
                    onClose={() => {
                        setDrillSheetOpen(false)
                    }}
                    onCreated={(drill) => {
                        setDrillSheetOpen(false)
                        set({ drill: drill.id })
                    }}
                />
            ) : null}
        </PageFrame>
    )
}
