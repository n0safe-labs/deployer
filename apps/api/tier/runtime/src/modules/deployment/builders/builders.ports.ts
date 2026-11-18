import { Context, type Effect } from 'effect'

import type { DeploymentStateMachineShape } from '@deployer/shared/core/modules/deployment/services/deployment-provider-builder-runner-state-machine.service'
import type { GitServiceShape } from '@deployer/shared/core/modules/git/git/services/git.service'

/**
 * What the artifact builder depends on and has no Effect version of yet, as ports over Promise-based
 * providers of the shared core; the deployment module binds each with `useExisting`.
 */
export class BuilderGitPort extends Context.Service<
    BuilderGitPort,
    GitServiceShape
>()('runtime/BuilderGitPort') {}
export class BuilderStateMachinePort extends Context.Service<
    BuilderStateMachinePort,
    DeploymentStateMachineShape
>()('runtime/BuilderStateMachinePort') {}

/**
 * The one question a build asks the engine before doing any work: is the image this exact
 * commit/builder/commands produced already on this daemon (DEPLOY-050)? Narrow on purpose — a
 * build has no business holding the whole engine.
 */
export class BuildCacheProbePort extends Context.Service<
    BuildCacheProbePort,
    { readonly exists: (image: string) => Effect.Effect<boolean> }
>()('runtime/BuildCacheProbePort') {}
