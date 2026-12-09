import { Context, Effect } from 'effect'

import type { CdnPurgeKind } from '@deployer/nest-schema/global/runtime/cdn'

import { CDN_PURGE_TIMEOUT_MS } from './cdn.rules'

/**
 * The CDN purge port and its live HTTP adapter.
 *
 * Credentials are read at call time for the same reason as the edge provider:
 * a secret mounted after boot must take effect without a restart. Missing
 * credentials are a typed `refused/not_configured`; a provider 2xx is the ONLY
 * thing that becomes `purged`.
 */

export type CdnPurgeInput = {
    readonly host: string
    readonly kind: CdnPurgeKind
    readonly targets: readonly string[]
}

export type CdnProviderOutcome =
    | {
          readonly status: 'purged'
          readonly detail: Record<string, unknown>
      }
    | {
          readonly status: 'refused'
          /** `invalid_target` is decided by the SERVICE before any call. */
          readonly reasonCode: 'not_configured' | 'invalid_target'
          readonly detail: Record<string, unknown>
      }
    | {
          readonly status: 'failed'
          readonly reasonCode:
              'provider_unreachable' | 'provider_rejected' | 'invalid_response'
          readonly detail: Record<string, unknown>
      }

export type CdnPurgeProviderShape = {
    /** Read-only fact for `status`; never a cached value. */
    readonly configured: () => boolean
    readonly purge: (input: CdnPurgeInput) => Effect.Effect<CdnProviderOutcome>
}

export type CdnPurgeProviderOptions = {
    readonly fetch?: typeof globalThis.fetch
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly timeoutMs?: number
}

export class CdnPurgeProviderPort extends Context.Service<
    CdnPurgeProviderPort,
    CdnPurgeProviderShape
>()('runtime/CdnPurgeProviderPort') {
    static readonly live = class CdnPurgeProviderImpl implements CdnPurgeProviderShape {
        constructor(private readonly options: CdnPurgeProviderOptions = {}) {}

        private environment(name: string): string | undefined {
            const env = this.options.env ?? process.env
            const value = env[name]
            return value === undefined || value.trim() === ''
                ? undefined
                : value.trim()
        }

        configured(): boolean {
            return (
                this.environment('CDN_PURGE_ENDPOINT') !== undefined &&
                this.environment('CDN_PURGE_TOKEN') !== undefined
            )
        }

        purge(
            input: CdnPurgeInput
        ): ReturnType<CdnPurgeProviderShape['purge']> {
            return Effect.gen({ self: this }, function* () {
                const endpoint = this.environment('CDN_PURGE_ENDPOINT')
                const token = this.environment('CDN_PURGE_TOKEN')
                if (endpoint === undefined || token === undefined) {
                    return {
                        status: 'refused' as const,
                        reasonCode: 'not_configured' as const,
                        detail: {
                            missing: [
                                ...(endpoint === undefined
                                    ? ['CDN_PURGE_ENDPOINT']
                                    : []),
                                ...(token === undefined
                                    ? ['CDN_PURGE_TOKEN']
                                    : []),
                            ],
                        },
                    }
                }

                const timeoutMs = this.options.timeoutMs ?? CDN_PURGE_TIMEOUT_MS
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
                                host: input.host,
                                kind: input.kind,
                                targets: input.targets,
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
                return {
                    status: 'purged' as const,
                    detail: { statusCode: response.status },
                }
            })
        }
    }
}
