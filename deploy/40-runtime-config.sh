#!/bin/sh

set -eu

runtime_config_path="${LAMPA_RUNTIME_CONFIG_PATH:-/tmp/runtime-config.js}"

as_boolean() {
    case "${1:-}" in
        1|true|TRUE|yes|YES|on|ON) printf 'true' ;;
        *) printf 'false' ;;
    esac
}

cub_telemetry_enabled="$(as_boolean "${LAMPA_CUB_TELEMETRY_ENABLED:-false}")"
cub_achievements_enabled="$(as_boolean "${LAMPA_CUB_ACHIEVEMENTS_ENABLED:-false}")"
if [ "$cub_telemetry_enabled" != true ]; then
    cub_achievements_enabled=false
fi
cub_friends_enabled="$(as_boolean "${LAMPA_CUB_FRIENDS_ENABLED:-false}")"
cub_presence_enabled="$(as_boolean "${LAMPA_CUB_PRESENCE_ENABLED:-false}")"
kinopoisk_enabled="$(as_boolean "${LAMPA_KINOPOISK_ENABLED:-false}")"
external_torrent_audio_enabled="$(as_boolean "${LAMPA_EXTERNAL_TORRENT_AUDIO_ENABLED:-false}")"
player_suspend_on_screensaver_enabled="$(as_boolean "${LAMPA_PLAYER_SUSPEND_ON_SCREENSAVER_ENABLED:-false}")"
builtin_ads_enabled="$(as_boolean "${LAMPA_BUILTIN_ADS_ENABLED:-false}")"
shots_enabled="$(as_boolean "${LAMPA_SHOTS_ENABLED:-false}")"
services_plugins_enabled="$(as_boolean "${LAMPA_SERVICES_PLUGINS_ENABLED:-false}")"
trailers_enabled="$(as_boolean "${LAMPA_TRAILERS_ENABLED:-false}")"
vidaa_4k_enabled="$(as_boolean "${LAMPA_VIDAA_4K_ENABLED:-false}")"
vidaa_buffer_enabled="$(as_boolean "${LAMPA_VIDAA_BUFFER_ENABLED:-false}")"
vidaa_recovery_enabled="$(as_boolean "${LAMPA_VIDAA_RECOVERY_ENABLED:-false}")"
seasonal_events_enabled="$(as_boolean "${LAMPA_SEASONAL_EVENTS_ENABLED:-false}")"
post_playback_reactions_enabled="$(as_boolean "${LAMPA_POST_PLAYBACK_REACTIONS_ENABLED:-false}")"
cub_watch_history_enabled="$(as_boolean "${LAMPA_CUB_WATCH_HISTORY_ENABLED:-true}")"
content_filtering_enabled="$(as_boolean "${LAMPA_CONTENT_FILTERING_ENABLED:-false}")"
playback_metrics_enabled="$(as_boolean "${LAMPA_PLAYBACK_METRICS_ENABLED:-true}")"
card_metrics_enabled="$(as_boolean "${LAMPA_CARD_METRICS_ENABLED:-true}")"
network_metrics_enabled="$(as_boolean "${LAMPA_NETWORK_METRICS_ENABLED:-true}")"
progressive_card_enabled="$(as_boolean "${LAMPA_PROGRESSIVE_CARD_ENABLED:-true}")"
fast_startup_enabled="$(as_boolean "${LAMPA_FAST_STARTUP_ENABLED:-true}")"
# строка-регион: только букв/цифры/дефис, в нижний регистр — защита от поломки JS-вывода
region="$(printf '%s' "${LAMPA_REGION:-auto}" | tr -cd 'a-zA-Z0-9-' | tr 'A-Z' 'a-z')"
if [ -z "$region" ]; then region=auto; fi

{
    printf 'window.LampaRuntimeConfig = Object.freeze({\n'
    printf '    cubTelemetryEnabled: %s,\n' "$cub_telemetry_enabled"
    printf '    cubAchievementsEnabled: %s,\n' "$cub_achievements_enabled"
    printf '    cubFriendsEnabled: %s,\n' "$cub_friends_enabled"
    printf '    cubPresenceEnabled: %s,\n' "$cub_presence_enabled"
    printf '    kinopoiskEnabled: %s,\n' "$kinopoisk_enabled"
    printf '    externalTorrentAudioEnabled: %s,\n' "$external_torrent_audio_enabled"
    printf '    playerSuspendOnScreensaverEnabled: %s,\n' "$player_suspend_on_screensaver_enabled"
    printf '    builtinAdsEnabled: %s,\n' "$builtin_ads_enabled"
    printf '    shotsEnabled: %s,\n' "$shots_enabled"
    printf '    servicesPluginsEnabled: %s,\n' "$services_plugins_enabled"
    printf '    trailersEnabled: %s,\n' "$trailers_enabled"
    printf '    vidaa4kEnabled: %s,\n' "$vidaa_4k_enabled"
    printf '    vidaaBufferEnabled: %s,\n' "$vidaa_buffer_enabled"
    printf '    vidaaRecoveryEnabled: %s,\n' "$vidaa_recovery_enabled"
    printf '    seasonalEventsEnabled: %s,\n' "$seasonal_events_enabled"
    printf '    postPlaybackReactionsEnabled: %s,\n' "$post_playback_reactions_enabled"
    printf '    cubWatchHistoryEnabled: %s,\n' "$cub_watch_history_enabled"
    printf '    contentFilteringEnabled: %s,\n' "$content_filtering_enabled"
    printf '    playbackMetricsEnabled: %s,\n' "$playback_metrics_enabled"
    printf '    cardMetricsEnabled: %s,\n' "$card_metrics_enabled"
    printf '    networkMetricsEnabled: %s,\n' "$network_metrics_enabled"
    printf '    progressiveCardEnabled: %s,\n' "$progressive_card_enabled"
    printf '    fastStartupEnabled: %s,\n' "$fast_startup_enabled"
    printf "    region: '%s'\n" "$region"
    printf '})\n'
} > "$runtime_config_path"
