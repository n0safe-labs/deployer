import { expect } from 'vitest'

import '@/test-support/mocks'
import { asComponent, describePageStates, sessionFor } from '@/test-support'

import SettingsAccountPage from './account/page'
import { SettingsNodeView } from './node/node-view'
import { SettingsView } from './settings-view'

const SettingsAccount = asComponent<{ session: unknown }>(SettingsAccountPage)

describePageStates('Settings hub', {
    page: () => <SettingsView />,
    skipLoading:
        'static navigation page: it renders at once; only secondary status lines wait on data',
    skipError:
        'static navigation page: a failed status query must only drop its status line',
    checks: {
        error: (container) => {
            expect(
                container.textContent,
                'a failed integrations query must not be shown as "0 of N connected"'
            ).not.toMatch(/\d+ of \d+ connected/)
            expect(
                container.textContent,
                'a failed readiness query must not be shown as "Strict mode is off"'
            ).not.toMatch(/Strict mode is (on|off)/)
        },
    },
    empty: { action: /open|go to|connect|account/i },
    adminOnly: /this node/i,
})

describePageStates('Settings account', {
    page: () => {
        return <SettingsAccount session={sessionFor('admin').data} />
    },
    // Identity and preference only: the credential lists moved to
    // `account/security` and `account/sessions`, so there is no empty list here.
    empty: { action: /download|delete|save/i },
})

describePageStates('Settings this node', {
    page: () => <SettingsNodeView />,
    empty: { action: /edit|save|test|regenerate/i },
    adminOnly: /edit config|regenerate|test connection/i,
})
