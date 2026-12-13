import { SetupApp } from '@/components/setup/wizard/setup-app'
import { SetupShell } from '@/components/shell/setup-shell'

/**
 * The one page. What it shows (host checks, the wizard, the install, "already done") is decided
 * in the browser from the orchestrator's answers, so nothing here is prerendered with a guess.
 */
export const dynamic = 'force-dynamic'

export default function SetupPage() {
    return (
        <SetupShell>
            <SetupApp />
        </SetupShell>
    )
}
