import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = false;

export const Route = {
    name: 'SettingsIntegrationsGithubInstallCallback',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        installation_id: z.string().optional(),
        appName: z.string().optional(),
        state: z.string().optional(),
        setup_action: z.string().optional(),
    }),
}
