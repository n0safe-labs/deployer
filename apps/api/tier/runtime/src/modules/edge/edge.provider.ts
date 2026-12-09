import { Context, Effect } from 'effect'

import type { EdgeFunctionEnvRef } from '@deployer/nest-schema/global/runtime/edge-function'

import { EDGE_PROVIDER_TIMEOUT_MS } from './edge.rules'

/**
 * The edge provider port and its live HTTP adapter.
 *
 * ── WHY THE ENV IS READ AT CALL TIME ───────────────────────────────────────
 * Credentials can be mounted after the process starts (a rotated secret, a
 * sidecar that becomes ready later). Capturing the environment when the module
 * is constructed would pin an absent value for the process's whole life and
 * refuse every deploy after the secret arrives.
 *
 * ── WHY EVERY NON-2xx/`{ ok: true }` IS ITS OWN REASON ─────────────────────
 * "The provider answered 500" and "the provider answered 200 with an HTML error
 * page" are different incidents. Success requires BOTH a 2xx status AND a JSON
 * body `{ ok: true }`; anything else is `failed`, never `deployed`.
 *
 * ── NO RETRIES ─────────────────────────────────────────────────────────────
 * A retry after a timeout could deploy twice. One call, one ledger row; the
 * operator decides whether to try again.
 */

export type EdgeDeployInput = {
    readonly function: {
        readonly id: string
        readonly name: string
        readonly slug: string
        readonly organizationId: string
        readonly projectId: string
        readonly serviceId: string | null
        readonly runtime: string
        readonly route: string
        readonly domain: string
        readonly sourceKind: string
        readonly source: string
        readonly envRefs: readonly EdgeFunctionEnvRef[]
    }
    readonly version: number
    readonly action: 'deploy' | 'rollback'
    readonly target: {
        readonly route: string
        readonly domain: string
        readonly runtime: string
    }
}

/** A typed outcome. A refusal is data, not a thrown Effect failure. */
export type EdgeProviderOutcome =
    | {
          readonly status: 'deployed'
          readonly detail: Record<string, unknown>
      }
    | {
          readonly status: 'refused'
          readonly reasonCode: 'not_configured'
          readonly detail: Record<string, unknown>
      }
    | {
          readonly status: 'failed'
          readonly reasonCode:
              'provider_unreachable' | 'provider_rejected' | 'invalid_response'
          readonly detail: Record<string, unknown>
      }

export type EdgeFunctionProviderShape = {
    readonly deploy: (
        input: EdgeDeployInput
    ) => Effect.Effect<EdgeProviderOutcome>
}

export type EdgeFunctionProviderOptions = {
    /** Tests inject a stub; production uses the global fetch. */
    readonly fetch?: typeof globalThis.fetch
    /** Tests inject a fixed environment; production reads `process.env` per call. */
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly timeoutMs?: number
}

export class EdgeFunctionProviderPort extends Context.Service<
    EdgeFunctionProviderPort,
    EdgeFunctionProviderShape
>()('runtime/EdgeFunctionProviderPort') {
    static readonly live = class EdgeFunctionProviderImpl implements EdgeFunctionProviderShape {
        constructor(
            private readonly options: EdgeFunctionProviderOptions = {}
        ) {}

        private environment(name: string): string | undefined {
            const env = this.options.env ?? process.env
            const value = env[name]
            return value === undefined || value.trim() === ''
                ? undefined
                : value.trim()
        }

        deploy(
            input: EdgeDeployInput
        ): ReturnType<EdgeFunctionProviderShape['deploy']> {
            return Effect.gen({ self: this }, function* () {
                const endpoint = this.environment('EDGE_FUNCTIONS_ENDPOINT')
                const token = this.environment('EDGE_FUNCTIONS_TOKEN')
                if (endpoint === undefined || token === undefined) {
                    return {
                        status: 'refused' as const,
                        reasonCode: 'not_configured' as const,
                        detail: {
                            missing: [
                                ...(endpoint === undefined
                                    ? ['EDGE_FUNCTIONS_ENDPOINT']
                                    : []),
                                ...(token === undefined
                                    ? ['EDGE_FUNCTIONS_TOKEN']
                                    : []),
                            ],
                        },
                    }
                }

                const timeoutMs =
                    this.options.timeoutMs ?? EDGE_PROVIDER_TIMEOUT_MS
                const controller = new AbortController()
                const timer = setTimeout(() => {
                    controller.abort()
                }, timeoutMs)
                const attempt = yield* Effect.promise(async () => {
                    try {
                        const response = await (
                            this.options.fetch ?? globalThis.fetch
                        )(endpoint, {
                            method: 'POST',
                            headers: {
                                authorization: `Bearer ${token}`,
                                'content-type': 'application/json',
                                accept: 'application/json',
                            },
                            body: JSON.stringify({
                                function: input.function,
                                version: input.version,
                                action: input.action,
                                target: input.target,
                            }),
                            signal: controller.signal,
                        })
                        return { ok: true as const, response }
                    } catch (error) {
                        return { ok: false as const, error }
                    } finally {
                        clearTimeout(timer)
                    }
                })

                if (!attempt.ok) {
                    return {
                        status: 'failed' as const,
                        reasonCode: 'provider_unreachable' as const,
                        detail: {
                            reason: controller.signal.aborted
                                ? `timed out after ${String(timeoutMs)} ms`
                                : 'the request failed before a response arrived',
                        },
                    }
                }

                const response = attempt.response
                if (!response.ok) {
                    return {
                        status: 'failed' as const,
                        reasonCode: 'provider_rejected' as const,
                        detail: { statusCode: response.status },
                    }
                }

                const invalidJson = Symbol('invalid-json')
                const parsed = yield* Effect.promise(async () => {
                    try {
                        return await response.json()
                    } catch {
                        return invalidJson
                    }
                })
                if (parsed === invalidJson) {
                    return {
                        status: 'failed' as const,
                        reasonCode: 'invalid_response' as const,
                        detail: {
                            statusCode: response.status,
                            reason: 'the response was not JSON',
                        },
                    }
                }

                const body = parsed
                if (
                    typeof body !== 'object' ||
                    body === null ||
                    (body as { ok?: unknown }).ok !== true
                ) {
                    return {
                        status: 'failed' as const,
                        reasonCode: 'invalid_response' as const,
                        detail: {
                            statusCode: response.status,
                            reason: 'the response did not contain { ok: true }',
                        },
                    }
                }

                return {
                    status: 'deployed' as const,
                    detail: { statusCode: response.status },
                }
            })
        }
    }
}
