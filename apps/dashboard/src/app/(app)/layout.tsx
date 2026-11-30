import { AppShell } from '@/components/shell/app-shell'
import { AuthGate } from '@/components/shell/auth-gate'
import { PreferencesProvider } from '@/domains/preferences/provider'

import type { ReactNode } from 'react'

export default function AppLayout({ children }: { children: ReactNode }) {
    return (
        <AuthGate>
            <PreferencesProvider>
                <AppShell>{children}</AppShell>
            </PreferencesProvider>
        </AuthGate>
    )
}
