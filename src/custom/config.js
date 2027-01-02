const RuntimeConfig = typeof window !== 'undefined' && window.LampaRuntimeConfig
    ? window.LampaRuntimeConfig
    : {}

const userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent
const vidaa = /vidaa|odin\//i.test(userAgent) || (/hisense/i.test(userAgent) && !/android|google tv/i.test(userAgent))

const CustomConfig = Object.freeze({
    buildName: 'Astronaut Lampa',
    cubTelemetryEnabled: RuntimeConfig.cubTelemetryEnabled === true,
    cubAchievementsEnabled: RuntimeConfig.cubTelemetryEnabled === true && RuntimeConfig.cubAchievementsEnabled === true,
    cubFriendsEnabled: RuntimeConfig.cubFriendsEnabled === true,
    cubPresenceEnabled: RuntimeConfig.cubPresenceEnabled === true,
    kinopoiskEnabled: RuntimeConfig.kinopoiskEnabled === true,
    externalTorrentAudioEnabled: RuntimeConfig.externalTorrentAudioEnabled === true,
    playerSuspendOnScreensaverEnabled: RuntimeConfig.playerSuspendOnScreensaverEnabled === true,
    builtinAdsEnabled: RuntimeConfig.builtinAdsEnabled === true,
    shotsEnabled: RuntimeConfig.shotsEnabled === true,
    servicesPluginsEnabled: RuntimeConfig.servicesPluginsEnabled === true,
    get trailersEnabled(){
        // opt-in: в сборке больше нет youtube web-движка, трейлеры включают кнопки через Android-intent
        return RuntimeConfig.trailersEnabled === true &&
            !(typeof window !== 'undefined' && window.lampa_settings?.disable_features?.trailers)
    },
    vidaa4kEnabled: RuntimeConfig.vidaa4kEnabled === true && vidaa,
    vidaaBufferEnabled: RuntimeConfig.vidaaBufferEnabled === true,
    vidaaRecoveryEnabled: RuntimeConfig.vidaaRecoveryEnabled === true,
    seasonalEventsEnabled: RuntimeConfig.seasonalEventsEnabled === true,
    postPlaybackReactionsEnabled: RuntimeConfig.postPlaybackReactionsEnabled === true,
    cubWatchHistoryEnabled: RuntimeConfig.cubWatchHistoryEnabled !== false,
    contentFilteringEnabled: RuntimeConfig.contentFilteringEnabled === true,
    playbackMetricsEnabled: RuntimeConfig.playbackMetricsEnabled !== false,
    cardMetricsEnabled: RuntimeConfig.cardMetricsEnabled !== false,
    networkMetricsEnabled: RuntimeConfig.networkMetricsEnabled !== false,
    progressiveCardEnabled: RuntimeConfig.progressiveCardEnabled !== false,
    fastStartupEnabled: RuntimeConfig.fastStartupEnabled !== false,
    region: RuntimeConfig.region || 'auto',
    disableBuiltinAds: RuntimeConfig.builtinAdsEnabled !== true
})

export default CustomConfig
