import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = false;

export const Route = {
    name: 'InboxIncidentsIncidentIdPostmortem',
    params: z.object({
        incidentId: z.string(),
    }),
    search: z.looseObject({}),
}
