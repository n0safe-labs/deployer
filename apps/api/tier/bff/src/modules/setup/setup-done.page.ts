/**
 * The "setup complete" page, as a plain string.
 *
 * No React SSR, no assets, no scripts: one same-origin document with its CSS inline, so it
 * answers on any hostname the ingress points at it and works with a strict CSP. The palette
 * is the dashboard's shipping-yard one (`apps/dashboard/DESIGN.md`); dark follows
 * `prefers-color-scheme`.
 */

/** Where the dashboard answers when `DASHBOARD_URL` is not set (the compose dev hostname). */
export const DEFAULT_DASHBOARD_URL = 'http://web.deployer.localhost'

/**
 * The link target, from the environment.
 *
 * Only `http:` and `https:` survive: the value is interpolated into an `href`, and a
 * `javascript:` URL there would be script injection from configuration. Anything else (unset,
 * blank, unparseable) falls back to the default rather than rendering a dead link.
 */
export function resolveDashboardUrl(configured: string | undefined): string {
    const candidate = configured?.trim()
    if (candidate === undefined || candidate === '')
        return DEFAULT_DASHBOARD_URL
    try {
        const url = new URL(candidate)
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            return DEFAULT_DASHBOARD_URL
        }
        return url.toString()
    } catch {
        return DEFAULT_DASHBOARD_URL
    }
}

export function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
}

export function renderSetupDonePage(dashboardUrl: string): string {
    const href = escapeHtml(dashboardUrl)
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Setup complete - Deployer</title>
<style>
  :root {
    color-scheme: light dark;
    --concrete: #E8EBE6;
    --paper: #F7F8F5;
    --ink: #16201D;
    --container: #1E6B61;
    --tarp: #5C6762;
  }
  @media (prefers-color-scheme: dark) {
    :root { --concrete: #16201D; --paper: #1D2A26; --ink: #E8EBE6; --container: #4FB3A5; --tarp: #A3ADA8; }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 16px;
    background: var(--concrete);
    color: var(--ink);
    font: 16px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  }
  main {
    width: 100%;
    max-width: 32rem;
    background: var(--paper);
    border: 1px solid var(--tarp);
    border-left: 6px solid var(--container);
    border-radius: 4px;
    padding: 24px;
  }
  h1 { margin: 0 0 8px; font-size: 1.5rem; line-height: 1.25; }
  p { margin: 0 0 16px; }
  .note { color: var(--tarp); font-size: 0.875rem; margin-bottom: 0; }
  a.action {
    display: inline-block;
    padding: 10px 16px;
    border-radius: 4px;
    background: var(--container);
    color: #fff;
    font-weight: 600;
    text-decoration: none;
  }
  @media (prefers-color-scheme: dark) { a.action { color: #16201D; } }
  a.action:hover { filter: brightness(1.1); }
  a:focus-visible { outline: 3px solid var(--ink); outline-offset: 3px; }
  code { font: 0.875em ui-monospace, SFMono-Regular, Menlo, monospace; overflow-wrap: anywhere; }
</style>
</head>
<body>
<main>
  <h1>This node is configured</h1>
  <p>Setup finished and the platform is running. Sign in to the dashboard to create your first project.</p>
  <p><a class="action" href="${href}">Open the dashboard</a></p>
  <p class="note">Dashboard address: <code>${href}</code>. You can close this tab; nothing more is needed here.</p>
</main>
</body>
</html>
`
}
