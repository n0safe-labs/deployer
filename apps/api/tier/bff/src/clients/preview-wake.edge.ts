import type { NextFunction, Request, RequestHandler, Response } from 'express'

import { serviceOrigin } from './service-origin'

/**
 * The preview wake page.
 *
 * A sleeping preview's route points at the BFF. This edge recognises the preview
 * host, asks the runtime's public gateway whether the deployment is asleep, and
 * serves a Railway-style "starting" page. The page polls the gateway, asks for
 * the wake once, and reloads when the route has moved to the new container.
 *
 * It runs before any body parser and never touches the console/API host.
 */

const PLATFORM_PREFIXES = ['api.', 'web.', 'setup.', 'docs.', 'traefik.']

function hostOf(req: Request): string {
    const raw = req.headers.host ?? ''
    return raw.trim().toLowerCase().split(':')[0] ?? ''
}

export function isPlatformHost(host: string): boolean {
    if (host === '' || host === 'localhost' || host === '127.0.0.1') return true
    // Internal service names (`bff`, `svc-runtime`, a compose container name)
    // have no dot. They are never preview hosts: a preview is always a full
    // domain or the local `<subdomain>.deployer.localhost` lane. Next's `/api`
    // rewrite proxies to the BFF with `Host: bff`, and intercepting that turned
    // every console session call into the wake page.
    if (!host.includes('.')) return true
    return PLATFORM_PREFIXES.some((prefix) => host.startsWith(prefix))
}

function runtimeUrl(): string {
    return serviceOrigin('runtime').replace(/\/+$/, '')
}

type GatewayState = {
    state?: string
    deploymentId?: string | null
    serviceName?: string | null
    wakeToken?: string | null
}

async function gatewayState(host: string): Promise<GatewayState> {
    const answer = await fetch(
        `${runtimeUrl()}/preview/state?host=${encodeURIComponent(host)}`,
        { headers: { accept: 'application/json' } }
    )
    if (!answer.ok) return {}
    return (await answer.json().catch(() => ({}))) as GatewayState
}

/**
 * The wordmark and tokens mirror `packages/ui/src/dashboard/misc/logo.tsx` and
 * `apps/dashboard/src/app/globals.css`. Keep them in sync when the brand or the
 * console palette changes: this page is served by the BFF, outside React.
 */
function startingPage(serviceName: string | null, host: string): string {
    const name = serviceName ?? 'this preview'
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="color-scheme" content="light dark" />
<title>Starting ${escapeHtml(name)}…</title>
<style>
  :root {
    color-scheme: light dark;
    --background: #e8ebe6;
    --card: #f7f8f5;
    --foreground: #16201d;
    --muted: #56615c;
    --border: #c9cec7;
    --live: #1e6b61;
    --live-soft: #d6e8e4;
    --fault: #c8312a;
    --fault-soft: #f6d9d6;
    --shadow: 0 28px 70px -38px rgba(22, 32, 29, 0.45);
    --grid: rgba(22, 32, 29, 0.035);
    --font-display: "Barlow Condensed", "Arial Narrow", ui-sans-serif, sans-serif;
    --font-body: "Public Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
    --font-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --background: #101816;
      --card: #1a2522;
      --foreground: #e6ebe6;
      --muted: #9aa6a0;
      --border: #2f3e39;
      --live: #4fa596;
      --live-soft: #183530;
      --fault: #e5584f;
      --fault-soft: #3a1b19;
      --shadow: 0 28px 70px -32px rgba(0, 0, 0, 0.7);
      --grid: rgba(230, 235, 230, 0.045);
    }
  }
  * { box-sizing: border-box; }
  html, body { min-height: 100%; }
  body {
    margin: 0;
    min-height: 100dvh;
    display: grid;
    place-items: center;
    padding: 32px 20px;
    background:
      linear-gradient(var(--grid) 1px, transparent 1px),
      linear-gradient(90deg, var(--grid) 1px, transparent 1px),
      var(--background);
    background-size: 48px 48px, 48px 48px, auto;
    color: var(--foreground);
    font-family: var(--font-body);
    font-size: 14px;
    line-height: 1.45;
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
  }
  .shell {
    width: min(460px, 100%);
    display: flex;
    flex-direction: column;
    gap: 22px;
  }
  .brand {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 0 4px;
  }
  .brand svg {
    display: block;
    height: 22px;
    width: auto;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 9px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: color-mix(in srgb, var(--card) 70%, transparent);
    color: var(--muted);
    font-family: var(--font-display);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }
  .badge::before {
    content: "";
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--live);
    box-shadow: 0 0 0 3px var(--live-soft);
  }
  .card {
    position: relative;
    overflow: hidden;
    padding: 30px;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--card);
    box-shadow: var(--shadow);
  }
  .card::after {
    content: "";
    position: absolute;
    inset: 0;
    pointer-events: none;
    border-radius: inherit;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35);
  }
  .eyebrow {
    display: flex;
    align-items: center;
    gap: 9px;
    margin-bottom: 12px;
    color: var(--live);
    font-family: var(--font-display);
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }
  .pulse {
    position: relative;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--live);
  }
  .pulse::after {
    content: "";
    position: absolute;
    inset: -4px;
    border-radius: 50%;
    border: 1px solid var(--live);
    opacity: 0;
    animation: pulse 1.8s ease-out infinite;
  }
  h1 {
    margin: 0 0 8px;
    font-family: var(--font-display);
    font-size: 34px;
    font-weight: 600;
    line-height: 0.98;
    letter-spacing: 0.005em;
  }
  h1 span { color: var(--live); }
  .status {
    min-height: 40px;
    margin: 0;
    color: var(--muted);
    font-size: 14px;
  }
  .progress {
    position: relative;
    height: 3px;
    margin: 22px 0;
    overflow: hidden;
    border-radius: 999px;
    background: var(--border);
  }
  .sweep {
    position: absolute;
    inset-block: 0;
    left: 0;
    width: 42%;
    border-radius: inherit;
    background: linear-gradient(90deg, transparent, var(--live), transparent);
    animation: sweep 1.9s cubic-bezier(0.45, 0, 0.55, 1) infinite;
  }
  .meta {
    display: grid;
    grid-template-columns: 1fr;
    gap: 12px;
    margin: 0;
    padding: 18px 0 0;
    border-top: 1px solid var(--border);
  }
  .meta div {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 18px;
  }
  .meta dt {
    color: var(--muted);
    font-family: var(--font-display);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }
  .meta dd {
    margin: 0;
    min-width: 0;
    text-align: right;
    overflow-wrap: anywhere;
  }
  code {
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--foreground);
  }
  .retry {
    display: none;
    width: 100%;
    margin-top: 20px;
    padding: 10px 14px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--card);
    color: var(--foreground);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  .retry:hover { border-color: var(--live); color: var(--live); }
  .retry:focus-visible {
    outline: 2px solid var(--live);
    outline-offset: 2px;
  }
  .error {
    margin-top: 16px;
    padding: 10px 12px;
    border: 1px solid var(--fault);
    border-radius: 6px;
    background: var(--fault-soft);
    color: var(--fault);
    font-size: 13px;
  }
  .error[hidden] { display: none; }
  footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 7px;
    padding: 0 4px;
    color: var(--muted);
    font-size: 12px;
    text-align: center;
  }
  footer .dot { opacity: 0.5; }
  @keyframes sweep {
    0% { transform: translateX(-110%); }
    100% { transform: translateX(360%); }
  }
  @keyframes pulse {
    0% { transform: scale(0.8); opacity: 0.7; }
    100% { transform: scale(2.4); opacity: 0; }
  }
  @media (max-width: 480px) {
    body { padding: 22px 14px; }
    .card { padding: 24px 20px; }
    h1 { font-size: 29px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .sweep { animation: none; width: 100%; opacity: 0.35; }
    .pulse::after { animation: none; }
  }
</style>
</head>
<body>
<div class="shell">
  <header class="brand">
    <svg viewBox="0 0 523 100" role="img" aria-label="Deployer">
      <g fill="var(--foreground)"><rect x="0" y="0" width="17" height="100"/></g>
      <g stroke="var(--live)"><path d="M17,8.5 H32.5 A15,15 0 0 1 47.5,23.5 V76.5 A15,15 0 0 1 32.5,91.5 H17" fill="none" stroke-width="17" stroke-linecap="butt"/></g>
      <g transform="translate(67 0)"><g fill="none" stroke="var(--foreground)" stroke-width="17" stroke-linejoin="miter" stroke-linecap="butt"><path d="M8.5,0 V100 M8.5,8.5 H56 M8.5,50.0 H50 M8.5,91.5 H56"/></g></g>
      <g transform="translate(134 0)"><g fill="none" stroke="var(--foreground)" stroke-width="17" stroke-linejoin="miter" stroke-linecap="butt"><path d="M8.5,0 V100 M8.5,8.5 H32.5 A15,15 0 0 1 47.5,23.5 V40 A15,15 0 0 1 32.5,55 H8.5"/></g></g>
      <g transform="translate(201 0)"><g fill="none" stroke="var(--foreground)" stroke-width="17" stroke-linejoin="miter" stroke-linecap="butt"><path d="M8.5,0 V100 M8.5,91.5 H54"/></g></g>
      <g transform="translate(266 0)"><g fill="none" stroke="var(--foreground)" stroke-width="17" stroke-linejoin="miter" stroke-linecap="butt"><path d="M23.5,8.5 H32.5 A15,15 0 0 1 47.5,23.5 V76.5 A15,15 0 0 1 32.5,91.5 H23.5 A15,15 0 0 1 8.5,76.5 V23.5 A15,15 0 0 1 23.5,8.5 Z"/></g></g>
      <g transform="translate(333 0)"><polygon fill="var(--foreground)" points="0,0 20,0 28.0,18 36,0 56,0 36.5,52 36.5,100 19.5,100 19.5,52"/></g>
      <g transform="translate(400 0)"><g fill="none" stroke="var(--foreground)" stroke-width="17" stroke-linejoin="miter" stroke-linecap="butt"><path d="M8.5,0 V100 M8.5,8.5 H56 M8.5,50.0 H50 M8.5,91.5 H56"/></g></g>
      <g transform="translate(467 0)"><g fill="none" stroke="var(--foreground)" stroke-width="17" stroke-linejoin="miter" stroke-linecap="butt"><path d="M8.5,0 V100 M8.5,8.5 H32.5 A15,15 0 0 1 47.5,23.5 V40 A15,15 0 0 1 32.5,55 H8.5"/></g><polygon fill="var(--foreground)" points="22.4,51 42.4,51 56,100 36,100"/></g>
    </svg>
    <span class="badge">Preview</span>
  </header>
  <main class="card">
    <div class="eyebrow"><span class="pulse" aria-hidden="true"></span><span id="eyebrow">Starting preview</span></div>
    <h1 id="title">Starting <span>${escapeHtml(name)}</span>…</h1>
    <p class="status" id="status" role="status" aria-live="polite">Waking the preview. This can take a few seconds.</p>
    <div class="progress" aria-hidden="true"><div class="sweep"></div></div>
    <dl class="meta">
      <div><dt>Host</dt><dd><code>${escapeHtml(host)}</code></dd></div>
      <div><dt>Environment</dt><dd>Preview</dd></div>
    </dl>
    <div class="error" id="error" role="alert" hidden></div>
    <button class="retry" id="retry" type="button">Try again</button>
  </main>
  <footer>
    <span>Deployer</span>
    <span class="dot">·</span>
    <span>Preview environments wake on first visit.</span>
  </footer>
</div>
<script>
(() => {
  const status = document.getElementById('status');
  const eyebrow = document.getElementById('eyebrow');
  const error = document.getElementById('error');
  const retry = document.getElementById('retry');
  const title = document.getElementById('title');
  let waking = false;
  let attempts = 0;
  let stopped = false;

  function setStatus(text) {
    if (status.textContent !== text) status.textContent = text;
  }
  function showError(text) {
    error.textContent = text;
    error.hidden = false;
    retry.style.display = 'block';
  }
  function clearError() {
    error.hidden = true;
    retry.style.display = 'none';
  }
  function setEyebrow(text) {
    if (eyebrow.textContent !== text) eyebrow.textContent = text;
  }
  async function wake() {
    const state = await fetch('/__deployer/preview/state', { cache: 'no-store' }).then((r) => r.json());
    if (state.state === 'awake') {
      setEyebrow('Ready');
      setStatus('Ready. Reloading…');
      stopped = true;
      location.reload();
      return;
    }
    if (state.state === 'starting') {
      setEyebrow('Starting release');
      setStatus('The new release is starting. This can take a few seconds.');
    }
    if (state.state === 'unknown') {
      setEyebrow('Waiting');
      setStatus('This preview is not available yet. Retrying…');
    }
    if (state.state === 'sleeping' && state.deploymentId && state.wakeToken && !waking) {
      waking = true;
      setEyebrow('Waking release');
      setStatus('Waking the preview. This can take a few seconds.');
      clearError();
      try {
        const answer = await fetch('/__deployer/preview/wake', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ deploymentId: state.deploymentId, token: state.wakeToken }),
        }).then((r) => r.json()).catch(() => ({}));
        if (answer && answer.accepted === false) {
          showError(answer.message || 'The preview could not be started.');
        }
      } catch {
        showError('The platform did not answer the wake request.');
      }
      setTimeout(() => { waking = false; }, 4000);
    }
  }
  async function step() {
    if (stopped) return;
    attempts += 1;
    try {
      await wake();
    } catch {
      setEyebrow('Waiting');
      setStatus('Waiting for the platform to answer…');
    }
    if (attempts >= 90) {
      setEyebrow('Still starting');
      setStatus('This is taking longer than usual. You can retry or check the console.');
      retry.style.display = 'block';
    }
    if (attempts < 120) setTimeout(step, 2000);
  }
  retry.addEventListener('click', () => {
    attempts = 0;
    stopped = false;
    clearError();
    setEyebrow('Starting preview');
    setStatus('Trying again…');
    void step();
  });
  if (title && !title.textContent.includes('…')) title.textContent += '…';
  void step();
})();
</script>
</body>
</html>`
}
function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
}

/** The page is per-request state: never cache it, never index it. */
function sendStartingPage(
    res: Response,
    serviceName: string | null,
    host: string
): void {
    res.status(200)
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.setHeader('x-robots-tag', 'noindex')
    res.send(startingPage(serviceName, host))
}

export function previewWakePageHandler(): RequestHandler {
    return (req: Request, res: Response, next: NextFunction): void => {
        const host = hostOf(req)
        if (isPlatformHost(host)) {
            next()
            return
        }

        // The page's own calls, handled on the preview host so no CORS or
        // session cookie is involved.
        if (req.path === '/__deployer/preview/state') {
            void gatewayState(host)
                .then((state) => {
                    res.status(200).json(state)
                })
                .catch(() => {
                    res.status(200).json({ state: 'unknown' })
                })
            return
        }
        if (req.path === '/__deployer/preview/wake') {
            const chunks: Buffer[] = []
            req.on('data', (chunk: Buffer) => {
                chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
            })
            req.on('end', () => {
                const body = Buffer.concat(chunks)
                void fetch(`${runtimeUrl()}/preview/wake`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body,
                })
                    .then(async (answer) => {
                        res.status(answer.status)
                        res.setHeader(
                            'content-type',
                            answer.headers.get('content-type') ??
                                'application/json'
                        )
                        res.send(await answer.text())
                    })
                    .catch(() => {
                        res.status(502).json({
                            accepted: false,
                            message:
                                'The runtime gateway could not be reached.',
                        })
                    })
            })
            req.on('error', () => {
                if (!res.headersSent) {
                    res.status(400).json({
                        accepted: false,
                        message: 'The wake request was not read.',
                    })
                }
            })
            return
        }

        void gatewayState(host)
            .then((state) => {
                if (state.state === 'awake') {
                    // The route has not moved yet; a reload will reach the
                    // container on the next ingress poll.
                    sendStartingPage(res, state.serviceName ?? null, host)
                    return
                }
                // Sleeping, unknown, or the gateway did not answer: the page
                // is still the honest response (it retries and explains).
                sendStartingPage(res, state.serviceName ?? null, host)
            })
            .catch(() => {
                sendStartingPage(res, null, host)
            })
    }
}
