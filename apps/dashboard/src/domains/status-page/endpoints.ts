import { orpc } from '@/lib/orpc'

/**
 * The status-page domain's oRPC endpoints, flat-aliased.
 *
 * Exception — the public page read (`./read.server.ts`): that reader is
 * server-only (its own server-origin client, `cache()`-deduped, so the route
 * can answer a real 404). It stays server-side and is deliberately NOT an
 * alias here: nothing in the client trio imports it, and `statusPage.get` is
 * not exposed to client hooks through this module.
 */
export const statusPageEndpoints = {
    checks: orpc.statusPage.checks,
    refreshChecks: orpc.statusPage.refreshChecks,
    setCheck: orpc.statusPage.setCheck,
    preview: orpc.statusPage.preview,
    validate: orpc.statusPage.validate,
    invalidate: orpc.statusPage.invalidate,
    subscribe: orpc.statusPage.subscribe,
    confirmSubscription: orpc.statusPage.confirmSubscription,
    unsubscribe: orpc.statusPage.unsubscribe,
    incidentsList: orpc.statusPage.incidentsList,
    incidentCreate: orpc.statusPage.incidentCreate,
    incidentUpdateCreate: orpc.statusPage.incidentUpdateCreate,
} as const

export type StatusPageEndpoints = typeof statusPageEndpoints

/**
 * The status-page subscriber administration namespace (H10 F3). The
 * `statusPageAdmin` namespace is added to the composed bff contract by primary
 * integration; until then this references the future surface.
 */
export const statusPageAdminEndpoints = {
    subscribersList: orpc.statusPageAdmin.subscribersList,
    subscriberGet: orpc.statusPageAdmin.subscriberGet,
    subscriberVerify: orpc.statusPageAdmin.subscriberVerify,
    subscriberRemove: orpc.statusPageAdmin.subscriberRemove,
    subscriberResend: orpc.statusPageAdmin.subscriberResend,
    subscriberSuppress: orpc.statusPageAdmin.subscriberSuppress,
    subscriberUnsuppress: orpc.statusPageAdmin.subscriberUnsuppress,
} as const

export type StatusPageAdminEndpoints = typeof statusPageAdminEndpoints
