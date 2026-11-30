/**
 * One header for both renders of `/manage/web-app`: the pre-render fallback in
 * `page.tsx` and the loaded console in `web-app-view.tsx`. Same props, same
 * height — the title must not shift when the console mounts (AUDIT §4.5).
 */
export const WEB_APPLIANCE = {
    eyebrow: 'Deployer · Web Appliance',
    title: 'Managed Web App',
    description:
        'A single console URL for both visuals — Traefik serves this page while the app runs, and the API fallback when it stops.',
} as const
