import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = true;

export const Route = {
    name: 'SettingsIntegrations',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        github: z.string().optional(),
        gitlab: z.string().optional(),
    }),
}
