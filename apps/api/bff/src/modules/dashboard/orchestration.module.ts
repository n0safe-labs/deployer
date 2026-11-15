import { createModuleContext } from '@deployer/nest-effect'

import { OverviewComposerService } from '../shared/services/overview-composer.service'
import { ScreenReadService } from '../shared/services/screen-read.service'

import { OrchestrationController } from './controllers/orchestration.controller'
import { AnalyticsReadService } from './services/analytics-read.service'

/**
 * The BFF's composition surface.
 *
 * ── WHY BOTH READERS ARE DECLARED HERE ──────────────────────────────────────
 * `ScreenReadService` and `OverviewComposerService` are consumed ONLY by this
 * controller. Declaring them at `BffModule` level would make them visible to every
 * module the BFF imports — scope they do not need — and would hide the fact that this
 * module is the only thing depending on the service topology.
 *
 * `ServiceClientRegistry`, the typed clients and their read ports are NOT declared
 * here: they are `@Global()` (see `ServiceClientModule`), and the reason is documented
 * there. This module only binds its three readers.
 */
export class OrchestrationModule extends createModuleContext({
    controllers: [OrchestrationController],
    // Every reader is a `Context.Service` tag, so each provider binds the TAG to an
    // instance of its `.live` implementation. The tag is what a procedure `yield*`s; the
    // instance is what that tag resolves to. Nothing here has a lifetime or a Nest role,
    // and nothing takes a constructor argument: collaborators are yielded from the Effect
    // context inside each method.
    providers: [
        { provide: ScreenReadService, useClass: ScreenReadService.live },
        {
            provide: OverviewComposerService,
            useClass: OverviewComposerService.live,
        },
        { provide: AnalyticsReadService, useClass: AnalyticsReadService.live },
    ],
    exports: [OverviewComposerService],
}) {}
