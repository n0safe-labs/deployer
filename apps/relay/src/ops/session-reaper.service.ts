import {
    Inject,
    Injectable,
    Logger,
    type OnApplicationBootstrap,
    type OnApplicationShutdown,
} from '@nestjs/common'
import { Duration, Effect } from 'effect'

import { EffectHost } from '@deployer/nest-effect'

import { RelayConfig } from '../config/relay-config'
import { SessionService } from '../session/control/session.service'

/** One leased-in-process sweeper: expired sessions close their tunnel and stream. */
@Injectable()
export class SessionReaperService
    implements OnApplicationBootstrap, OnApplicationShutdown
{
    private readonly logger = new Logger('RelayReaper')
    private stop: (() => Promise<void>) | undefined

    constructor(
        @Inject(EffectHost) private readonly host: EffectHost['Service'],
        @Inject(RelayConfig) private readonly config: RelayConfig['Service'],
        @Inject(SessionService)
        private readonly sessions: SessionService['Service']
    ) {}

    onApplicationBootstrap(): void {
        const interval = this.config.reaperIntervalMs
        const sessions = this.sessions
        this.stop = this.host.fork(
            'relay-session-reaper',
            Effect.forever(
                Effect.gen(function* () {
                    yield* Effect.sleep(Duration.millis(interval))
                    yield* sessions.reap()
                })
            )
        )
    }

    async onApplicationShutdown(): Promise<void> {
        if (this.stop !== undefined) {
            await this.stop()
            this.logger.log('Session reaper stopped')
        }
    }
}
