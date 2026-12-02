import { apiServiceUrl } from '@deployer/env'

import type { NextFunction, Request, RequestHandler, Response } from 'express'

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

function isPlatformHost(host: string): boolean {
    if (host === '' || host === 'localhost' || host === '127.0.0.1') return true
    return PLATFORM_PREFIXES.some((prefix) => host.startsWith(prefix))
}

function runtimeUrl(): string {
    return apiServiceUrl('runtime').replace(/\/+$/, '')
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

function startingPage(serviceName: string | null): string {
    const name = serviceName ?? 'this preview'
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Starting ${escapeHtml(name)}…</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center;
         font: 15px/1.5 ui-sans-serif, system-ui, -apple-system, sans-serif;
         background: #0b0c10; color: #e8eaf0; }
  main { text-align: center; padding: 2rem; max-width: 32rem; }
  .spinner { width: 2.25rem; height: 2.25rem; margin: 0 auto 1.25rem;
             border: 3px solid rgba(255,255,255,.16); border-top-color: #7c9cff;
             border-radius: 50%; animation: spin .9s linear infinite; }
  h1 { font-size: 1.15rem; font-weight: 600; margin: 0 0 .4rem; }
  p { margin: 0; color: #9aa3b2; }
  code { color: #c7d0e0; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
</head>
<body>
<main>
  <div class="spinner" aria-hidden="true"></div>
  <h1>Starting ${escapeHtml(name)}…</h1>
  <p id="status">Waking the preview. This can take a few seconds.</p>
</main>
<script>
(() => {
  const status = document.getElementById('status');
  let waking = false;
  let attempts = 0;
  async function step() {
    attempts += 1;
    try {
      const state = await fetch('/__deployer/preview/state', { cache: 'no-store' }).then((r) => r.json());
      if (state.state === 'awake') {
        status.textContent = 'Ready. Reloading…';
        location.reload();
        return;
      }
      if (state.state === 'sleeping' && !waking && state.deploymentId && state.wakeToken) {
        waking = true;
        const answer = await fetch('/__deployer/preview/wake', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ deploymentId: state.deploymentId, token: state.wakeToken }),
        }).then((r) => r.json()).catch(() => ({}));
        if (answer && answer.accepted === false) {
          status.textContent = answer.message || 'The preview could not be started.';
        }
        setTimeout(() => { waking = false; }, 4000);
      }
      if (state.state === 'starting') {
        status.textContent = 'Starting the new release…';
      }
      if (state.state === 'unknown') {
        status.textContent = 'This preview is not available yet. Retrying…';
      }
    } catch {
      status.textContent = 'Waiting for the platform to answer…';
    }
    if (attempts < 120) setTimeout(step, 2000);
  }
  step();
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
                    res.status(200)
                    res.setHeader('content-type', 'text/html; charset=utf-8')
                    res.send(startingPage(state.serviceName ?? null))
                    return
                }
                // Sleeping, unknown, or the gateway did not answer: the page
                // is still the honest response (it retries and explains).
                res.status(200)
                res.setHeader('content-type', 'text/html; charset=utf-8')
                res.send(startingPage(state.serviceName ?? null))
            })
            .catch(() => {
                res.status(200)
                res.setHeader('content-type', 'text/html; charset=utf-8')
                res.send(startingPage(null))
            })
    }
}
