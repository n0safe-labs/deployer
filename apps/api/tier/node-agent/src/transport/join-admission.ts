import { Effect } from 'effect'
import express, { type Express } from 'express'

import type { EffectHost } from '@deployer/nest-effect'
import {
    joinAdmissionRequestSchema,
    type JoinTokenFault,
} from '@deployer/node-agent-contracts'

import { JOIN_ADMISSION_PATH } from '../local/join-token/join-token'
import { MeshJoinRejected } from '../modules/mesh/mesh.errors'
import { JoinTokens } from '../modules/mesh/services/join-tokens/join-tokens.service'

/** A body larger than this is not a token exchange: 16 KiB is generous for one token and one node id. */
const MAX_BODY = '16kb'

/**
 * The one route a node with no credential can call (F-10).
 *
 * Every other surface of the agent is behind the swarm credential — the peer websocket checks it at the upgrade, and the
 * local sockets are files only this node can open. A node that is joining holds none of that, only the token an operator
 * gave it, so the token itself is what authenticates this exchange: the agent verifies its signature with the credential
 * it holds, refuses a binding mismatch and a replay, records the redemption, and hands the credential over exactly once.
 *
 * A refusal answers the fault union the joiner turns into a typed error, never a message to parse.
 */
export function mountJoinAdmission(
    app: Express,
    host: EffectHost['Service']
): void {
    app.post(
        JOIN_ADMISSION_PATH,
        express.json({ limit: MAX_BODY }),
        (request, response) => {
            const body: unknown = request.body
            const parsed = joinAdmissionRequestSchema.safeParse(body)
            if (!parsed.success) {
                response.status(400).json({ reason: 'malformed' })
                return
            }
            void host
                .runUnwrapped(
                    Effect.flatMap(JoinTokens, (tokens) =>
                        tokens.admit(parsed.data)
                    )
                )
                .then((admitted) => {
                    response.json(admitted)
                })
                .catch((error: unknown) => {
                    const rejected = error instanceof MeshJoinRejected
                    const reason: JoinTokenFault = rejected
                        ? error.reason
                        : 'unreachable'
                    response.status(rejected ? 403 : 503).json({ reason })
                })
        }
    )
}
