import { Controller, Get, Header } from '@nestjs/common'

import { renderSetupDonePage, resolveDashboardUrl } from '../setup-done.page'

/**
 * `GET /setup/done` — the page `setup.<host>` serves once onboarding is complete.
 *
 * ── WHY IT IS A PAGE AND NOT A WIZARD STEP ──────────────────────────────────
 * The wizard has finished by the time this renders: the setup app retargeted the ingress,
 * published `ready` and exited. What remains is a hostname that must still answer, and the
 * handover points `setup.<host>` at `${SETUP_API_URL}/setup/done`. The path is therefore a
 * wire fact, spelled once, here.
 *
 * ── ACCESS ──────────────────────────────────────────────────────────────────
 * PUBLIC, and deliberately so: the operator who has just finished setup holds no session, and
 * the page carries no data — only a link. It is a plain Nest route (not an oRPC procedure, so
 * there is no `accessPublic(...)` middleware to attach, exactly like `/openapi.json`); the
 * reason is recorded in `SETUP_DONE_PUBLIC_REASON` and listed in `NON_CONTRACT_ROUTES`.
 */
export const SETUP_DONE_PUBLIC_REASON =
    'the operator who just finished setup has no session yet; the page shows no data, only a link to the dashboard'

@Controller()
export class SetupDoneController {
    @Get('setup/done')
    @Header('content-type', 'text/html; charset=utf-8')
    @Header('cache-control', 'no-store')
    page(): string {
        return renderSetupDonePage(
            resolveDashboardUrl(process.env.DASHBOARD_URL)
        )
    }
}
