'use client'

import { useEffect } from 'react'

import { Badge, Button, Skeleton, toast } from '@deployer/ui/dashboard'

import { clearDraft, useServiceDraft } from '../../core/drafts-store'
import { serviceById } from '../../core/path'
import { ANY_SERVICE, blockers, type Intent } from '../../overview/readiness'
import { useTree } from '../../core/store'
import {
    useAdoptLegacyServiceDraft,
    useDiscardServiceDraft,
    usePublishServiceDraft,
    useService,
} from '@/domains/services/hooks'
import { SERVICES_DRAFT_COPY } from '@/domains/services/copy'
import {
    canDiscardDraft,
    canPublishDraft,
    draftConflictMessage,
    draftRevision,
    draftUnmet,
    parseDraftConflict,
    planLegacyMigration,
} from '@/domains/services/drafts/model'

import { RequirementRow } from './requirement-row'
import { useReadiness } from './use-readiness'

/**
 * A marker for a service saved as a draft: it says so, lists what still blocks
 * it with the same inline fixes as the Add service sheet, and offers to publish
 * it once nothing blocks. Server-persisted drafts use `service.state`; legacy
 * browser drafts are adopted onto the active row without dropping their setup,
 * and a project-less legacy entry stays an honest browser-only fallback.
 */
export function DraftNotice({ serviceId }: { serviceId: string }) {
    const serviceQuery = useService(serviceId)
    const legacyDraft = useServiceDraft(serviceId)
    const { state: current } = useTree()
    const treeService = serviceById(current, serviceId)
    const serverService = serviceQuery.data?.service ?? null
    const serverDraft = serverService?.state === 'draft' ? serverService : null
    const legacyPlan = planLegacyMigration(
        legacyDraft,
        serverService === null
            ? null
            : {
                  id: serverService.id,
                  state: serverService.state,
                  revision: serverService.revision,
                  setup: serverService.setup ?? null,
                  active: serverService.active,
              }
    )

    const publish = usePublishServiceDraft()
    const discard = useDiscardServiceDraft()
    const adopt = useAdoptLegacyServiceDraft({
        onSuccess: () => {
            clearDraft(serviceId)
        },
    })

    const intent: Intent =
        serverDraft?.setup?.intent !== undefined
            ? (serverDraft.setup.intent as unknown as Intent)
            : (legacyDraft?.intent ?? ANY_SERVICE)
    const { state, apply, context, schema, isPending, requirements } =
        useReadiness(treeService?.groupId ?? '', intent)
    const open = blockers(requirements)
    const env = {
        state,
        apply,
        context,
        schema,
        groupId: treeService?.groupId ?? '',
    }

    const conflict =
        parseDraftConflict(publish.error) ??
        parseDraftConflict(discard.error) ??
        parseDraftConflict(adopt.error)
    const reload = () => {
        publish.reset()
        discard.reset()
        adopt.reset()
        void serviceQuery.refetch()
    }

    useEffect(() => {
        if (legacyPlan.kind === 'already-draft') clearDraft(serviceId)
    }, [legacyPlan.kind, serviceId])

    if (serverDraft !== null) {
        const ready = canPublishDraft(serverDraft) && open.length === 0
        const revision = draftRevision(serverDraft)
        const unmet = draftUnmet(serverDraft)
        return (
            <section
                aria-labelledby={`draft-${serviceId}`}
                className="border-border bg-card rounded-lg border"
            >
                <div className="border-border flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <Badge>{SERVICES_DRAFT_COPY.badge}</Badge>
                        <h2
                            id={`draft-${serviceId}`}
                            className="font-display text-xl font-semibold"
                        >
                            {SERVICES_DRAFT_COPY.cannotDeploy}
                        </h2>
                    </div>
                    <span className="text-muted-foreground text-xs">
                        {SERVICES_DRAFT_COPY.serverSaved} ·{' '}
                        {SERVICES_DRAFT_COPY.revisionLabel} {String(revision)}
                    </span>
                </div>
                {conflict === null ? null : (
                    <div
                        role="alert"
                        className="border-border flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 text-sm"
                    >
                        <span>{draftConflictMessage(conflict)}</span>
                        <Button size="sm" onClick={reload}>
                            {SERVICES_DRAFT_COPY.reloadLatest}
                        </Button>
                    </div>
                )}
                {open.length > 0 || unmet.length > 0 ? (
                    <div className="space-y-2 px-4 py-3">
                        {isPending ? (
                            <Skeleton className="w-64 max-w-full" />
                        ) : open.length > 0 ? (
                            <ul className="divide-border divide-y">
                                {open.map((entry) => (
                                    <RequirementRow
                                        key={entry.id}
                                        requirement={entry}
                                        env={env}
                                    />
                                ))}
                            </ul>
                        ) : (
                            <p className="text-muted-foreground text-sm">
                                {unmet.join(', ')}
                            </p>
                        )}
                    </div>
                ) : (
                    <p className="text-muted-foreground px-4 py-3 text-sm">
                        {SERVICES_DRAFT_COPY.ready}
                    </p>
                )}
                <div className="border-border flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3">
                    <p className="text-muted-foreground text-sm">
                        {ready
                            ? SERVICES_DRAFT_COPY.ready
                            : SERVICES_DRAFT_COPY.blocked}
                    </p>
                    <div className="flex items-center gap-2">
                        <Button
                            size="sm"
                            variant="secondary"
                            loading={discard.pending}
                            disabled={
                                discard.pending ||
                                publish.pending ||
                                !canDiscardDraft(serverDraft)
                            }
                            onClick={() => {
                                if (
                                    !window.confirm(
                                        SERVICES_DRAFT_COPY.discardConfirm
                                    )
                                )
                                    return
                                discard.mutate({
                                    draftId: serviceId,
                                    expectedRevision: revision,
                                })
                            }}
                        >
                            {discard.pending
                                ? SERVICES_DRAFT_COPY.discarding
                                : SERVICES_DRAFT_COPY.discard}
                        </Button>
                        <Button
                            size="sm"
                            variant="primary"
                            loading={publish.pending}
                            disabled={publish.pending || !ready}
                            onClick={() => {
                                publish.mutate({
                                    draftId: serviceId,
                                    expectedRevision: revision,
                                })
                            }}
                        >
                            {publish.pending
                                ? SERVICES_DRAFT_COPY.publishing
                                : SERVICES_DRAFT_COPY.publish}
                        </Button>
                    </div>
                </div>
            </section>
        )
    }

    if (legacyPlan.kind === 'none') return null

    if (legacyPlan.kind === 'already-draft') return null

    if (legacyPlan.kind === 'browser-only') {
        return (
            <section
                aria-labelledby={`draft-${serviceId}`}
                className="border-border bg-card rounded-lg border"
            >
                <div className="border-border flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <Badge>{SERVICES_DRAFT_COPY.badge}</Badge>
                        <h2
                            id={`draft-${serviceId}`}
                            className="font-display text-xl font-semibold"
                        >
                            {SERVICES_DRAFT_COPY.cannotDeploy}
                        </h2>
                    </div>
                    <Badge>{SERVICES_DRAFT_COPY.browserOnly}</Badge>
                </div>
                <p className="text-muted-foreground px-4 py-3 text-sm">
                    {SERVICES_DRAFT_COPY.browserOnlyHint}
                </p>
                <div className="border-border flex flex-wrap items-center justify-end gap-3 border-t px-4 py-3">
                    <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                            clearDraft(serviceId)
                            toast(SERVICES_DRAFT_COPY.discarded)
                        }}
                    >
                        {SERVICES_DRAFT_COPY.clearLocal}
                    </Button>
                </div>
            </section>
        )
    }

    // Legacy project-backed draft: keep local data until the server acks.
    const legacySetup = legacyPlan.setup
    return (
        <section
            aria-labelledby={`draft-${serviceId}`}
            className="border-border bg-card rounded-lg border"
        >
            <div className="border-border flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Badge>{SERVICES_DRAFT_COPY.badge}</Badge>
                    <h2
                        id={`draft-${serviceId}`}
                        className="font-display text-xl font-semibold"
                    >
                        {SERVICES_DRAFT_COPY.cannotDeploy}
                    </h2>
                </div>
                <Badge>{SERVICES_DRAFT_COPY.browserOnly}</Badge>
            </div>
            <p className="text-muted-foreground px-4 py-3 text-sm">
                {conflict === null
                    ? SERVICES_DRAFT_COPY.legacySaved
                    : SERVICES_DRAFT_COPY.legacyConflict}
            </p>
            {conflict === null ? null : (
                <div
                    role="alert"
                    className="border-border flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 text-sm"
                >
                    <span>{draftConflictMessage(conflict)}</span>
                    <Button size="sm" onClick={reload}>
                        {SERVICES_DRAFT_COPY.reloadLatest}
                    </Button>
                </div>
            )}
            <div className="border-border flex flex-wrap items-center justify-end gap-3 border-t px-4 py-3">
                <Button
                    size="sm"
                    variant="primary"
                    loading={adopt.pending}
                    disabled={adopt.pending}
                    onClick={() => {
                        adopt.mutate({
                            serviceId: legacyPlan.serviceId,
                            expectedRevision: legacyPlan.expectedRevision,
                            setup: legacySetup,
                        })
                    }}
                >
                    {adopt.pending
                        ? SERVICES_DRAFT_COPY.adopting
                        : SERVICES_DRAFT_COPY.adopt}
                </Button>
            </div>
        </section>
    )
}
