import { Context } from 'effect'

import { IdentityClient } from './identity/identity.client'
import { ProjectClient } from './project/project.client'
import { RuntimeClient } from './runtime/runtime.client'

/**
 * The typed clients a BFF read needs, as Effect keys.
 *
 * ── WHY PORTS AND NOT THE CLIENT CLASSES THEMSELVES ─────────────────────────
 * A client is a plain Nest provider built from the registry (it extends
 * `BaseClient`, which needs the binder in its constructor), so it cannot also be a
 * `Context.Service`. Each port names only the member the reads use — `effect` — and
 * `ServiceClientsModule` binds it to the ONE client instance with `useExisting`, so
 * the contract/service pairing is still written once and a `Context.Service` reader
 * `yield*`s what it calls instead of taking it in a constructor.
 */

export class IdentityReadsPort extends Context.Service<
    IdentityReadsPort,
    Pick<IdentityClient, 'effect'>
>()('bff/IdentityReadsPort') {}

export class ProjectReadsPort extends Context.Service<
    ProjectReadsPort,
    Pick<ProjectClient, 'effect'>
>()('bff/ProjectReadsPort') {}

export class RuntimeReadsPort extends Context.Service<
    RuntimeReadsPort,
    Pick<RuntimeClient, 'effect'>
>()('bff/RuntimeReadsPort') {}
