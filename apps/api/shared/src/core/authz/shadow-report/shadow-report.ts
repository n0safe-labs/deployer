import type { Permission, ScopeKind } from '@deployer/auth/authz'
import type { DecisionEvent } from '@deployer/nest-effect/authz'

/**
 * The shadow-mode disagreement report (`AUTHZ-013`, `SEC-082`).
 *
 * In shadow the gate answers every request as if it were `off`, but it still decides. A decision that would have been
 * REFUSED is therefore a candidate disagreement with the legacy guard. The oracle here is the weakest legacy guard — an
 * authenticated caller is allowed — because that is what most remaining routes use; a route with an inline role check may
 * also have refused, so this report is an UPPER BOUND. Every entry must be explained or fixed before the flip; one an
 * existing check already covered is dismissed, not silently dropped.
 *
 * The accumulator is process-local and bounded: this is an observability aid, never part of a decision, and a report
 * that cannot be read is still better than one that grows without limit. `formatShadowReport` is the daily line.
 */

export type ShadowDisagreement = {
    readonly permission: Permission
    readonly scope: { readonly kind: ScopeKind; readonly id?: string }
    readonly reason: string
    readonly actorId: string
    readonly at: string
}

export type ShadowAreaReport = {
    readonly decisions: number
    readonly disagreements: number
    readonly undeclared: number
    readonly reasons: Readonly<Record<string, number>>
}

export type ShadowReport = {
    readonly mode: 'shadow'
    readonly since: string
    readonly decisions: number
    readonly disagreements: number
    readonly undeclared: number
    readonly areas: Readonly<Record<string, ShadowAreaReport>>
    /** A bounded sample; the counts are the authority, the samples are for the "why". */
    readonly samples: readonly ShadowDisagreement[]
}

type AreaState = {
    decisions: number
    disagreements: number
    undeclared: number
    reasons: Map<string, number>
}

type State = {
    since: Date
    decisions: number
    disagreements: number
    undeclared: number
    areas: Map<string, AreaState>
    samples: ShadowDisagreement[]
}

const MAX_SAMPLES = 200

let state: State | null = null

const areaOf = (permission: Permission): string =>
    permission.includes(':')
        ? permission.slice(0, permission.indexOf(':'))
        : permission

/**
 * Record one gate decision.
 *
 * Only `shadow` is recorded: in `enforce` the refusal already happened (and is audited as a refusal), and in `off` there
 * is no decision. A decision for an anonymous caller is not a disagreement — the legacy route refused it too.
 */
export function recordShadowDecision(
    event: DecisionEvent,
    at: Date = new Date()
): void {
    if (event.mode !== 'shadow') return

    state ??= {
        since: at,
        decisions: 0,
        disagreements: 0,
        undeclared: 0,
        areas: new Map(),
        samples: [],
    }

    state.decisions += 1
    const area = areaOf(event.decision.permission)
    let areaState = state.areas.get(area)
    if (areaState === undefined) {
        areaState = {
            decisions: 0,
            disagreements: 0,
            undeclared: 0,
            reasons: new Map(),
        }
        state.areas.set(area, areaState)
    }
    areaState.decisions += 1

    if (event.undeclared) {
        state.undeclared += 1
        areaState.undeclared += 1
    }

    if (event.decision.allowed || event.actor === null) return

    state.disagreements += 1
    areaState.disagreements += 1
    areaState.reasons.set(
        event.decision.reason,
        (areaState.reasons.get(event.decision.reason) ?? 0) + 1
    )
    if (state.samples.length < MAX_SAMPLES) {
        state.samples.push({
            permission: event.decision.permission,
            scope:
                event.decision.scope.id === undefined
                    ? { kind: event.decision.scope.kind }
                    : {
                          kind: event.decision.scope.kind,
                          id: event.decision.scope.id,
                      },
            reason: event.decision.reason,
            actorId: event.actor.id,
            at: at.toISOString(),
        })
    }
}

/** The report so far, or null when shadow produced no decision. */
export function shadowReport(): ShadowReport | null {
    if (state === null) return null

    const areas: Record<string, ShadowAreaReport> = {}
    for (const [area, value] of state.areas) {
        areas[area] = {
            decisions: value.decisions,
            disagreements: value.disagreements,
            undeclared: value.undeclared,
            reasons: Object.fromEntries(value.reasons),
        }
    }

    return {
        mode: 'shadow',
        since: state.since.toISOString(),
        decisions: state.decisions,
        disagreements: state.disagreements,
        undeclared: state.undeclared,
        areas,
        samples: [...state.samples],
    }
}

/** Forget everything; used by specs and by a process that has just emitted its daily report. */
export function resetShadowReport(): void {
    state = null
}

/** The report for one AREA (`user`, `project`, …), or null when that area saw no shadow decision. */
export function shadowAreaReport(
    area: string,
    report: ShadowReport | null = shadowReport()
): ShadowAreaReport | null {
    return report?.areas[area] ?? null
}

/**
 * The exit criterion for a flip (`SEC-082`).
 *
 * An area may be enforced when it saw decisions, none of them would-deny, and no undeclared route was reached. The
 * reason list is the operator's to-do: a disagreement this report cannot explain is the cost of the flip, so it is named
 * rather than counted.
 */
export type ShadowExitCriteria = {
    readonly area: string
    readonly ready: boolean
    readonly reasons: readonly string[]
}

export function shadowExitCriteria(
    area: string,
    report: ShadowReport | null = shadowReport()
): ShadowExitCriteria {
    const value = shadowAreaReport(area, report)
    if (value === null) {
        return {
            area,
            ready: false,
            reasons: ['no shadow decision recorded for this area'],
        }
    }

    const reasons: string[] = []
    if (value.decisions === 0) reasons.push('no decisions recorded')
    if (value.disagreements > 0) {
        reasons.push(`${String(value.disagreements)} would-deny`)
    }
    if (value.undeclared > 0) {
        reasons.push(`${String(value.undeclared)} undeclared procedure calls`)
    }
    return { area, ready: reasons.length === 0, reasons }
}

/**
 * One line per area with disagreements, plus a total. Empty when nothing would newly be denied: that is the signal the
 * area may be flipped.
 */
export function formatShadowReport(report: ShadowReport | null): string {
    if (report === null) return ''

    const lines = [
        `[authz] shadow report since ${report.since}: ${String(report.decisions)} decisions, ` +
            `${String(report.disagreements)} would-denies, ${String(report.undeclared)} undeclared`,
    ]
    for (const [area, value] of Object.entries(report.areas)) {
        if (value.disagreements === 0 && value.undeclared === 0) continue
        const reasons = Object.entries(value.reasons)
            .map(([reason, count]) => `${reason} x${String(count)}`)
            .join('; ')
        lines.push(
            `[authz]   ${area}: ${String(value.disagreements)} would-deny, ` +
                `${String(value.undeclared)} undeclared${reasons === '' ? '' : ` (${reasons})`}`
        )
    }
    return lines.join('\n')
}
