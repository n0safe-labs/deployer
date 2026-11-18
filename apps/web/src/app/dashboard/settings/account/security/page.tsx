import { AuthDashboardSettingsAccountSecurity } from '@/routes'

import { SecurityView } from './security-view'

/**
 * Settings → Account → Security.
 *
 * Credentials only: email, password, two-factor, passkeys and the step-up
 * confirmation. Devices and API keys live under `../sessions`.
 *
 * `SessionRoute` fetches the session once on the server; the view reads the same
 * cache for the header posture and the cards.
 */
export default AuthDashboardSettingsAccountSecurity.SessionRoute(({ session }) => (
    <SecurityView initialSession={session} />
))
