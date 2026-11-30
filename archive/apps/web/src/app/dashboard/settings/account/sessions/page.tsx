import { AuthDashboardSettingsAccountSessions } from '@/routes'

import { SessionsView } from './sessions-view'

/**
 * Settings → Account → Sessions & tokens.
 *
 * The devices that can reach this account, the API keys it minted and the
 * external identities linked to it. Credential changes (password, 2FA,
 * passkeys) live under `../security`.
 */
export default AuthDashboardSettingsAccountSessions.SessionRoute(() => (
    <SessionsView />
))
