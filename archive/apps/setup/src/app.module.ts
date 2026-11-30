import { createModuleContext } from '@deployer/nest-effect'

import { EnvModule } from './config/env/env.module'
import { SessionProxyModule } from './modules/session-proxy/session-proxy.module'
import { WizardPageModule } from './modules/wizard-page/wizard-page.module'

/**
 * Root module of the setup UI.
 *
 * Deliberately tiny: this process renders the wizard and forwards `/setup/*` to
 * the orchestrator, which owns the gate, the phase, the stream, the cluster and
 * the handover. It has NO product features, NO auth, NO global database and no
 * Docker socket of its own.
 *
 * ORDER MATTERS. `EnvModule` is first so a malformed environment fails
 * immediately with a readable message, before any module attempts to read a
 * value. The page module owns the SSR views; the proxy module owns the server
 * surface the page calls.
 */
export class SetupAppModule extends createModuleContext({
    imports: [EnvModule, WizardPageModule, SessionProxyModule],
}) {}
