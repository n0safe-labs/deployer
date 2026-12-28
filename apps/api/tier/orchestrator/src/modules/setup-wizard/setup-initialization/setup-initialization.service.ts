import { Logger } from '@nestjs/common'
import { Context } from 'effect'

import type { SetupInitializeInput } from '@deployer/contracts-entities'
import type { EffectHostShape } from '@deployer/nest-effect'
import type { LocalInitializationServiceShape } from '@deployer/shared/core/modules/setup/services/local-initialization/local-initialization.service'
import type { RemoteInitializationServiceShape } from '@deployer/shared/core/modules/setup/services/remote-initialization/remote-initialization.service'
import {
    SetupStepTracker,
    type EmitEvent,
} from '@deployer/shared/core/modules/setup/utils/setup-runner.utils'

import type { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'

export type SetupInitializationShape = {
    readonly trigger: (input: SetupInitializeInput) => {
        accepted: boolean
        delivered: boolean
    }
}

/**
 * Runs the shared setup initialization flows inside the orchestrator for a
 * remote join.
 *
 * It forwards the run's tracker events straight onto the orchestrator's setup
 * timeline, so `/setup/stream` shows the flow without an API round-trip. Local
 * installs are provisioned by the handover's `InstallJobService` path and never
 * start this runner.
 */
class SetupInitializationServiceImpl implements SetupInitializationShape {
    private readonly logger = new Logger('SetupInitializationService')
    private initializationPromise: Promise<void> | null = null

    constructor(
        private readonly host: EffectHostShape,
        private readonly orchestration: Pick<
            OrchestrationStreamService['Service'],
            'forward'
        >,
        private readonly localInitializationService: LocalInitializationServiceShape,
        private readonly remoteInitializationService: RemoteInitializationServiceShape
    ) {}

    trigger(input: SetupInitializeInput): {
        accepted: boolean
        delivered: boolean
    } {
        if (this.initializationPromise !== null) {
            this.logger.warn(
                'Setup initialization trigger ignored: a run is already in progress'
            )
            return { accepted: false, delivered: true }
        }

        this.logger.log(
            `Starting setup initialization in the orchestrator (strategy=${input.strategy})`
        )

        const tracker = new SetupStepTracker()
        let terminal: 'completed' | 'error' | null = null
        const emit: EmitEvent = (event) => {
            if (event.type === 'completed' || event.type === 'error') {
                if (terminal !== null) {
                    this.logger.warn(
                        `Ignoring a second terminal setup event (${event.type}) — this run already ended as ${terminal}`
                    )
                    return
                }
                terminal = event.type
            }
            this.orchestration.forward(event)
        }

        this.initializationPromise = this.runInitialize(input, tracker, emit)
            .catch((err: unknown) => {
                const message = err instanceof Error ? err.message : String(err)
                this.logger.error(`Setup initialization failed: ${message}`)
                emit(tracker.abortEvent(message))
            })
            .finally(() => {
                this.initializationPromise = null
            })

        return { accepted: true, delivered: true }
    }

    private async runInitialize(
        input: SetupInitializeInput,
        tracker: SetupStepTracker,
        emit: EmitEvent
    ): Promise<void> {
        const finish =
            input.strategy === 'remote'
                ? await this.host.runUnwrapped(
                      this.remoteInitializationService.initialize(
                          input,
                          tracker,
                          emit
                      )
                  )
                : await this.host.runUnwrapped(
                      this.localInitializationService.initialize(
                          input,
                          tracker,
                          emit
                      )
                  )

        emit(
            tracker.finishEvent({
                nodeId: finish.nodeId,
                strategy: input.strategy,
                databaseUrl: finish.databaseUrl,
            })
        )
    }
}

export class SetupInitializationService extends Context.Service<
    SetupInitializationService,
    SetupInitializationShape
>()('orchestrator/SetupInitializationService') {
    static readonly live = SetupInitializationServiceImpl
}
