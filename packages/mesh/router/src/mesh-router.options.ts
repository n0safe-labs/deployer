/** One router: `group -> key -> procedure`. */
export type MeshRouter = Record<string, Record<string, unknown>>

/** What building the routers is validated against, and what the service door is allowed to serve. */
export type MeshRouterBuildOptions = {
    /** The contract every door is validated against. A group named `node` is the node door. */
    readonly contract: unknown
    /**
     * What the LOCAL SERVICE door serves, as `group.key` ids. Omitted, the service door is the full local router (the
     * pre-split behaviour); set, it is exactly that list, so a service on the node cannot reach the admin procedures.
     * The admin door always serves everything.
     */
    readonly serviceProcedures?: readonly string[]
}
