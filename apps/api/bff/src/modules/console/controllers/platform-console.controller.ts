import { Effect } from 'effect'
import { EffectHost, type EffectHostShape } from '@deployer/nest-effect'
import { Controller, Inject, Get, Res } from '@nestjs/common'
import { Render as SsrRender } from '@nestjs-ssr/react'

import type { ManagedWebState } from '@deployer/fleet-contracts'

import { EnvService } from '@/config/env/env.module'
import LoginView from '@/views/pages/login'
import ManagedWebAppView from '@/views/pages/manage-web-app'

import { ManagedWebClient } from '../clients/managed-web.client'

import type { Response } from 'express'

/** Why the fallback console refuses to render while an external web app owns the URL. */
const CONSOLE_DISABLED_MESSAGE =
    'Management console disabled: MANAGED_WEB_APP_EXTERNAL=true (an externally managed dev web app is running)'

/**
 * The management console — the API-rendered fallback for `/manage/*`.
 *
 * ── WHY THE PAGES LIVE HERE AND NOT IN A SERVICE ────────────────────────────
 * They `@Render` React views, and the views are front-facing: they sit in the BFF's
 * `views/` with every other page the platform serves. A service renders no UI, so a
 * service holding a view would be a service that knows what a screen looks like —
 * the boundary this split exists to draw.
 *
 * Actions are NOT handled here. Every control on these pages calls one of the BFF's
 * own `console.*` procedures (`ConsoleControlController`), which reach fleet through
 * its typed client — so each action has ONE implementation on each side of the
 * boundary rather than one per visual.
 */
@Controller('manage')
export class PlatformConsoleController {
    constructor(
        private readonly env: EnvService,
        // The client is a `Context.Service` now, so an SSR render — which is not an Effect program —
        // takes the runtime and yields the tag for the one call it makes.
        @Inject(EffectHost) private readonly host: EffectHostShape
    ) {}

    /** The managed web app's state, read through the runtime. */
    private managedWebState() {
        return this.host.run(
            Effect.flatMap(ManagedWebClient, (managedWeb) => managedWeb.state())
        )
    }

    /**
     * The single console URL. SSR-seeds the state; the view keeps it live over oRPC.
     *
     * 404 when an EXTERNAL web app owns this URL: rendering our fallback would show an
     * operator a console whose controls cannot change anything, which is worse than a
     * refusal that says why.
     */
    @Get('web-app')
    @SsrRender(ManagedWebAppView)
    async consolePage(
        @Res({ passthrough: true }) res: Response
    ): Promise<{ state: ManagedWebState }> {
        if (this.env.get('MANAGED_WEB_APP_EXTERNAL')) {
            // A string result is sent as is by the SSR renderer (no view), so the status and the reason are all the caller gets.
            res.status(404)
            // `never`: the renderer's typing only knows view props, but it passes a string through untouched.
            return CONSOLE_DISABLED_MESSAGE as never
        }
        // An SSR render is not an Effect program, so the effect is run once here. The client is
        // Effect-based for the procedures' sake; this is the boundary that needs a value.
        return { state: await this.managedWebState() }
    }

    /** Login screen — public by design; the SSR guard exempts this path. */
    @Get('login')
    @SsrRender(LoginView)
    login(): { redirect: string; error: string | null } {
        return { redirect: '/manage/web-app', error: null }
    }
}
