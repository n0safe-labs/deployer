import { z } from 'zod'

export const page = true;
export const layout = false;
export const Route = {
    name: 'AuthDashboardSettingsAccessUserId',
    params: z.object({
        userId: z.string(),
    }),
}
