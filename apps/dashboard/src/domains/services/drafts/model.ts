import type { ServiceDraftIntent } from '@deployer/contracts-entities/entities/service/index'

import { SERVICES_DRAFT_COPY } from '../copy'

export type DraftIntentLike = ServiceDraftIntent

export interface ServerDraftSetup {
    unmet: string[]
    intent?: DraftIntentLike
}

export interface ServerServiceDraftView {
    id: string
    state?: 'active' | 'draft'
    revision?: number
    setup?: ServerDraftSetup | null
    active?: boolean
}

export interface LegacyServiceDraft {
    unmet: string[]
    intent: DraftIntentLike
    at: string
}

export interface DraftConflict {
    draftId: string
    currentRevision: number | null
    reason: string
}

export interface DraftNotReady {
    draftId: string
    unmet: string[]
    reason: string
}

function record(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

/** Extract the stable `draft_conflict` payload from an oRPC error. */
export function parseDraftConflict(error: unknown): DraftConflict | null {
    const top = record(error)
    if (top === null) return null
    const data = record(top.data)
    const code = typeof top.code === 'string' ? top.code : ''
    const dataCode = typeof data?.code === 'string' ? data.code : ''
    if (code !== 'DRAFT_CONFLICT' && dataCode !== 'draft_conflict') return null
    const draftId =
        typeof data?.draftId === 'string'
            ? data.draftId
            : typeof top.draftId === 'string'
              ? top.draftId
              : ''
    const rawRevision = data?.currentRevision
    const currentRevision =
        typeof rawRevision === 'number' && Number.isInteger(rawRevision)
            ? rawRevision
            : null
    const reason =
        typeof data?.reason === 'string'
            ? data.reason
            : typeof top.message === 'string'
              ? top.message
              : ''
    return { draftId, currentRevision, reason }
}

/** Extract the stable `draft_not_ready` payload from an oRPC error. */
export function parseDraftNotReady(error: unknown): DraftNotReady | null {
    const top = record(error)
    if (top === null) return null
    const data = record(top.data)
    const code = typeof top.code === 'string' ? top.code : ''
    const dataCode = typeof data?.code === 'string' ? data.code : ''
    if (code !== 'DRAFT_NOT_READY' && dataCode !== 'draft_not_ready')
        return null
    const unmet = Array.isArray(data?.unmet)
        ? data.unmet.filter((item): item is string => typeof item === 'string')
        : []
    return {
        draftId: typeof data?.draftId === 'string' ? data.draftId : '',
        unmet,
        reason: typeof data?.reason === 'string' ? data.reason : '',
    }
}

export function draftRevision(
    view: Pick<ServerServiceDraftView, 'revision'>
): number {
    return typeof view.revision === 'number' && view.revision >= 1
        ? view.revision
        : 1
}

export function draftUnmet(
    view: Pick<ServerServiceDraftView, 'setup'> | null | undefined
): string[] {
    return Array.isArray(view?.setup?.unmet)
        ? view.setup.unmet.filter(
              (item): item is string => typeof item === 'string'
          )
        : []
}

export function canPublishDraft(
    view: Pick<ServerServiceDraftView, 'state' | 'setup'> | null | undefined
): boolean {
    return view?.state === 'draft' && draftUnmet(view).length === 0
}

export function canDiscardDraft(
    view: Pick<ServerServiceDraftView, 'state' | 'revision'> | null | undefined
): boolean {
    return view?.state === 'draft'
}

export function draftConflictMessage(conflict: DraftConflict): string {
    return `${SERVICES_DRAFT_COPY.conflict} (${conflict.reason || 'draft_conflict'})`
}

export type LegacyMigrationPlan =
    | {
          kind: 'adopt'
          serviceId: string
          expectedRevision: number
          setup: ServerDraftSetup
      }
    | {
          kind: 'browser-only'
          serviceId: string
          setup: ServerDraftSetup
      }
    | { kind: 'already-draft'; serviceId: string }
    | { kind: 'none' }

/**
 * Decide what to do with a legacy browser draft: adopt it onto an existing
 * active server row at its current revision, keep it as an honest browser-only
 * fallback when no server row exists (project-less group), or leave alone once
 * the row is already a server draft.
 */
export function planLegacyMigration(
    local: LegacyServiceDraft | null,
    server: ServerServiceDraftView | null
): LegacyMigrationPlan {
    if (local === null) return { kind: 'none' }
    const setup: ServerDraftSetup = {
        unmet: [...local.unmet],
        ...(local.intent === undefined || local.intent === null
            ? {}
            : { intent: local.intent }),
    }
    if (server === null) {
        return {
            kind: 'browser-only',
            serviceId: '',
            setup,
        }
    }
    if (server.state === 'draft') {
        return { kind: 'already-draft', serviceId: server.id }
    }
    return {
        kind: 'adopt',
        serviceId: server.id,
        expectedRevision: draftRevision(server),
        setup,
    }
}
