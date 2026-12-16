import SecretsPage from '@/domains/settings/secret-screens/secrets-page'
import { PlatformSecretsPanel } from '@/domains/secrets/components/platform-secrets-panel'

export default function SettingsSecretsPage() {
    return (
        <>
            <SecretsPage />
            <PlatformSecretsPanel />
        </>
    )
}
