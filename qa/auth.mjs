/**
 * Resolve a signed Better Auth session cookie for the running dashboard.
 *
 * Order, first that works:
 *   1. QA_COOKIE — the raw `token.signature` (encoded or not) copied from the browser.
 *   2. QA_EMAIL + QA_PASSWORD — real sign-in through the BFF.
 *   3. QA_PLATFORM_SECRET + QA_SESSION_TOKEN — sign the cookie locally.
 *   4. Docker fallback: read the platform secret from the BFF's local sqlite
 *      `node_config` and the newest live session token from the global Postgres.
 *
 * The dashboard's Better Auth cookie is `better-auth.session_token=<token>.<hmac>`
 * where the set-cookie value is URI-encoded. Chrome cannot carry `=` at the end of
 * a cookie value reliably, so the value given to Playwright is encoded again.
 */

import { execFileSync } from 'node:child_process'
import { createHmac } from 'node:crypto'

const BASE = process.env.QA_BASE ?? 'http://web.deployer.localhost'
const SESSION_COOKIE = 'better-auth.session_token'

function sign(token, secret) {
    return createHmac('sha256', secret).update(token).digest('base64')
}

function encodeCookieValue(value) {
    if (value.includes('%')) return value
    return encodeURIComponent(value)
}

function docker(args) {
    return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function platformSecret() {
    if (process.env.QA_PLATFORM_SECRET) return process.env.QA_PLATFORM_SECRET
    const out = docker([
        'exec', process.env.QA_BFF_CONTAINER ?? 'compose-bff-dev', 'bun', '-e',
        'import {Database} from "bun:sqlite"; const db=new Database("/app/data/local.db",{readonly:true}); const r=db.query("select platform_secret from node_config limit 1").get(); process.stdout.write(r.platform_secret)',
    ])
    if (out === '') throw new Error('node_config has no platform_secret')
    return out
}

function newestSessionToken() {
    if (process.env.QA_SESSION_TOKEN) return process.env.QA_SESSION_TOKEN
    const email = process.env.QA_EMAIL ?? 'admin@admin.com'
    const out = docker([
        'exec', process.env.QA_DB_CONTAINER ?? 'compose-global-db',
        'psql', '-U', process.env.QA_DB_USER ?? 'deployer', '-d', process.env.QA_DB_NAME ?? 'deployer',
        '-tAc',
        `select s.token from session s join "user" u on u.id = s.user_id where u.email = '${email.replaceAll("'", "''")}' and s.expires_at > now() order by s.expires_at desc limit 1`,
    ])
    if (out === '') throw new Error(`No live session for ${email}. Sign in once in a browser, or set QA_COOKIE.`)
    return out.split('\n')[0]
}

export async function resolveCookie() {
    if (process.env.QA_COOKIE) {
        const raw = process.env.QA_COOKIE.replace(`${SESSION_COOKIE}=`, '')
        return { name: SESSION_COOKIE, value: encodeCookieValue(raw), source: 'QA_COOKIE' }
    }

    if (process.env.QA_EMAIL && process.env.QA_PASSWORD) {
        const response = await fetch(`${BASE}/api/api/auth/sign-in/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: BASE },
            body: JSON.stringify({ email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD }),
        })
        const header = response.headers.getSetCookie().find((line) => line.startsWith(`${SESSION_COOKIE}=`))
        if (!response.ok || header === undefined) {
            throw new Error(`Sign-in failed (${String(response.status)}). Set QA_COOKIE instead.`)
        }
        const value = header.slice(SESSION_COOKIE.length + 1).split(';')[0]
        return { name: SESSION_COOKIE, value, source: 'QA_EMAIL/QA_PASSWORD' }
    }

    const token = newestSessionToken()
    const secret = platformSecret()
    return { name: SESSION_COOKIE, value: encodeURIComponent(`${token}.${sign(token, secret)}`), source: 'docker (node_config + session table)' }
}
