/**
 * The preview filesystem and shell of a container. Pure: no React, no clock except where a
 * caller passes `now`. The Files and Terminal tabs both read the same `Fs`, so what you upload
 * in one is visible with `ls` in the other.
 */

export interface FsNode {
    /** Absolute path, no trailing slash ("/" for the root). */
    path: string
    name: string
    kind: 'dir' | 'file'
    size: number
    /** ISO timestamp. */
    modified: string
    /** Ten characters as `ls -l` prints them ("drwxr-xr-x", "-rw-r--r--"). */
    mode: string
    owner: string
    /** Text of a file; absent for a directory and for binary files. */
    content?: string
}

export type Fs = Record<string, FsNode>

export interface ProcessRow {
    pid: number
    user: string
    cpu: number
    mem: number
    command: string
}

// ─── Paths ──────────────────────────────────────────────────────────────────

/** Resolve `target` against `cwd`, folding "." and "..". Always absolute. */
export function resolvePath(target: string, cwd = '/'): string {
    const start = target.startsWith('/') ? [] : cwd.split('/').filter(Boolean)
    for (const part of target.split('/')) {
        if (part === '' || part === '.') continue
        if (part === '..') start.pop()
        else start.push(part)
    }
    return `/${start.join('/')}`
}

export function parentOf(path: string): string {
    if (path === '/') return '/'
    const parts = path.split('/').filter(Boolean)
    parts.pop()
    return `/${parts.join('/')}`
}

export function joinPath(dir: string, name: string): string {
    return dir === '/' ? `/${name}` : `${dir}/${name}`
}

/** Crumbs for a path: "/var/log" -> [{ label: "/", path: "/" }, { label: "var", … }, …]. */
export function pathCrumbs(path: string): { label: string; path: string }[] {
    const crumbs = [{ label: '/', path: '/' }]
    let current = ''
    for (const part of path.split('/').filter(Boolean)) {
        current = `${current}/${part}`
        crumbs.push({ label: part, path: current })
    }
    return crumbs
}

export function listDir(fs: Fs, dir: string): FsNode[] {
    return Object.values(fs).filter((node) => node.path !== '/' && parentOf(node.path) === dir)
}

/** Directories first, then by name: how a file browser lists. */
export function sortEntries(entries: FsNode[]): FsNode[] {
    return [...entries].sort((a, b) =>
        a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1
    )
}

// ─── Mutations (pure: return a new Fs) ──────────────────────────────────────

export function addDir(fs: Fs, dir: string, name: string, now: string): Fs {
    const path = joinPath(dir, name)
    return {
        ...fs,
        [path]: { path, name, kind: 'dir', size: 4096, modified: now, mode: 'drwxr-xr-x', owner: 'root' },
    }
}

export function addFile(fs: Fs, dir: string, name: string, size: number, content: string | undefined, now: string): Fs {
    const path = joinPath(dir, name)
    return {
        ...fs,
        [path]: {
            path,
            name,
            kind: 'file',
            size,
            modified: now,
            mode: '-rw-r--r--',
            owner: 'root',
            ...(content === undefined ? {} : { content }),
        },
    }
}

/** Removes a node and everything under it. */
export function removeTree(fs: Fs, path: string): Fs {
    const next: Fs = {}
    for (const [key, node] of Object.entries(fs)) {
        if (key === path || key.startsWith(`${path}/`)) continue
        next[key] = node
    }
    return next
}

// ─── Seed ───────────────────────────────────────────────────────────────────

export interface Profile {
    /** The container's main command (PID 1). */
    command: string
    /** Other processes the container would be running. */
    workers: string[]
    user: string
    env: Record<string, string>
    appDir: string
}

/** What kind of workload an image looks like, so the preview feels like that workload. */
export function profileFor(image: string | null, name: string): Profile {
    const text = (image ?? '').toLowerCase()
    if (text.includes('postgres')) {
        return {
            command: 'postgres -c config_file=/etc/postgresql/postgresql.conf',
            workers: [
                'postgres: checkpointer',
                'postgres: background writer',
                'postgres: walwriter',
                'postgres: autovacuum launcher',
                'postgres: logical replication launcher',
            ],
            user: 'postgres',
            env: { PGDATA: '/var/lib/postgresql/data', POSTGRES_DB: 'app', LANG: 'en_US.utf8' },
            appDir: '/var/lib/postgresql',
        }
    }
    if (text.includes('nginx') || text.includes('caddy') || text.includes('traefik')) {
        return {
            command: 'nginx -g daemon off;',
            workers: ['nginx: worker process', 'nginx: worker process', 'nginx: cache manager process'],
            user: 'nginx',
            env: { NGINX_VERSION: '1.27.2', NGINX_PORT: '8080' },
            appDir: '/usr/share/nginx',
        }
    }
    if (text.includes('redis') || text.includes('valkey')) {
        return {
            command: 'redis-server *:6379',
            workers: ['redis-rdb-bgsave', 'redis-aof-rewrite'],
            user: 'redis',
            env: { REDIS_VERSION: '7.4.1' },
            appDir: '/data',
        }
    }
    return {
        command: 'node /app/dist/server.js',
        workers: [
            'node /app/dist/worker.js --queue default',
            'node /app/dist/worker.js --queue mail',
            'sh -c node /app/scripts/healthcheck.js',
        ],
        user: 'app',
        env: { NODE_ENV: 'production', PORT: '3000', SERVICE_NAME: name, LOG_LEVEL: 'info' },
        appDir: '/app',
    }
}

const MINUTE = 60_000
const DAY = 86_400_000

export function seedFs(name: string, image: string | null, now: number): Fs {
    const profile = profileFor(image, name)
    const at = (ago: number) => new Date(now - ago).toISOString()
    const fs: Fs = {}
    const dir = (path: string, ago: number, mode = 'drwxr-xr-x', owner = 'root') => {
        fs[path] = {
            path,
            name: path === '/' ? '/' : (path.split('/').pop() as string),
            kind: 'dir',
            size: 4096,
            modified: at(ago),
            mode,
            owner,
        }
    }
    const file = (path: string, content: string, ago: number, mode = '-rw-r--r--', owner = 'root') => {
        fs[path] = {
            path,
            name: path.split('/').pop() as string,
            kind: 'file',
            size: new TextEncoder().encode(content).length,
            modified: at(ago),
            mode,
            owner,
            content,
        }
    }
    const blob = (path: string, size: number, ago: number, mode = '-rwxr-xr-x') => {
        fs[path] = {
            path,
            name: path.split('/').pop() as string,
            kind: 'file',
            size,
            modified: at(ago),
            mode,
            owner: 'root',
        }
    }

    dir('/', 40 * DAY)
    for (const path of ['/bin', '/etc', '/home', '/lib', '/usr', '/var', '/opt']) dir(path, 40 * DAY)
    dir('/root', 3 * DAY, 'drwx------')
    dir('/tmp', 5 * MINUTE, 'drwxrwxrwt')
    dir('/proc', 0, 'dr-xr-xr-x')
    dir('/etc/ssl', 40 * DAY)
    dir('/var/log', 12 * MINUTE)
    dir('/var/lib', 40 * DAY)
    dir('/usr/bin', 40 * DAY)
    dir('/usr/local', 40 * DAY)
    dir('/home/app', 2 * DAY, 'drwxr-x---', profile.user)

    file('/etc/hostname', `${name}\n`, 2 * DAY)
    file(
        '/etc/os-release',
        'PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"\nNAME="Debian GNU/Linux"\nVERSION_ID="12"\nVERSION="12 (bookworm)"\nID=debian\n',
        40 * DAY
    )
    file(
        '/etc/passwd',
        `root:x:0:0:root:/root:/bin/bash\nnobody:x:65534:65534:nobody:/nonexistent:/usr/sbin/nologin\n${profile.user}:x:1000:1000::/home/app:/bin/sh\n`,
        40 * DAY
    )
    file('/etc/resolv.conf', 'nameserver 127.0.0.11\noptions ndots:0\n', 2 * DAY)
    file('/etc/hosts', `127.0.0.1\tlocalhost\n172.18.0.4\t${name}\n`, 2 * DAY)
    blob('/etc/ssl/cert.pem', 218_414, 40 * DAY, '-rw-r--r--')
    blob('/bin/sh', 125_640, 40 * DAY)
    blob('/bin/bash', 1_265_648, 40 * DAY)
    blob('/usr/bin/env', 43_976, 40 * DAY)

    const logs =
        [
            `${new Date(now - 14 * MINUTE).toISOString()} info  listening on 0.0.0.0`,
            `${new Date(now - 13 * MINUTE).toISOString()} info  connected to the database`,
            `${new Date(now - 9 * MINUTE).toISOString()} warn  slow query took 812 ms`,
            `${new Date(now - 4 * MINUTE).toISOString()} info  health check ok`,
        ].join('\n') + '\n'
    file('/var/log/app.log', logs, 4 * MINUTE)
    file('/var/log/dpkg.log', '2024-09-02 08:14:03 status installed ca-certificates 20230311\n', 40 * DAY)
    file('/tmp/ready', 'ok\n', 14 * MINUTE)
    file('/home/app/.profile', 'export PATH="$HOME/.local/bin:$PATH"\n', 2 * DAY, '-rw-r--r--', profile.user)

    if (profile.appDir === '/app') {
        dir('/app', 2 * DAY, 'drwxr-xr-x', profile.user)
        dir('/app/dist', 2 * DAY, 'drwxr-xr-x', profile.user)
        dir('/app/config', 2 * DAY, 'drwxr-xr-x', profile.user)
        dir('/app/scripts', 2 * DAY, 'drwxr-xr-x', profile.user)
        file(
            '/app/package.json',
            JSON.stringify(
                {
                    name,
                    version: '2.14.0',
                    private: true,
                    type: 'module',
                    scripts: { start: 'node dist/server.js' },
                    dependencies: { hono: '^4.6.3', pg: '^8.13.0', zod: '^3.23.8' },
                },
                null,
                2
            ) + '\n',
            2 * DAY,
            '-rw-r--r--',
            profile.user
        )
        file(
            '/app/config/default.json',
            '{\n  "port": 3000,\n  "logLevel": "info",\n  "database": { "poolSize": 10 }\n}\n',
            2 * DAY,
            '-rw-r--r--',
            profile.user
        )
        file(
            '/app/dist/server.js',
            "import { serve } from '@hono/node-server'\nimport { app } from './app.js'\n\nserve({ fetch: app.fetch, port: Number(process.env.PORT ?? 3000) })\nconsole.log('listening on 0.0.0.0')\n",
            2 * DAY,
            '-rw-r--r--',
            profile.user
        )
        file('/app/dist/worker.js', "import { run } from './queue.js'\n\nawait run(process.argv.slice(2))\n", 2 * DAY, '-rw-r--r--', profile.user)
        file('/app/scripts/healthcheck.js', "fetch('http://localhost:3000/health').then((r) => process.exit(r.ok ? 0 : 1))\n", 2 * DAY, '-rw-r--r--', profile.user)
        blob('/app/dist/server.js.map', 48_211, 2 * DAY, '-rw-r--r--')
    } else {
        const root = profile.appDir
        for (let index = 1, path = ''; index <= root.split('/').filter(Boolean).length; index += 1) {
            path = `/${root.split('/').filter(Boolean).slice(0, index).join('/')}`
            if (fs[path] === undefined) dir(path, 20 * DAY, 'drwxr-xr-x', profile.user)
        }
        file(
            joinPath(root, 'README'),
            `Data directory of ${name}.\nChanges here are kept in the container's volume.\n`,
            20 * DAY,
            '-rw-r--r--',
            profile.user
        )
    }
    return fs
}

// ─── Shell ──────────────────────────────────────────────────────────────────

export interface ShellContext {
    fs: Fs
    cwd: string
    env: Record<string, string>
    processes: readonly ProcessRow[]
    user: string
    hostname: string
    now: Date
}

export interface ShellResult {
    output: string
    cwd: string
    clear?: boolean
}

export const SHELL_COMMANDS = ['cat', 'cd', 'clear', 'date', 'echo', 'env', 'help', 'ls', 'ps', 'pwd', 'whoami'] as const

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function pad(value: number): string {
    return String(value).padStart(2, '0')
}

function lsDate(iso: string): string {
    const date = new Date(iso)
    return `${MONTHS[date.getUTCMonth()] ?? ''} ${String(date.getUTCDate()).padStart(2, ' ')} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`
}

/** Split a command line on spaces, keeping quoted text together. Quotes are removed. */
export function tokenize(line: string): string[] {
    const tokens: string[] = []
    let current = ''
    let quote: '"' | "'" | null = null
    let started = false
    for (const char of line) {
        if (quote !== null) {
            if (char === quote) quote = null
            else current += char
        } else if (char === '"' || char === "'") {
            quote = char
            started = true
        } else if (/\s/.test(char)) {
            if (started || current !== '') tokens.push(current)
            current = ''
            started = false
        } else {
            current += char
        }
    }
    if (started || current !== '') tokens.push(current)
    return tokens
}

function expand(token: string, ctx: ShellContext): string {
    return token.replace(/\$(\w+)/g, (_, key: string) => ctx.env[key] ?? '')
}

function formatPs(processes: readonly ProcessRow[]): string {
    const rows = processes.map(
        (p) =>
            `${String(p.pid).padStart(5)} ${p.user.padEnd(9)} ${p.cpu.toFixed(1).padStart(5)} ${p.mem.toFixed(1).padStart(5)} ${p.command}`
    )
    return [`  PID USER       %CPU  %MEM COMMAND`, ...rows].join('\n')
}

export const HELP_TEXT = [
    'Commands available in this preview shell:',
    '  ls [-la] [path]   list a directory',
    '  cd [path]         change directory',
    '  pwd               print the working directory',
    '  cat <file>        print a text file',
    '  echo <text>       print text ($VARIABLE is expanded)',
    '  env               print the environment',
    '  ps                list the processes',
    '  whoami            print the current user',
    '  date              print the date and time',
    '  clear             clear the screen (also Ctrl+L)',
    '  help              show this list',
].join('\n')

/** Runs one command line against the preview filesystem. Never throws. */
export function runCommand(line: string, ctx: ShellContext): ShellResult {
    const trimmed = line.trim()
    const same = (output: string): ShellResult => ({ output, cwd: ctx.cwd })
    if (trimmed === '') return same('')
    const [command, ...rest] = tokenize(trimmed)
    const args = rest.map((token) => expand(token, ctx))
    const flags = args.filter((arg) => arg.startsWith('-') && arg.length > 1)
    const operands = args.filter((arg) => !(arg.startsWith('-') && arg.length > 1))

    switch (command) {
        case 'help':
            return same(HELP_TEXT)
        case 'clear':
            return { output: '', cwd: ctx.cwd, clear: true }
        case 'pwd':
            return same(ctx.cwd)
        case 'whoami':
            return same(ctx.user)
        case 'date':
            return same(ctx.now.toUTCString().replace('GMT', 'UTC'))
        case 'hostname':
            return same(ctx.hostname)
        case 'env':
            return same(
                Object.entries(ctx.env)
                    .map(([key, value]) => `${key}=${value}`)
                    .join('\n')
            )
        case 'echo':
            return same(args.join(' '))
        case 'ps':
            return same(formatPs(ctx.processes))
        case 'cd': {
            const target = resolvePath(operands[0] ?? ctx.env.HOME ?? '/', ctx.cwd)
            const node = ctx.fs[target]
            if (node === undefined) return same(`bash: cd: ${operands[0] ?? ''}: No such file or directory`)
            if (node.kind !== 'dir') return same(`bash: cd: ${operands[0] ?? ''}: Not a directory`)
            return { output: '', cwd: target }
        }
        case 'cat': {
            if (operands.length === 0) return same('')
            const out: string[] = []
            for (const operand of operands) {
                const node = ctx.fs[resolvePath(operand, ctx.cwd)]
                if (node === undefined) out.push(`cat: ${operand}: No such file or directory`)
                else if (node.kind === 'dir') out.push(`cat: ${operand}: Is a directory`)
                else if (node.content === undefined) out.push(`cat: ${operand}: binary file, not shown in the preview`)
                else out.push(node.content.replace(/\n$/, ''))
            }
            return same(out.join('\n'))
        }
        case 'ls': {
            const long = flags.some((flag) => flag.includes('l'))
            const all = flags.some((flag) => flag.includes('a'))
            const target = resolvePath(operands[0] ?? '.', ctx.cwd)
            const node = ctx.fs[target]
            if (node === undefined) return same(`ls: cannot access '${operands[0] ?? ''}': No such file or directory`)
            const entries = node.kind === 'dir' ? sortEntries(listDir(ctx.fs, target)) : [node]
            const shown = entries.filter((entry) => all || !entry.name.startsWith('.'))
            if (!long) return same(shown.map((entry) => (entry.kind === 'dir' ? `${entry.name}/` : entry.name)).join('  '))
            const rows = shown.map(
                (entry) =>
                    `${entry.mode} ${entry.kind === 'dir' ? '2' : '1'} ${entry.owner.padEnd(8)} ${entry.owner.padEnd(8)} ${String(entry.size).padStart(8)} ${lsDate(entry.modified)} ${entry.name}`
            )
            return same([`total ${String(shown.length * 4)}`, ...rows].join('\n'))
        }
        default:
            return same(`bash: ${command ?? ''}: command not found`)
    }
}
