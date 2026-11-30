import { Context } from 'effect'

import type { DeploymentRepository } from '../deployment/repositories/deployment.repository'

import type { Effect } from 'effect'

/**
 * What the schedule executor needs from the deployment core.
 *
 * The SAVED service is resolved by the same two reads the deploy path uses, so a schedule
 * runs the image, environment and command the service actually deploys with — not a
 * second, drifting copy of the configuration.
 */
export type ScheduleDeploymentShape = Pick<
    DeploymentRepository,
    'getRuntimeConfigurationSeed' | 'resolveEnvironment'
>

export class ScheduleDeploymentPort extends Context.Service<
    ScheduleDeploymentPort,
    ScheduleDeploymentShape
>()('runtime/ScheduleDeploymentPort') {}

/**
 * Where a claimed run is handed to the app's fiber owner.
 *
 * The clock must not block on a job: a tick claims, records and dispatches, and the run
 * itself lives on the Effect host so a shutdown interrupts it cleanly. A spec replaces
 * this with a recorder instead of running containers.
 */
export type ScheduleDispatchShape = {
    readonly dispatch: (label: string, work: Effect.Effect<void>) => void
}

export class ScheduleDispatchPort extends Context.Service<
    ScheduleDispatchPort,
    ScheduleDispatchShape
>()('runtime/ScheduleDispatchPort') {}
