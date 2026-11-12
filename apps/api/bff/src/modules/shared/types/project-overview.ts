import type { Stat } from '../screen-shapes'
import type { ScreenReadServiceShape } from '../services/screen-read.service'

import type { Effect } from 'effect'

/**
 * The reads' own types, unwrapped.
 *
 * ── WHY `Effect.Success` AND NOT `Awaited` ──────────────────────────────────
 * A read returns an `Effect`, and `Awaited<Effect<…>>` is the `Effect` itself — the
 * client's output is inside the success channel, so `['data']` on an `Awaited` read
 * is an index into nothing. `Effect.Success` is the unwrap, which is what keeps these
 * row types the CONTRACT's types instead of a second local copy that drifts the
 * moment a field is added.
 */
type ReadOutput<K extends keyof ScreenReadServiceShape> =
    ScreenReadServiceShape[K] extends (...args: never[]) => infer F
        ? Effect.Success<F>
        : never

export type ProjectRow = ReadOutput<'listProjects'>['data'][number]
export type ServiceRow = ReadOutput<'listProjectServices'>['data'][number]
export type DeploymentRow = ReadOutput<'listDeployments'>['data'][number]

/** A project plus its roll-up, which no single service holds. */
export type ProjectOverview = {
    project: ProjectRow
    serviceCount: number
    deploymentCount: number
    lastDeployedAt: string | null
    healthRatio: number | null
}

export type { Stat }
