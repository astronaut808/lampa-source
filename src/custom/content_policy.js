import CustomConfig from './config'

function enabled(){
    return CustomConfig.contentFilteringEnabled
}

function sensitiveContentRestricted(childProfile = false){
    return enabled() || Boolean(childProfile)
}

function adultContentRestricted(childProfile = false, confirmed = false){
    return Boolean(childProfile) || (enabled() && !confirmed)
}

function adultCardRestricted(card, childProfile = false, confirmed = false, adultKeyword){
    if(!card || !adultContentRestricted(childProfile, confirmed)) return false
    let tags = card.keywords && (card.keywords.results || card.keywords.keywords)
    return card.adult === true || card.lampa_adult_original === true || card.softcore === true || Boolean(Array.isArray(tags) && typeof adultKeyword === 'function' && tags.some(key=>key && adultKeyword(key.name)))
}

function dmcaMatch(list, media, id){
    return enabled() && Array.isArray(list) && list.find(item=>item.cat == media && item.id == id)
}

function blocksCard(movie){
    return enabled() && Boolean(movie && (movie.blocked || movie.lgbt))
}

function searchAllowed(query, stopKeys, childProfile = false){
    return !sensitiveContentRestricted(childProfile) || !stopKeys.find(key=>key == query.toLowerCase().trim())
}

function visibleKeywords(tags, adultKeys, lgbtKeys, childProfile = false, adultKeyword){
    if(!sensitiveContentRestricted(childProfile)) return tags

    return tags.filter(key=>!(typeof adultKeyword === 'function' ? adultKeyword(key.name) : adultKeys.find(tag=>tag.indexOf(key.name.toLowerCase()) >= 0)))
        .filter(key=>!lgbtKeys.find(tag=>tag.indexOf(key.name.toLowerCase()) >= 0))
}

export default {
    enabled,
    sensitiveContentRestricted,
    adultContentRestricted,
    adultCardRestricted,
    dmcaMatch,
    blocksCard,
    searchAllowed,
    visibleKeywords
}
