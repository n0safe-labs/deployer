'use client'

import { useState } from 'react'

import type { DockerCleanupRun } from '@deployer/bff-contracts'
import {
    Bytes,
    Button,
    ConfirmDialog,
    InlineAlert,
    Num,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Section,
    SkeletonCard,
    Switch,
} from '@deployer/ui/dashboard'

import {
    useDockerCleanupRuns,
    useDockerCleanupStatus,
    useRunDockerCleanup,
    useUpdateDockerCleanupPolicy,
} from '@/domains/docker-cleanup/hooks'
import {
    cleanupPlanned,
    cleanupReason,
    cleanupRemoved,
} from '@/domains/docker-cleanup/model'

import { FleetTabs } from '../_components/fleet-tabs'

import { CleanupPolicyForm } from './_components/cleanup-policy-form'
import { CleanupRunSheet } from './_components/cleanup-run-sheet'
import { CleanupRunsTable } from './_components/cleanup-runs-table'
import { CleanupStatusPanel } from './_components/cleanup-status-panel'

const RUN_HISTORY = 50

export default function DockerCleanupPage() {
    const status = useDockerCleanupStatus()
    const runs = useDockerCleanupRuns(RUN_HISTORY)
    const save = useUpdateDockerCleanupPolicy()
    const runCleanup = useRunDockerCleanup()
    const [confirming, setConfirming] = useState(false)
    const [manualDryRun, setManualDryRun] = useState(false)
    const [selected, setSelected] = useState<DockerCleanupRun | null>(null)

    const data = status.data
    const policy = data?.policy
    const history = runs.data?.items ?? []
    const effectiveDryRun = (policy?.dryRun ?? false) || manualDryRun
    const canRun = data !== undefined && data.policy.enabled && !data.running

    const runHint =
        data === undefined
            ? 'The policy is still loading.'
            : !data.policy.enabled
              ? 'Enable the policy first. A manual run is refused while it is disabled.'
              : data.running
                ? 'A cleanup run is already in progress on this node.'
                : undefined

    const result = runCleanup.data
    const resultRun = result?.run ?? null

    return (
        <PageFrame>
            <PageHeader
                title="Docker cleanup"
                description="What this node's Docker engine may reclaim, when it runs, and what it has already removed."
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            variant="quiet"
                            loading={status.isFetching || runs.isFetching}
                            onClick={() => {
                                void status.refetch()
                                void runs.refetch()
                            }}
                        >
                            Refresh
                        </Button>
                        <Button
                            variant="secondary"
                            disabled={!canRun}
                            title={runHint}
                            onClick={() => {
                                setConfirming(true)
                            }}
                        >
                            Run cleanup
                        </Button>
                    </div>
                }
            />
            <FleetTabs />

            {status.isError && data === undefined ? (
                <ReadError
                    what="the cleanup policy"
                    onRetry={() => void status.refetch()}
                />
            ) : status.isPending && data === undefined ? (
                <div className="grid gap-4 lg:grid-cols-2">
                    <SkeletonCard lines={6} />
                    <SkeletonCard lines={10} />
                </div>
            ) : data === undefined ? null : (
                <div className="grid items-start gap-4 lg:grid-cols-2">
                    <CleanupStatusPanel status={data} runs={history} />
                    <Panel
                        title="Policy"
                        description="What this node's engine may reclaim, and when."
                        padded
                    >
                        <CleanupPolicyForm
                            key={JSON.stringify(data.policy)}
                            policy={data.policy}
                            saving={save.isPending}
                            error={save.error}
                            onSave={(next) => {
                                save.mutate(next)
                            }}
                        />
                    </Panel>
                </div>
            )}

            {status.isError && data !== undefined ? (
                <InlineAlert
                    tone="warn"
                    title="The cleanup status could not be refreshed"
                    action={
                        <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void status.refetch()}
                        >
                            Try again
                        </Button>
                    }
                >
                    Showing the last successful read.
                </InlineAlert>
            ) : null}

            {result === undefined ? null : (
                <InlineAlert
                    tone={result.accepted ? 'info' : 'warn'}
                    title={
                        result.accepted
                            ? resultRun === null
                                ? 'Cleanup accepted'
                                : resultRun.dryRun
                                  ? 'Dry run finished'
                                  : 'Cleanup finished'
                            : 'Cleanup did not start'
                    }
                >
                    {result.accepted && resultRun !== null ? (
                        resultRun.dryRun ? (
                            <>
                                <Num value={cleanupPlanned(resultRun.counts)} />{' '}
                                targets planned; nothing was removed.
                            </>
                        ) : (
                            <>
                                <Num value={cleanupRemoved(resultRun.counts)} />{' '}
                                targets removed;{' '}
                                <Bytes value={resultRun.reclaimedBytes} />{' '}
                                reclaimed.
                            </>
                        )
                    ) : result.accepted ? (
                        'The runtime accepted the run but returned no record. Check the run history.'
                    ) : (
                        (cleanupReason(result.reason) ??
                        'The runtime declined the run.')
                    )}
                </InlineAlert>
            )}

            {runs.isError && runs.data !== undefined ? (
                <InlineAlert
                    tone="warn"
                    title="The run history could not be refreshed"
                    action={
                        <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void runs.refetch()}
                        >
                            Try again
                        </Button>
                    }
                >
                    Showing the last successful read.
                </InlineAlert>
            ) : null}

            <Section
                title="Run history"
                description="Every accepted run, newest first."
            >
                <CleanupRunsTable
                    runs={history}
                    loading={runs.isPending}
                    failed={runs.isError && runs.data === undefined}
                    onRetry={() => void runs.refetch()}
                    onOpen={setSelected}
                />
            </Section>

            <ConfirmDialog
                open={confirming}
                onOpenChange={(open) => {
                    setConfirming(open)
                    if (!open) setManualDryRun(false)
                }}
                title="Run Docker cleanup now?"
                consequence={
                    effectiveDryRun
                        ? 'This pass lists what the saved policy would remove on this node and records it. Nothing is deleted.'
                        : 'This removes unused images, stopped containers, dangling volumes, unused networks and builder cache on this node according to the saved policy. Running services keep their resources. This cannot be undone.'
                }
                confirmLabel={effectiveDryRun ? 'Run dry run' : 'Run cleanup'}
                destructive={!effectiveDryRun}
                pending={runCleanup.pending}
                onConfirm={() =>
                    runCleanup.mutateAsync(
                        effectiveDryRun ? { dryRun: true } : {}
                    )
                }
            >
                <Switch
                    checked={effectiveDryRun}
                    disabled={policy?.dryRun === true}
                    onCheckedChange={setManualDryRun}
                    label="Dry run"
                    description={
                        policy?.dryRun === true
                            ? 'The saved policy forces dry runs. Turn that off and save the policy to let a run remove anything.'
                            : 'Plan the run and record it without deleting anything.'
                    }
                />
            </ConfirmDialog>

            {selected === null ? null : (
                <CleanupRunSheet
                    key={selected.id}
                    run={selected}
                    onClose={() => {
                        setSelected(null)
                    }}
                />
            )}
        </PageFrame>
    )
}
