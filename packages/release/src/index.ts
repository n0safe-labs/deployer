/**
 * `@deployer/release` — the signed release manifest, Ed25519 verification and the dual-source
 * image resolver. Framework-free: the CLI provides the environment, filesystem/HTTP and pinned
 * key at composition time. No registry credentials or process env are read here.
 */
export {
    PLATFORM_SERVICE_CATALOG,
    PLATFORM_SERVICE_ROLLOUT,
    platformService,
} from './catalog/services'
export type {
    PlatformService,
    PlatformServiceName,
} from './catalog/services'
export {
    DEFAULT_LOCAL_BUILD_DOCKERFILES,
    PLATFORM_IMAGE_ENV,
    PLATFORM_IMAGE_VERSION_ENV,
    toComposeRelease,
} from './compose/compose'
export type {
    ComposeAction,
    ComposeRelease,
    ComposeReleaseOptions,
} from './compose/compose'
export {
    CliTooOld,
    ImageNotDigestPinned,
    LocalBuildRefused,
    ReleaseChannelStale,
    ReleaseManifestInvalid,
    ReleaseManifestUnavailable,
    ReleaseSignatureInvalid,
    ReleaseSourceMismatch,
} from './errors'
export type { ReleaseError } from './errors'
export {
    PLATFORM_IMAGE_KEYS,
    RELEASE_CHANNELS,
    channelIndexSchema,
    compareSemver,
    deliveryEnvironmentSchema,
    imagePlatformSchema,
    imageRefSchema,
    imageSourceSchema,
    imageVersion,
    isPlatformImageKey,
    manifestProblems,
    parseSemver,
    platformImageKeySchema,
    releaseChannelSchema,
    releaseManifestSchema,
    semverSchema,
    versionInfoSchema,
} from './manifest/manifest'
export type {
    ChannelIndex,
    ChannelRelease,
    DeliveryEnvironment,
    ImagePlatform,
    ImageRef,
    ImageSource,
    ManifestProblem,
    ManifestProblemCode,
    ManifestValidationOptions,
    ParsedSemver,
    PlatformImageKey,
    PlatformImages,
    ReleaseChannel,
    ReleaseManifest,
    ReleaseSignature,
    VersionInfo,
} from './manifest/manifest'
export { ReleaseResolver, buildLocalManifest } from './resolver/resolver'
export type {
    LocalManifestOptions,
    ManifestOrigin,
    ReleaseResolution,
    ReleaseResolutionInput,
    ReleaseResolverIo,
    ReleaseResolverOptions,
    ReleaseResolverShape,
} from './resolver/resolver'
export {
    canonicalJson,
    hashManifest,
    sha256Hex,
    signDetachedSignature,
    signManifestSignature,
    signingBytes,
    verifyChannelIndexSignature,
    verifyManifestSignature,
} from './signature/signature'
export type {
    Ed25519Key,
    SignatureVerification,
    VerifySignatureOptions,
} from './signature/signature'
