import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
export const Route = {
    name: 'AuthDashboardNodesNodeId',
    params: z.object({
        nodeId: z.string(),
    }),
    // The three tabs are linkable (wave-3 REWORK §2.2). The value stays a
    // string here: a bookmark to one of the four removed tabs must land on its
    // replacement, and `nodeTabFrom` maps it. An enum would reject the URL at
    // the route boundary and render an error instead of the panel.
    search: z.object({
        tab: z.string().optional(),
    }),
}
