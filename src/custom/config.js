const RuntimeConfig = typeof window !== 'undefined' && window.LampaRuntimeConfig
    ? window.LampaRuntimeConfig
    : {}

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
    get trailersEnabled(){
        return RuntimeConfig.trailersEnabled !== false &&
            !(typeof window !== 'undefined' && window.lampa_settings?.disable_features?.trailers)
    },
    seasonalEventsEnabled: RuntimeConfig.seasonalEventsEnabled === true,
    postPlaybackReactionsEnabled: RuntimeConfig.postPlaybackReactionsEnabled === true,
    cubWatchHistoryEnabled: RuntimeConfig.cubWatchHistoryEnabled !== false,
    contentFilteringEnabled: RuntimeConfig.contentFilteringEnabled === true,
    playbackMetricsEnabled: RuntimeConfig.playbackMetricsEnabled !== false,
    cardMetricsEnabled: RuntimeConfig.cardMetricsEnabled !== false,
    networkMetricsEnabled: RuntimeConfig.networkMetricsEnabled !== false,
    progressiveCardEnabled: RuntimeConfig.progressiveCardEnabled !== false,
    fastStartupEnabled: RuntimeConfig.fastStartupEnabled !== false,
    disableBuiltinAds: RuntimeConfig.builtinAdsEnabled !== true
})

export default CustomConfig
