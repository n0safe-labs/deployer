import {
    Inject,
    Injectable,
    type OnApplicationBootstrap,
} from '@nestjs/common'
import { Effect } from 'effect'

import { HttpRequest, systemRequest } from '@n0safe-labs/effect-core'

import type { DatabaseShape } from '@identity/core/database/database.port'
import { DatabasePort } from '@identity/core/database/database.port'
import { setDenialSink } from '@identity/core/orpc/denial'

import { AuditService, type AuditServiceShape } from './audit.service'

/**
 * Records every refusal an authorized caller received (`SEC-068`).
 *
 * The producer is the request boundary, which knows the actor and the correlation id; this provider only gives it a
 * destination. The row goes through `AuditService.record`, the one writer, which swallows its own failures — a refused
 * request must not turn into a 500 because the log is down.
 */
@Injectable()
export class DenialAuditInstaller implements OnApplicationBootstrap {
    constructor(
        @Inject(AuditService) private readonly audit: AuditServiceShape,
        @Inject(DatabasePort) private readonly database: DatabaseShape
    ) {}

    onApplicationBootstrap(): void {
        const { audit, database } = this
        setDenialSink((event) => {
            // Forked, like the auth sink: the answer to the caller is already decided, and awaiting the
            // insert would make the trail part of the refusal's latency (and of its failure mode).
            Effect.runFork(
                audit
                    .record({ ...event, result: 'refused' })
                    .pipe(
                        Effect.provideService(HttpRequest, systemRequest),
                        Effect.provideService(DatabasePort, database)
                    )
            )
        })
    }
}
