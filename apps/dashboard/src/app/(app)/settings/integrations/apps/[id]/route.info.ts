import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = false;

export const Route = {
    name: 'SettingsIntegrationsAppsId',
    params: z.object({
        id: z.string(),
    }),
    search: z.looseObject({}),
}
