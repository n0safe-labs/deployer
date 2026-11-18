import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** What a successful `deployer login` stores. */
export type Credentials = {
    readonly apiUrl: string
    /** Bearer token, when the device grant returned one. */
    readonly token?: string
    /** Session cookie, when the grant set one. */
    readonly cookie?: string
    readonly loggedInAt: string
}

/** `$XDG_CONFIG_HOME/deployer/credentials.json`, or `~/.config/...`. */
export function credentialsPath(env: NodeJS.ProcessEnv = process.env): string {
    const base = configDirectory(env)
    return join(base, 'deployer', 'credentials.json')
}

/** `$XDG_CONFIG_HOME/deployer/mesh.json`: the admission a laptop redeemed, for its sidecar to read. */
export function meshProfilePath(env: NodeJS.ProcessEnv = process.env): string {
    return join(configDirectory(env), 'deployer', 'mesh.json')
}

function configDirectory(env: NodeJS.ProcessEnv): string {
    return env.XDG_CONFIG_HOME !== undefined && env.XDG_CONFIG_HOME !== ''
        ? env.XDG_CONFIG_HOME
        : join(homedir(), '.config')
}

export async function readCredentials(
    path = credentialsPath()
): Promise<Credentials | null> {
    try {
        const raw = await readFile(path, 'utf8')
        const parsed = JSON.parse(raw) as Partial<Credentials>
        if (typeof parsed.apiUrl !== 'string') return null
        return {
            apiUrl: parsed.apiUrl,
            token: parsed.token,
            cookie: parsed.cookie,
            loggedInAt:
                typeof parsed.loggedInAt === 'string'
                    ? parsed.loggedInAt
                    : new Date(0).toISOString(),
        }
    } catch {
        return null
    }
}

/** Written 0600 in a 0700 directory: a credential file another user can read is a leaked credential. */
export async function writeCredentials(
    credentials: Credentials,
    path = credentialsPath()
): Promise<void> {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    await writeFile(path, `${JSON.stringify(credentials, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
    })
    await chmod(path, 0o600)
}
