package radio.webe.app.auto

import android.content.Context
import android.net.Uri
import android.os.Bundle
import androidx.annotation.DrawableRes
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaConstants
import androidx.media3.session.MediaSession
import radio.webe.app.R
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicReference

@OptIn(UnstableApi::class)
class WeBeAutoCatalog(private val context: Context) {

    sealed class CatalogChildrenResult {
        data class Success(val items: List<MediaItem>) : CatalogChildrenResult()
        data object NetworkError : CatalogChildrenResult()
        data object InvalidParent : CatalogChildrenResult()
    }

    private sealed class FetchOutcome<out T> {
        data class Success<out T>(val value: T) : FetchOutcome<T>()
        data object NetworkFailure : FetchOutcome<Nothing>()
    }

    private data class TimedValue<T>(val value: T, val fetchedAtMs: Long)

    private val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val httpCache by lazy {
        context.getSharedPreferences(PREFS_HTTP_CACHE, Context.MODE_PRIVATE)
    }
    private val cacheLock = Any()

    private var recentEpisodesCache: TimedValue<List<AutoEpisode>>? = null
    private var podcastsCache: TimedValue<List<AutoPodcast>>? = null
    private var schoolsCache: TimedValue<List<AutoSchool>>? = null
    private var liveInfoCache: TimedValue<LiveTrackInfo>? = null

    @Volatile
    private var activeInBandLiveTrack: LiveTrackInfo? = null

    private val podcastEpisodesCache = ConcurrentHashMap<String, TimedValue<List<AutoEpisode>>>()
    private val schoolEpisodesCache = ConcurrentHashMap<String, TimedValue<List<AutoEpisode>>>()
    private val coverCache = ConcurrentHashMap<String, String>()
    private val episodesBySlug = ConcurrentHashMap<String, AutoEpisode>()
    private val browsedEpisodeQueues = ConcurrentHashMap<String, List<AutoEpisode>>()
    private val lastBrowsedEpisodeParentId = AtomicReference<String?>(null)

    fun prewarm() {
        try { fetchLiveTrackInfo() } catch (_: Exception) {}
        try { fetchRecentEpisodes() } catch (_: Exception) {}
        try { fetchPodcasts() } catch (_: Exception) {}
        try { fetchSchools() } catch (_: Exception) {}
    }

    fun isValidBrowsableId(parentId: String): Boolean {
        return when {
            parentId == MEDIA_ID_ROOT ||
                parentId == MEDIA_ID_RECENT_ROOT ||
                parentId == MEDIA_ID_MEDIA3_RECENT_ROOT ||
                parentId == MEDIA_ID_SUGGESTED_ROOT ||
                parentId == MEDIA_ID_TAB_LIVE ||
                parentId == MEDIA_ID_TAB_RECENT ||
                parentId == MEDIA_ID_TAB_PODCASTS ||
                parentId == MEDIA_ID_TAB_SCHOOLS -> true
            parentId.startsWith(PREFIX_PODCAST) -> parentId.length > PREFIX_PODCAST.length
            parentId.startsWith(PREFIX_SCHOOL) -> parentId.length > PREFIX_SCHOOL.length
            else -> false
        }
    }

    fun getCachedLiveTrackInfo(): LiveTrackInfo? = synchronized(cacheLock) { liveInfoCache?.value }

    fun buildRootItem(isRecent: Boolean, isSuggested: Boolean = false): MediaItem {
        val extras = Bundle().apply {
            putInt(
                MediaConstants.EXTRAS_KEY_CONTENT_STYLE_BROWSABLE,
                MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM
            )
            putInt(
                MediaConstants.EXTRAS_KEY_CONTENT_STYLE_PLAYABLE,
                MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM
            )
            putBoolean(MediaConstants.EXTRAS_KEY_SLOT_RESERVATION_SEEK_TO_NEXT, true)
            putBoolean(MediaConstants.EXTRAS_KEY_SLOT_RESERVATION_SEEK_TO_PREV, true)
        }
        val rootMediaId = when {
            isRecent -> MEDIA_ID_RECENT_ROOT
            isSuggested -> MEDIA_ID_SUGGESTED_ROOT
            else -> MEDIA_ID_ROOT
        }
        return MediaItem.Builder()
            .setMediaId(rootMediaId)
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle(APP_DISPLAY_NAME)
                    .setIsBrowsable(true)
                    .setIsPlayable(false)
                    .setMediaType(MediaMetadata.MEDIA_TYPE_FOLDER_MIXED)
                    .setExtras(extras)
                    .build()
            )
            .build()
    }

    fun getChildrenResult(parentId: String): CatalogChildrenResult {
        return when {
            parentId == MEDIA_ID_ROOT -> CatalogChildrenResult.Success(buildRootTabs())
            parentId == MEDIA_ID_RECENT_ROOT || parentId == MEDIA_ID_MEDIA3_RECENT_ROOT ->
                CatalogChildrenResult.Success(listOf(getPlaybackResumptionMediaItemSync()))
            parentId == MEDIA_ID_SUGGESTED_ROOT -> {
                val recent = fetchRecentEpisodes().take(4)
                if (recent.isNotEmpty()) {
                    recordEpisodeQueue(MEDIA_ID_SUGGESTED_ROOT, recent)
                }
                CatalogChildrenResult.Success(
                    listOf(buildLiveMediaItem(getCurrentLiveTrackInfo())) + recent.map { buildEpisodeMediaItem(it) }
                )
            }
            parentId == MEDIA_ID_TAB_LIVE ->
                CatalogChildrenResult.Success(listOf(buildLiveMediaItem(getCurrentLiveTrackInfo())))
            parentId == MEDIA_ID_TAB_RECENT -> when (val outcome = fetchRecentEpisodesOutcome()) {
                is FetchOutcome.Success -> {
                    recordEpisodeQueue(MEDIA_ID_TAB_RECENT, outcome.value)
                    CatalogChildrenResult.Success(outcome.value.map { buildEpisodeMediaItem(it) })
                }
                FetchOutcome.NetworkFailure -> CatalogChildrenResult.NetworkError
            }
            parentId == MEDIA_ID_TAB_PODCASTS -> when (val outcome = fetchPodcastsOutcome()) {
                is FetchOutcome.Success ->
                    CatalogChildrenResult.Success(outcome.value.map { buildPodcastMediaItem(it) })
                FetchOutcome.NetworkFailure -> CatalogChildrenResult.NetworkError
            }
            parentId == MEDIA_ID_TAB_SCHOOLS -> when (val outcome = fetchSchoolsOutcome()) {
                is FetchOutcome.Success ->
                    CatalogChildrenResult.Success(outcome.value.map { buildSchoolMediaItem(it) })
                FetchOutcome.NetworkFailure -> CatalogChildrenResult.NetworkError
            }
            parentId.startsWith(PREFIX_PODCAST) -> {
                val slug = parentId.removePrefix(PREFIX_PODCAST)
                when (val outcome = fetchEpisodesForPodcastOutcome(slug)) {
                    is FetchOutcome.Success -> {
                        recordEpisodeQueue(parentId, outcome.value)
                        CatalogChildrenResult.Success(outcome.value.map { buildEpisodeMediaItem(it) })
                    }
                    FetchOutcome.NetworkFailure -> CatalogChildrenResult.NetworkError
                }
            }
            parentId.startsWith(PREFIX_SCHOOL) -> {
                val slug = parentId.removePrefix(PREFIX_SCHOOL)
                when (val outcome = fetchEpisodesForSchoolOutcome(slug)) {
                    is FetchOutcome.Success -> {
                        recordEpisodeQueue(parentId, outcome.value)
                        CatalogChildrenResult.Success(outcome.value.map { buildEpisodeMediaItem(it) })
                    }
                    FetchOutcome.NetworkFailure -> CatalogChildrenResult.NetworkError
                }
            }
            else -> CatalogChildrenResult.InvalidParent
        }
    }

    fun getChildren(parentId: String): List<MediaItem>? {
        return when (val result = getChildrenResult(parentId)) {
            is CatalogChildrenResult.Success -> result.items
            CatalogChildrenResult.NetworkError -> emptyList()
            CatalogChildrenResult.InvalidParent -> null
        }
    }

    fun getItem(mediaId: String): MediaItem? {
        return when {
            mediaId == MEDIA_ID_ROOT -> buildRootItem(isRecent = false)
            mediaId == MEDIA_ID_RECENT_ROOT || mediaId == MEDIA_ID_MEDIA3_RECENT_ROOT ->
                buildRootItem(isRecent = true)
            mediaId == MEDIA_ID_SUGGESTED_ROOT ->
                buildRootItem(isRecent = false, isSuggested = true)
            mediaId == MEDIA_ID_TAB_LIVE -> buildRootTabs().first { it.mediaId == MEDIA_ID_TAB_LIVE }
            mediaId == MEDIA_ID_TAB_RECENT -> buildRootTabs().first { it.mediaId == MEDIA_ID_TAB_RECENT }
            mediaId == MEDIA_ID_TAB_PODCASTS -> buildRootTabs().first { it.mediaId == MEDIA_ID_TAB_PODCASTS }
            mediaId == MEDIA_ID_TAB_SCHOOLS -> buildRootTabs().first { it.mediaId == MEDIA_ID_TAB_SCHOOLS }
            mediaId == MEDIA_ID_LIVE_WEBE -> buildLiveMediaItem(fetchLiveTrackInfo())
            mediaId.startsWith(PREFIX_PODCAST) -> {
                val slug = mediaId.removePrefix(PREFIX_PODCAST)
                fetchPodcasts().firstOrNull { it.slug == slug }?.let { buildPodcastMediaItem(it) }
            }
            mediaId.startsWith(PREFIX_SCHOOL) -> {
                val slug = mediaId.removePrefix(PREFIX_SCHOOL)
                fetchSchools().firstOrNull { it.slug == slug }?.let { buildSchoolMediaItem(it) }
            }
            mediaId.startsWith(PREFIX_EPISODE) -> {
                val slug = mediaId.removePrefix(PREFIX_EPISODE)
                findOrFetchEpisode(slug)?.let { buildEpisodeMediaItem(it) }
            }
            else -> null
        }
    }

    fun search(rawQuery: String): List<MediaItem> {
        val query = rawQuery.trim()
        val results = ArrayList<MediaItem>()
        val seenIds = HashSet<String>()

        if (query.isEmpty()) {
            val liveItem = buildLiveMediaItem(fetchLiveTrackInfo())
            results.add(liveItem)
            seenIds.add(liveItem.mediaId)
            for (ep in fetchRecentEpisodes().take(15)) {
                val item = buildEpisodeMediaItem(ep)
                if (seenIds.add(item.mediaId)) results.add(item)
            }
            return results
        }

        val lower = query.lowercase()
        if (LIVE_KEYWORDS.any { lower.contains(it) }) {
            val liveItem = buildLiveMediaItem(fetchLiveTrackInfo())
            results.add(liveItem)
            seenIds.add(liveItem.mediaId)
        }

        val encodedQuery = URLEncoder.encode(query, Charsets.UTF_8.name())
        val searchUrl = buildEpisodesUrl(
            pageSize = 20,
            extraFilter = "filters%5Btitle%5D%5B%24containsi%5D=$encodedQuery"
        )
        httpGet(searchUrl)?.let { body ->
            val remoteEpisodes = WeBeAutoParser.parseEpisodesJson(body)
            indexEpisodes(remoteEpisodes)
            for (ep in remoteEpisodes) {
                val item = buildEpisodeMediaItem(ep)
                if (seenIds.add(item.mediaId)) results.add(item)
            }
        }

        for (podcast in fetchPodcasts()) {
            if (podcast.title.lowercase().contains(lower) ||
                podcast.schoolName.lowercase().contains(lower)
            ) {
                val item = buildPodcastMediaItem(podcast)
                if (seenIds.add(item.mediaId)) results.add(item)
            }
        }

        for (school in fetchSchools()) {
            if (results.size >= MAX_SEARCH_RESULTS) break
            if (school.name.lowercase().contains(lower) ||
                school.shortName.lowercase().contains(lower)
            ) {
                val item = buildSchoolMediaItem(school)
                if (seenIds.add(item.mediaId)) results.add(item)
            }
        }

        for (ep in episodesBySlug.values) {
            if (results.size >= MAX_SEARCH_RESULTS) break
            if (ep.title.lowercase().contains(lower) ||
                ep.podcastTitle.lowercase().contains(lower) ||
                ep.schoolName.lowercase().contains(lower)
            ) {
                val item = buildEpisodeMediaItem(ep)
                if (seenIds.add(item.mediaId)) results.add(item)
            }
        }

        return results.take(MAX_SEARCH_RESULTS)
    }

    fun resolveMediaItems(requestedItems: List<MediaItem>): List<MediaItem> {
        val resolved = ArrayList<MediaItem>(requestedItems.size)
        for (item in requestedItems) {
            val searchQuery = item.requestMetadata.searchQuery?.trim().orEmpty()
            if (searchQuery.isNotEmpty()) {
                val matches = search(searchQuery)
                val directPlayable = matches.firstOrNull {
                    it.localConfiguration != null &&
                        !it.mediaId.startsWith(PREFIX_PODCAST) &&
                        !it.mediaId.startsWith(PREFIX_SCHOOL)
                }
                val resolvedMatch = directPlayable ?: run {
                    val container = matches.firstOrNull {
                        it.mediaId.startsWith(PREFIX_PODCAST) || it.mediaId.startsWith(PREFIX_SCHOOL)
                    }
                    when {
                        container?.mediaId?.startsWith(PREFIX_PODCAST) == true -> {
                            val slug = container.mediaId.removePrefix(PREFIX_PODCAST)
                            fetchEpisodesForPodcast(slug).firstOrNull()?.let { buildEpisodeMediaItem(it) }
                        }
                        container?.mediaId?.startsWith(PREFIX_SCHOOL) == true -> {
                            val slug = container.mediaId.removePrefix(PREFIX_SCHOOL)
                            fetchEpisodesForSchool(slug).firstOrNull()?.let { buildEpisodeMediaItem(it) }
                        }
                        else -> null
                    }
                } ?: buildLiveMediaItem(fetchLiveTrackInfo())
                resolved.add(resolvedMatch)
                continue
            }
            if (item.mediaId.isEmpty()) {
                resolved.add(buildLiveMediaItem(fetchLiveTrackInfo()))
                continue
            }

            if (item.localConfiguration != null) {
                resolved.add(item)
                continue
            }

            val byId = getItem(item.mediaId)
            when {
                byId != null && byId.localConfiguration != null -> resolved.add(byId)
                item.mediaId.startsWith(PREFIX_PODCAST) -> {
                    val slug = item.mediaId.removePrefix(PREFIX_PODCAST)
                    fetchEpisodesForPodcast(slug).firstOrNull()?.let {
                        resolved.add(buildEpisodeMediaItem(it))
                    }
                }
                item.mediaId.startsWith(PREFIX_SCHOOL) -> {
                    val slug = item.mediaId.removePrefix(PREFIX_SCHOOL)
                    fetchEpisodesForSchool(slug).firstOrNull()?.let {
                        resolved.add(buildEpisodeMediaItem(it))
                    }
                }
            }
        }
        return resolved
    }

    fun resolvePlayableQueue(
        requestedItems: List<MediaItem>,
        requestedStartIndex: Int,
        requestedStartPositionMs: Long
    ): MediaSession.MediaItemsWithStartPosition {
        if (requestedItems.isEmpty()) {
            return MediaSession.MediaItemsWithStartPosition(
                listOf(buildLiveMediaItem(fetchLiveTrackInfo())),
                0,
                C.TIME_UNSET
            )
        }

        val first = requestedItems.first()
        val searchQuery = first.requestMetadata.searchQuery?.trim().orEmpty()
        if (requestedItems.size == 1 && first.mediaId.isEmpty() && searchQuery.isNotEmpty()) {
            val matches = search(searchQuery)
            val playable = matches.filter { it.localConfiguration != null }
            if (playable.isNotEmpty()) {
                val top = playable.first()
                return MediaSession.MediaItemsWithStartPosition(
                    playable,
                    0,
                    resolveStartPosition(top, requestedStartPositionMs)
                )
            }
            val container = matches.firstOrNull {
                it.mediaId.startsWith(PREFIX_PODCAST) || it.mediaId.startsWith(PREFIX_SCHOOL)
            }
            if (container != null) {
                val containerEpisodes = if (container.mediaId.startsWith(PREFIX_PODCAST)) {
                    fetchEpisodesForPodcast(container.mediaId.removePrefix(PREFIX_PODCAST))
                } else {
                    fetchEpisodesForSchool(container.mediaId.removePrefix(PREFIX_SCHOOL))
                }
                if (containerEpisodes.isNotEmpty()) {
                    recordEpisodeQueue(container.mediaId, containerEpisodes)
                    val queueItems = containerEpisodes.map { buildEpisodeMediaItem(it) }
                    return MediaSession.MediaItemsWithStartPosition(
                        queueItems,
                        0,
                        resolveStartPosition(queueItems.first(), requestedStartPositionMs)
                    )
                }
            }
            return MediaSession.MediaItemsWithStartPosition(
                listOf(buildLiveMediaItem(fetchLiveTrackInfo())),
                0,
                C.TIME_UNSET
            )
        }

        if (requestedItems.size == 1) {
            val single = first
            when {
                single.mediaId == MEDIA_ID_LIVE_WEBE || single.mediaId == MEDIA_ID_TAB_LIVE -> {
                    return MediaSession.MediaItemsWithStartPosition(
                        listOf(buildLiveMediaItem(fetchLiveTrackInfo())),
                        0,
                        C.TIME_UNSET
                    )
                }
                single.mediaId.startsWith(PREFIX_EPISODE) -> {
                    val slug = single.mediaId.removePrefix(PREFIX_EPISODE)
                    val siblingQueue = findSiblingQueueForSlug(slug)
                    if (siblingQueue != null) {
                        val queueItems = siblingQueue.map { buildEpisodeMediaItem(it) }
                        val targetIdx = siblingQueue.indexOfFirst { it.slug == slug }.coerceAtLeast(0)
                        val targetItem = queueItems[targetIdx]
                        return MediaSession.MediaItemsWithStartPosition(
                            queueItems,
                            targetIdx,
                            resolveStartPosition(targetItem, requestedStartPositionMs)
                        )
                    }
                    val episode = findOrFetchEpisode(slug)
                    if (episode != null) {
                        val item = buildEpisodeMediaItem(episode)
                        return MediaSession.MediaItemsWithStartPosition(
                            listOf(item),
                            0,
                            resolveStartPosition(item, requestedStartPositionMs)
                        )
                    }
                }
                single.mediaId.startsWith(PREFIX_PODCAST) -> {
                    val slug = single.mediaId.removePrefix(PREFIX_PODCAST)
                    val episodes = fetchEpisodesForPodcast(slug)
                    if (episodes.isNotEmpty()) {
                        recordEpisodeQueue(single.mediaId, episodes)
                        val queueItems = episodes.map { buildEpisodeMediaItem(it) }
                        return MediaSession.MediaItemsWithStartPosition(
                            queueItems,
                            0,
                            resolveStartPosition(queueItems.first(), requestedStartPositionMs)
                        )
                    }
                }
                single.mediaId.startsWith(PREFIX_SCHOOL) -> {
                    val slug = single.mediaId.removePrefix(PREFIX_SCHOOL)
                    val episodes = fetchEpisodesForSchool(slug)
                    if (episodes.isNotEmpty()) {
                        recordEpisodeQueue(single.mediaId, episodes)
                        val queueItems = episodes.map { buildEpisodeMediaItem(it) }
                        return MediaSession.MediaItemsWithStartPosition(
                            queueItems,
                            0,
                            resolveStartPosition(queueItems.first(), requestedStartPositionMs)
                        )
                    }
                }
            }
        }

        val resolvedList = resolveMediaItems(requestedItems)
        if (resolvedList.isEmpty()) {
            return MediaSession.MediaItemsWithStartPosition(
                listOf(buildLiveMediaItem(fetchLiveTrackInfo())),
                0,
                C.TIME_UNSET
            )
        }
        val safeIndex = requestedStartIndex.coerceIn(0, resolvedList.lastIndex)
        val targetItem = resolvedList[safeIndex]
        return MediaSession.MediaItemsWithStartPosition(
            resolvedList,
            safeIndex,
            resolveStartPosition(targetItem, requestedStartPositionMs)
        )
    }

    fun fetchLiveTrackInfo(forceRefresh: Boolean = false): LiveTrackInfo? {
        val now = System.currentTimeMillis()
        synchronized(cacheLock) {
            val cached = liveInfoCache
            if (!forceRefresh && cached != null && now - cached.fetchedAtMs < LIVE_CACHE_TTL_MS) {
                return cached.value
            }
        }

        val body = httpGet(WeBeAutoParser.ICECAST_STATUS_URL) ?: return synchronized(cacheLock) {
            liveInfoCache?.value
        }
        val parsed = try {
            WeBeAutoParser.parseIcecastStatusJson(body)
        } catch (_: Exception) {
            null
        } ?: return synchronized(cacheLock) { liveInfoCache?.value }

        val enriched = parsed.copy(coverUrl = cachedCoverFor(parsed.artist, parsed.title))
        synchronized(cacheLock) {
            liveInfoCache = TimedValue(enriched, System.currentTimeMillis())
        }
        return enriched
    }

    fun clearActiveInBandLiveTrack() {
        synchronized(cacheLock) {
            activeInBandLiveTrack = null
        }
    }

    fun getCurrentLiveTrackInfo(): LiveTrackInfo? {
        return activeInBandLiveTrack ?: fetchLiveTrackInfo()
    }

    fun buildLiveTrackInfoFromIcyTitle(rawTitle: String, listeners: Int = 0): LiveTrackInfo? {
        val parsed = WeBeAutoParser.parseIcyStreamTitle(rawTitle, listeners) ?: return null
        val enriched = parsed.copy(coverUrl = cachedCoverFor(parsed.artist, parsed.title))
        synchronized(cacheLock) {
            activeInBandLiveTrack = enriched
            liveInfoCache = TimedValue(enriched, System.currentTimeMillis())
        }
        return enriched
    }

    /**
     * Enriches a live track with iTunes artwork off the blocking browse path.
     * Updates the in-memory cache only when the enriched track is still current.
     */
    fun enrichLiveTrackInfo(liveInfo: LiveTrackInfo): LiveTrackInfo {
        val existingCover = liveInfo.coverUrl ?: cachedCoverFor(liveInfo.artist, liveInfo.title)
        if (existingCover != null) {
            return liveInfo.copy(coverUrl = existingCover)
        }
        if (liveInfo.artist.isEmpty() && liveInfo.title.isEmpty()) {
            return liveInfo
        }
        val coverUrl = fetchItunesCoverUrl(liveInfo.artist, liveInfo.title)
        val enriched = liveInfo.copy(coverUrl = coverUrl)
        synchronized(cacheLock) {
            val active = activeInBandLiveTrack
            if (active != null && active.title == liveInfo.title && active.artist == liveInfo.artist) {
                activeInBandLiveTrack = enriched
            }
            val cached = liveInfoCache?.value
            if (cached == null || (cached.title == liveInfo.title && cached.artist == liveInfo.artist)) {
                liveInfoCache = TimedValue(enriched, System.currentTimeMillis())
            }
        }
        return enriched
    }

    /**
     * Silently pre-warms iTunes artwork cache from status-json.xsl for the upcoming track
     * without overwriting currently displayed in-band playback metadata.
     */
    fun prefetchCoverForLiveStatus() {
        val body = httpGet(WeBeAutoParser.ICECAST_STATUS_URL) ?: return
        val parsed = try {
            WeBeAutoParser.parseIcecastStatusJson(body)
        } catch (_: Exception) {
            null
        } ?: return
        if (parsed.artist.isNotEmpty() || parsed.title.isNotEmpty()) {
            fetchItunesCoverUrl(parsed.artist, parsed.title)
        }
    }

    fun buildLiveMediaMetadata(liveInfo: LiveTrackInfo?): MediaMetadata {
        val hasTrack = liveInfo != null && liveInfo.title.isNotEmpty()
        val displayTitle = if (hasTrack) liveInfo!!.title else LIVE_FALLBACK_TITLE
        val displayArtist = if (hasTrack && liveInfo!!.artist.isNotEmpty()) {
            liveInfo.artist
        } else {
            APP_DISPLAY_NAME
        }
        val displayAlbum = if (hasTrack && liveInfo!!.album.isNotEmpty()) {
            liveInfo.album
        } else {
            LIVE_FALLBACK_SUBTITLE
        }
        val artworkUri = WeBeArtworkContentProvider.buildArtworkUri(context, liveInfo?.coverUrl)

        return MediaMetadata.Builder()
            .setTitle(displayTitle)
            .setArtist(displayArtist)
            .setAlbumTitle(displayAlbum)
            .setSubtitle(displayArtist)
            .setStation(APP_DISPLAY_NAME)
            .setArtworkUri(artworkUri)
            .setIsBrowsable(false)
            .setIsPlayable(true)
            .setMediaType(MediaMetadata.MEDIA_TYPE_RADIO_STATION)
            .build()
    }

    fun buildLiveMediaItem(liveInfo: LiveTrackInfo? = null): MediaItem {
        val effectiveInfo = liveInfo ?: synchronized(cacheLock) { liveInfoCache?.value }
        return MediaItem.Builder()
            .setMediaId(MEDIA_ID_LIVE_WEBE)
            .setUri(WeBeAutoParser.LIVE_STREAM_URL)
            .setMediaMetadata(buildLiveMediaMetadata(effectiveInfo))
            .build()
    }

    fun saveLastPlayed(
        item: MediaItem,
        remoteArtworkUrl: String?,
        positionMs: Long,
        durationMs: Long
    ) {
        val mediaId = item.mediaId
        if (mediaId.isEmpty()) return

        val meta = item.mediaMetadata
        val editor = prefs.edit()
            .putString(KEY_LAST_MEDIA_ID, mediaId)
            .putString(KEY_LAST_URI, item.localConfiguration?.uri?.toString().orEmpty())
            .putString(KEY_LAST_TITLE, meta.title?.toString().orEmpty())
            .putString(KEY_LAST_ARTIST, meta.artist?.toString().orEmpty())
            .putString(KEY_LAST_ALBUM, meta.albumTitle?.toString().orEmpty())
            .putString(KEY_LAST_ARTWORK_REMOTE, remoteArtworkUrl.orEmpty())

        if (mediaId.startsWith(PREFIX_EPISODE)) {
            val slug = mediaId.removePrefix(PREFIX_EPISODE)
            writeEpisodePosition(editor, slug, positionMs, durationMs)
        }
        editor.apply()
    }

    fun saveEpisodePosition(slug: String, positionMs: Long, durationMs: Long) {
        if (slug.isEmpty()) return
        val editor = prefs.edit()
        writeEpisodePosition(editor, slug, positionMs, durationMs)
        editor.apply()
    }

    fun getEpisodeResumePositionMs(slug: String): Long {
        if (slug.isEmpty()) return C.TIME_UNSET
        val saved = prefs.getLong("$KEY_EP_POS_PREFIX$slug", -1L)
        return if (saved > 0L) saved else C.TIME_UNSET
    }

    fun getPlaybackResumptionItems(): MediaSession.MediaItemsWithStartPosition {
        val item = getPlaybackResumptionMediaItemSync()
        if (item.mediaId == MEDIA_ID_LIVE_WEBE) {
            return MediaSession.MediaItemsWithStartPosition(listOf(item), 0, C.TIME_UNSET)
        }
        val slug = item.mediaId.removePrefix(PREFIX_EPISODE)
        val resumeMs = getEpisodeResumePositionMs(slug)
        return MediaSession.MediaItemsWithStartPosition(listOf(item), 0, resumeMs)
    }

    fun getRemoteArtworkUrlForMediaId(mediaId: String): String? {
        return when {
            mediaId == MEDIA_ID_LIVE_WEBE -> synchronized(cacheLock) { liveInfoCache?.value?.coverUrl }
            mediaId.startsWith(PREFIX_EPISODE) -> {
                val slug = mediaId.removePrefix(PREFIX_EPISODE)
                episodesBySlug[slug]?.artworkUrl
            }
            else -> null
        }
    }

    private fun getPlaybackResumptionMediaItemSync(): MediaItem {
        val lastId = prefs.getString(KEY_LAST_MEDIA_ID, null)
        if (lastId == null || lastId == MEDIA_ID_LIVE_WEBE) {
            return buildLiveMediaItem(fetchLiveTrackInfo())
        }

        if (lastId.startsWith(PREFIX_EPISODE)) {
            val slug = lastId.removePrefix(PREFIX_EPISODE)
            findOrFetchEpisode(slug)?.let { return buildEpisodeMediaItem(it) }

            val lastUri = prefs.getString(KEY_LAST_URI, null)
            val lastTitle = prefs.getString(KEY_LAST_TITLE, null)
            if (!lastUri.isNullOrEmpty() && !lastTitle.isNullOrEmpty()) {
                val remoteArtwork = prefs.getString(KEY_LAST_ARTWORK_REMOTE, null)
                val artworkUri = WeBeArtworkContentProvider.buildArtworkUri(context, remoteArtwork)
                val metadata = MediaMetadata.Builder()
                    .setTitle(lastTitle)
                    .setArtist(prefs.getString(KEY_LAST_ARTIST, APP_DISPLAY_NAME))
                    .setAlbumTitle(prefs.getString(KEY_LAST_ALBUM, APP_DISPLAY_NAME))
                    .setArtworkUri(artworkUri)
                    .setIsBrowsable(false)
                    .setIsPlayable(true)
                    .setMediaType(MediaMetadata.MEDIA_TYPE_PODCAST_EPISODE)
                    .build()
                return MediaItem.Builder()
                    .setMediaId(lastId)
                    .setUri(lastUri)
                    .setMediaMetadata(metadata)
                    .build()
            }
        }

        return buildLiveMediaItem(fetchLiveTrackInfo())
    }

    private fun resolveStartPosition(item: MediaItem, requestedStartPositionMs: Long): Long {
        if (requestedStartPositionMs != C.TIME_UNSET && requestedStartPositionMs > 0L) {
            return requestedStartPositionMs
        }
        if (item.mediaId == MEDIA_ID_LIVE_WEBE) {
            return C.TIME_UNSET
        }
        if (item.mediaId.startsWith(PREFIX_EPISODE)) {
            return getEpisodeResumePositionMs(item.mediaId.removePrefix(PREFIX_EPISODE))
        }
        return C.TIME_UNSET
    }

    private fun writeEpisodePosition(
        editor: android.content.SharedPreferences.Editor,
        slug: String,
        positionMs: Long,
        durationMs: Long
    ) {
        val posKey = "$KEY_EP_POS_PREFIX$slug"
        val durKey = "$KEY_EP_DUR_PREFIX$slug"
        val doneKey = "$KEY_EP_DONE_PREFIX$slug"

        if (durationMs > 0L) {
            editor.putLong(durKey, durationMs)
        }
        if (durationMs > 0L && durationMs - positionMs <= COMPLETED_THRESHOLD_MS) {
            editor.remove(posKey)
            editor.putBoolean(doneKey, true)
        } else if (positionMs >= MIN_RESUME_SAVE_MS) {
            editor.putLong(posKey, positionMs)
            editor.putBoolean(doneKey, false)
        }
    }

    private fun buildRootTabs(): List<MediaItem> {
        return listOf(
            buildTabItem(
                mediaId = MEDIA_ID_TAB_LIVE,
                title = "Diretta",
                iconRes = R.drawable.ic_auto_radio,
                mediaType = MediaMetadata.MEDIA_TYPE_FOLDER_RADIO_STATIONS,
                childrenPlayableStyle = MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM,
                childrenBrowsableStyle = MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM
            ),
            buildTabItem(
                mediaId = MEDIA_ID_TAB_RECENT,
                title = "Novità",
                iconRes = R.drawable.ic_auto_recent,
                mediaType = MediaMetadata.MEDIA_TYPE_FOLDER_PODCASTS,
                childrenPlayableStyle = MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM,
                childrenBrowsableStyle = MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM
            ),
            buildTabItem(
                mediaId = MEDIA_ID_TAB_PODCASTS,
                title = "Podcast",
                iconRes = R.drawable.ic_auto_podcasts,
                mediaType = MediaMetadata.MEDIA_TYPE_FOLDER_PODCASTS,
                childrenPlayableStyle = MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM,
                childrenBrowsableStyle = MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_GRID_ITEM
            ),
            buildTabItem(
                mediaId = MEDIA_ID_TAB_SCHOOLS,
                title = "Scuole",
                iconRes = R.drawable.ic_auto_schools,
                mediaType = MediaMetadata.MEDIA_TYPE_FOLDER_MIXED,
                childrenPlayableStyle = MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM,
                childrenBrowsableStyle = MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM
            )
        )
    }

    private fun buildTabItem(
        mediaId: String,
        title: String,
        @DrawableRes iconRes: Int,
        mediaType: Int,
        childrenPlayableStyle: Int,
        childrenBrowsableStyle: Int
    ): MediaItem {
        val extras = Bundle().apply {
            putInt(MediaConstants.EXTRAS_KEY_CONTENT_STYLE_BROWSABLE, childrenBrowsableStyle)
            putInt(MediaConstants.EXTRAS_KEY_CONTENT_STYLE_PLAYABLE, childrenPlayableStyle)
        }
        return MediaItem.Builder()
            .setMediaId(mediaId)
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle(title)
                    .setArtworkUri(WeBeArtworkContentProvider.resourceUri(context, iconRes))
                    .setIsBrowsable(true)
                    .setIsPlayable(false)
                    .setMediaType(mediaType)
                    .setExtras(extras)
                    .build()
            )
            .build()
    }

    private fun buildPodcastMediaItem(podcast: AutoPodcast): MediaItem {
        val extras = Bundle().apply {
            putInt(
                MediaConstants.EXTRAS_KEY_CONTENT_STYLE_PLAYABLE,
                MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM
            )
        }
        val subtitle = podcast.schoolName.ifEmpty {
            podcast.description.replace('\n', ' ').trim().take(80)
        }
        return MediaItem.Builder()
            .setMediaId("$PREFIX_PODCAST${podcast.slug}")
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle(podcast.title)
                    .setSubtitle(subtitle)
                    .setDescription(podcast.description)
                    .setArtworkUri(WeBeArtworkContentProvider.buildArtworkUri(context, podcast.artworkUrl))
                    .setIsBrowsable(true)
                    .setIsPlayable(false)
                    .setMediaType(MediaMetadata.MEDIA_TYPE_PODCAST)
                    .setExtras(extras)
                    .build()
            )
            .build()
    }

    private fun buildSchoolMediaItem(school: AutoSchool): MediaItem {
        val extras = Bundle().apply {
            putInt(
                MediaConstants.EXTRAS_KEY_CONTENT_STYLE_PLAYABLE,
                MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM
            )
        }
        return MediaItem.Builder()
            .setMediaId("$PREFIX_SCHOOL${school.slug}")
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle(school.shortName)
                    .setSubtitle(if (school.name != school.shortName) school.name else "")
                    .setArtworkUri(WeBeArtworkContentProvider.buildArtworkUri(context, school.artworkUrl))
                    .setIsBrowsable(true)
                    .setIsPlayable(false)
                    .setMediaType(MediaMetadata.MEDIA_TYPE_FOLDER_PODCASTS)
                    .setExtras(extras)
                    .build()
            )
            .build()
    }

    private fun buildEpisodeMediaItem(episode: AutoEpisode): MediaItem {
        val artistLine = when {
            episode.schoolName.isNotEmpty() && episode.podcastTitle.isNotEmpty() ->
                "${episode.podcastTitle} · ${episode.schoolName}"
            episode.podcastTitle.isNotEmpty() -> episode.podcastTitle
            episode.schoolName.isNotEmpty() -> episode.schoolName
            else -> APP_DISPLAY_NAME
        }

        val extras = Bundle()
        val isDone = prefs.getBoolean("$KEY_EP_DONE_PREFIX${episode.slug}", false)
        val savedPos = prefs.getLong("$KEY_EP_POS_PREFIX${episode.slug}", -1L)
        val savedDur = prefs.getLong("$KEY_EP_DUR_PREFIX${episode.slug}", -1L)

        when {
            isDone -> {
                extras.putInt(
                    MediaConstants.EXTRAS_KEY_COMPLETION_STATUS,
                    MediaConstants.EXTRAS_VALUE_COMPLETION_STATUS_FULLY_PLAYED
                )
                extras.putDouble(MediaConstants.EXTRAS_KEY_COMPLETION_PERCENTAGE, 1.0)
            }
            savedPos > 0L -> {
                extras.putInt(
                    MediaConstants.EXTRAS_KEY_COMPLETION_STATUS,
                    MediaConstants.EXTRAS_VALUE_COMPLETION_STATUS_PARTIALLY_PLAYED
                )
                if (savedDur > 0L) {
                    val pct = (savedPos.toDouble() / savedDur.toDouble()).coerceIn(0.01, 0.99)
                    extras.putDouble(MediaConstants.EXTRAS_KEY_COMPLETION_PERCENTAGE, pct)
                }
            }
            else -> {
                extras.putInt(
                    MediaConstants.EXTRAS_KEY_COMPLETION_STATUS,
                    MediaConstants.EXTRAS_VALUE_COMPLETION_STATUS_NOT_PLAYED
                )
            }
        }

        val metadataBuilder = MediaMetadata.Builder()
            .setTitle(episode.title)
            .setArtist(artistLine)
            .setAlbumTitle(episode.podcastTitle.ifEmpty { APP_DISPLAY_NAME })
            .setSubtitle(episode.date.ifEmpty { episode.schoolName })
            .setDescription(episode.description)
            .setArtworkUri(WeBeArtworkContentProvider.buildArtworkUri(context, episode.artworkUrl))
            .setIsBrowsable(false)
            .setIsPlayable(true)
            .setMediaType(MediaMetadata.MEDIA_TYPE_PODCAST_EPISODE)
            .setExtras(extras)

        return MediaItem.Builder()
            .setMediaId("$PREFIX_EPISODE${episode.slug}")
            .setUri(episode.audioUrl)
            .setMediaMetadata(metadataBuilder.build())
            .build()
    }

    private fun fetchRecentEpisodes(): List<AutoEpisode> {
        return when (val outcome = fetchRecentEpisodesOutcome()) {
            is FetchOutcome.Success -> outcome.value
            FetchOutcome.NetworkFailure -> emptyList()
        }
    }

    private fun fetchRecentEpisodesOutcome(): FetchOutcome<List<AutoEpisode>> {
        val now = System.currentTimeMillis()
        val cachedFallback = synchronized(cacheLock) {
            val cached = recentEpisodesCache
            if (cached != null && now - cached.fetchedAtMs < CATALOG_CACHE_TTL_MS) {
                return FetchOutcome.Success(cached.value)
            }
            cached?.value
        }
        val body = httpGet(buildEpisodesUrl(pageSize = 30)) ?: return cachedFallback?.let {
            FetchOutcome.Success(it)
        } ?: FetchOutcome.NetworkFailure
        val parsed = try {
            WeBeAutoParser.parseEpisodesJson(body)
        } catch (_: Exception) {
            return cachedFallback?.let { FetchOutcome.Success(it) } ?: FetchOutcome.NetworkFailure
        }
        indexEpisodes(parsed)
        synchronized(cacheLock) {
            recentEpisodesCache = TimedValue(parsed, System.currentTimeMillis())
        }
        return FetchOutcome.Success(parsed)
    }

    private fun fetchPodcasts(): List<AutoPodcast> {
        return when (val outcome = fetchPodcastsOutcome()) {
            is FetchOutcome.Success -> outcome.value
            FetchOutcome.NetworkFailure -> emptyList()
        }
    }

    private fun fetchPodcastsOutcome(): FetchOutcome<List<AutoPodcast>> {
        val now = System.currentTimeMillis()
        val cachedFallback = synchronized(cacheLock) {
            val cached = podcastsCache
            if (cached != null && now - cached.fetchedAtMs < CATALOG_CACHE_TTL_MS) {
                return FetchOutcome.Success(cached.value)
            }
            cached?.value
        }
        val url = "${WeBeAutoParser.DEFAULT_STRAPI_BASE_URL}/api/podcasts" +
            "?pagination%5Bpage%5D=1&pagination%5BpageSize%5D=50&sort%5B0%5D=date%3Adesc" +
            "&fields%5B0%5D=title&fields%5B1%5D=slug&fields%5B2%5D=description&fields%5B3%5D=date" +
            "&populate%5Bcover%5D%5Bfields%5D%5B0%5D=url" +
            "&populate%5Bschools%5D%5Bfields%5D%5B0%5D=name&populate%5Bschools%5D%5Bfields%5D%5B1%5D=short_name" +
            "&populate%5Bepisodes%5D%5Bfields%5D%5B0%5D=date" +
            "&populate%5Bepisodes%5D%5Bfilters%5D%5Baudio%5D%5Bid%5D%5B%24notNull%5D=true" +
            "&filters%5Bepisodes%5D%5Baudio%5D%5Bid%5D%5B%24notNull%5D=true"
        val body = httpGet(url) ?: return cachedFallback?.let {
            FetchOutcome.Success(it)
        } ?: FetchOutcome.NetworkFailure
        val parsed = try {
            WeBeAutoParser.parsePodcastsJson(body)
        } catch (_: Exception) {
            return cachedFallback?.let { FetchOutcome.Success(it) } ?: FetchOutcome.NetworkFailure
        }
        synchronized(cacheLock) {
            podcastsCache = TimedValue(parsed, System.currentTimeMillis())
        }
        return FetchOutcome.Success(parsed)
    }

    private fun fetchSchools(): List<AutoSchool> {
        return when (val outcome = fetchSchoolsOutcome()) {
            is FetchOutcome.Success -> outcome.value
            FetchOutcome.NetworkFailure -> emptyList()
        }
    }

    private fun fetchSchoolsOutcome(): FetchOutcome<List<AutoSchool>> {
        val now = System.currentTimeMillis()
        val cachedFallback = synchronized(cacheLock) {
            val cached = schoolsCache
            if (cached != null && now - cached.fetchedAtMs < CATALOG_CACHE_TTL_MS) {
                return FetchOutcome.Success(cached.value)
            }
            cached?.value
        }
        val url = "${WeBeAutoParser.DEFAULT_STRAPI_BASE_URL}/api/schools" +
            "?pagination%5Bpage%5D=1&pagination%5BpageSize%5D=50&sort%5B0%5D=sort_order%3Aasc" +
            "&fields%5B0%5D=name&fields%5B1%5D=short_name&fields%5B2%5D=slug&fields%5B3%5D=sort_order" +
            "&populate%5Bepisodes%5D%5Bfields%5D%5B0%5D=date" +
            "&populate%5Bepisodes%5D%5Bfilters%5D%5Baudio%5D%5Bid%5D%5B%24notNull%5D=true" +
            "&populate%5Bepisodes%5D%5Bsort%5D%5B0%5D=date%3Adesc" +
            "&populate%5Blogo%5D%5Bfields%5D%5B0%5D=url" +
            "&filters%5Bepisodes%5D%5Baudio%5D%5Bid%5D%5B%24notNull%5D=true"
        val body = httpGet(url) ?: return cachedFallback?.let {
            FetchOutcome.Success(it)
        } ?: FetchOutcome.NetworkFailure
        val parsed = try {
            WeBeAutoParser.parseSchoolsJson(body)
        } catch (_: Exception) {
            return cachedFallback?.let { FetchOutcome.Success(it) } ?: FetchOutcome.NetworkFailure
        }
        synchronized(cacheLock) {
            schoolsCache = TimedValue(parsed, System.currentTimeMillis())
        }
        return FetchOutcome.Success(parsed)
    }

    private fun fetchEpisodesForPodcast(podcastSlug: String): List<AutoEpisode> {
        return when (val outcome = fetchEpisodesForPodcastOutcome(podcastSlug)) {
            is FetchOutcome.Success -> outcome.value
            FetchOutcome.NetworkFailure -> emptyList()
        }
    }

    private fun fetchEpisodesForPodcastOutcome(podcastSlug: String): FetchOutcome<List<AutoEpisode>> {
        val now = System.currentTimeMillis()
        val cachedFallback = podcastEpisodesCache[podcastSlug]?.let { cached ->
            if (now - cached.fetchedAtMs < CATALOG_CACHE_TTL_MS) {
                return FetchOutcome.Success(cached.value)
            }
            cached.value
        }
        val encoded = URLEncoder.encode(podcastSlug, Charsets.UTF_8.name())
        val url = buildEpisodesUrl(
            pageSize = 50,
            extraFilter = "filters%5Bpodcast%5D%5Bslug%5D%5B%24eq%5D=$encoded"
        )
        val body = httpGet(url) ?: return cachedFallback?.let {
            FetchOutcome.Success(it)
        } ?: FetchOutcome.NetworkFailure
        val parsed = try {
            WeBeAutoParser.parseEpisodesJson(body)
        } catch (_: Exception) {
            return cachedFallback?.let { FetchOutcome.Success(it) } ?: FetchOutcome.NetworkFailure
        }
        indexEpisodes(parsed)
        podcastEpisodesCache[podcastSlug] = TimedValue(parsed, System.currentTimeMillis())
        return FetchOutcome.Success(parsed)
    }

    private fun fetchEpisodesForSchool(schoolSlug: String): List<AutoEpisode> {
        return when (val outcome = fetchEpisodesForSchoolOutcome(schoolSlug)) {
            is FetchOutcome.Success -> outcome.value
            FetchOutcome.NetworkFailure -> emptyList()
        }
    }

    private fun fetchEpisodesForSchoolOutcome(schoolSlug: String): FetchOutcome<List<AutoEpisode>> {
        val now = System.currentTimeMillis()
        val cachedFallback = schoolEpisodesCache[schoolSlug]?.let { cached ->
            if (now - cached.fetchedAtMs < CATALOG_CACHE_TTL_MS) {
                return FetchOutcome.Success(cached.value)
            }
            cached.value
        }
        val encoded = URLEncoder.encode(schoolSlug, Charsets.UTF_8.name())
        val url = buildEpisodesUrl(
            pageSize = 50,
            extraFilter = "filters%5Bschools%5D%5Bslug%5D%5B%24eq%5D=$encoded"
        )
        val body = httpGet(url) ?: return cachedFallback?.let {
            FetchOutcome.Success(it)
        } ?: FetchOutcome.NetworkFailure
        val parsed = try {
            WeBeAutoParser.parseEpisodesJson(body)
        } catch (_: Exception) {
            return cachedFallback?.let { FetchOutcome.Success(it) } ?: FetchOutcome.NetworkFailure
        }
        indexEpisodes(parsed)
        schoolEpisodesCache[schoolSlug] = TimedValue(parsed, System.currentTimeMillis())
        return FetchOutcome.Success(parsed)
    }

    private fun findOrFetchEpisode(slug: String): AutoEpisode? {
        episodesBySlug[slug]?.let { return it }
        val encoded = URLEncoder.encode(slug, Charsets.UTF_8.name())
        val url = buildEpisodesUrl(
            pageSize = 1,
            extraFilter = "filters%5Bslug%5D%5B%24eq%5D=$encoded"
        )
        val body = httpGet(url) ?: return null
        val parsed = try {
            WeBeAutoParser.parseEpisodesJson(body)
        } catch (_: Exception) {
            return null
        }
        indexEpisodes(parsed)
        return parsed.firstOrNull()
    }

    private fun cachedCoverFor(artist: String, title: String): String? {
        val term = "$artist $title".trim()
        if (term.isEmpty()) return null
        return coverCache[term.lowercase()]?.ifEmpty { null }
    }

    private fun fetchItunesCoverUrl(artist: String, title: String): String? {
        val term = "$artist $title".trim()
        if (term.isEmpty()) return null
        val cacheKey = term.lowercase()
        coverCache[cacheKey]?.let { return it.ifEmpty { null } }

        val encodedTerm = URLEncoder.encode(term, Charsets.UTF_8.name())
        val url = "${WeBeAutoParser.ITUNES_SEARCH_URL}?term=$encodedTerm&media=music&entity=song&limit=1"
        val cover = httpGet(url)?.let { body ->
            try {
                WeBeAutoParser.parseItunesCoverJson(body)
            } catch (_: Exception) {
                null
            }
        }
        if (coverCache.size > 50) {
            coverCache.clear()
        }
        coverCache[cacheKey] = cover.orEmpty()
        return cover
    }

    private fun indexEpisodes(episodes: List<AutoEpisode>) {
        for (episode in episodes) {
            episodesBySlug[episode.slug] = episode
        }
    }

    private fun recordEpisodeQueue(parentId: String, episodes: List<AutoEpisode>) {
        browsedEpisodeQueues[parentId] = episodes
        lastBrowsedEpisodeParentId.set(parentId)
    }

    private fun findSiblingQueueForSlug(slug: String): List<AutoEpisode>? {
        lastBrowsedEpisodeParentId.get()?.let { parentId ->
            browsedEpisodeQueues[parentId]?.takeIf { list -> list.any { it.slug == slug } }?.let {
                return it
            }
        }
        for (queue in browsedEpisodeQueues.values) {
            if (queue.any { it.slug == slug }) {
                return queue
            }
        }
        return null
    }

    private fun buildEpisodesUrl(pageSize: Int, extraFilter: String? = null): String {
        val base = "${WeBeAutoParser.DEFAULT_STRAPI_BASE_URL}/api/episodes" +
            "?pagination%5Bpage%5D=1&pagination%5BpageSize%5D=$pageSize&sort%5B0%5D=date%3Adesc" +
            "&fields%5B0%5D=title&fields%5B1%5D=slug&fields%5B2%5D=date&fields%5B3%5D=description" +
            "&populate%5Bcover%5D%5Bfields%5D%5B0%5D=url" +
            "&populate%5Baudio%5D%5Bfields%5D%5B0%5D=url" +
            "&populate%5Bpodcast%5D%5Bfields%5D%5B0%5D=title&populate%5Bpodcast%5D%5Bfields%5D%5B1%5D=slug" +
            "&populate%5Bpodcast%5D%5Bpopulate%5D%5Bcover%5D%5Bfields%5D%5B0%5D=url" +
            "&populate%5Bschools%5D%5Bfields%5D%5B0%5D=name&populate%5Bschools%5D%5Bfields%5D%5B1%5D=short_name" +
            "&filters%5Baudio%5D%5Bid%5D%5B%24notNull%5D=true"
        return if (extraFilter.isNullOrEmpty()) base else "$base&$extraFilter"
    }

    private fun httpGet(url: String): String? {
        val fresh = httpGetNetwork(url)
        if (!fresh.isNullOrEmpty()) {
            if (shouldPersistHttpCache(url)) persistHttpCache(url, fresh)
            return fresh
        }
        return if (shouldPersistHttpCache(url)) readHttpCache(url) else null
    }

    private fun httpGetNetwork(url: String): String? {
        var connection: HttpURLConnection? = null
        return try {
            connection = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = HTTP_CONNECT_TIMEOUT_MS
                readTimeout = HTTP_READ_TIMEOUT_MS
                instanceFollowRedirects = true
                setRequestProperty("Accept", "application/json")
                setRequestProperty("User-Agent", USER_AGENT)
            }
            connection.connect()
            if (connection.responseCode !in 200..299) return null
            connection.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } catch (_: Exception) {
            null
        } finally {
            connection?.disconnect()
        }
    }

    private fun shouldPersistHttpCache(url: String): Boolean {
        return url.startsWith("${WeBeAutoParser.DEFAULT_STRAPI_BASE_URL}/") ||
            url == WeBeAutoParser.ICECAST_STATUS_URL
    }

    private fun persistHttpCache(url: String, body: String) {
        if (body.length > MAX_HTTP_CACHE_BODY_CHARS) return
        try {
            if (httpCache.all.size >= MAX_HTTP_CACHE_ENTRIES) {
                httpCache.edit().clear().apply()
            }
            httpCache.edit().putString(url, body).apply()
        } catch (_: Exception) {
            // Cache is best-effort only.
        }
    }

    private fun readHttpCache(url: String): String? {
        return try {
            httpCache.getString(url, null)?.takeIf { it.isNotBlank() }
        } catch (_: Exception) {
            null
        }
    }

    companion object {
        const val MEDIA_ID_ROOT = "root"
        const val MEDIA_ID_RECENT_ROOT = "recent_root"
        const val MEDIA_ID_MEDIA3_RECENT_ROOT = "androidx.media3.session.recent.root"
        const val MEDIA_ID_SUGGESTED_ROOT = "suggested_root"
        const val MEDIA_ID_TAB_LIVE = "tab_live"
        const val MEDIA_ID_TAB_RECENT = "tab_recent"
        const val MEDIA_ID_TAB_PODCASTS = "tab_podcasts"
        const val MEDIA_ID_TAB_SCHOOLS = "tab_schools"
        const val MEDIA_ID_LIVE_WEBE = "live_webe"

        const val PREFIX_PODCAST = "podcast:"
        const val PREFIX_SCHOOL = "school:"
        const val PREFIX_EPISODE = "episode:"

        private const val APP_DISPLAY_NAME = "WeBe Radio"
        private const val LIVE_FALLBACK_TITLE = "WeBe Radio"
        private const val LIVE_FALLBACK_SUBTITLE = "La radio della scuola, in diretta"

        private const val PREFS_NAME = "webe_auto_prefs"
        private const val PREFS_HTTP_CACHE = "webe_auto_http_cache"
        private const val MAX_HTTP_CACHE_ENTRIES = 80
        private const val MAX_HTTP_CACHE_BODY_CHARS = 300_000
        private const val KEY_LAST_MEDIA_ID = "last_media_id"
        private const val KEY_LAST_URI = "last_uri"
        private const val KEY_LAST_TITLE = "last_title"
        private const val KEY_LAST_ARTIST = "last_artist"
        private const val KEY_LAST_ALBUM = "last_album"
        private const val KEY_LAST_ARTWORK_REMOTE = "last_artwork_remote"
        private const val KEY_EP_POS_PREFIX = "ep_pos:"
        private const val KEY_EP_DUR_PREFIX = "ep_dur:"
        private const val KEY_EP_DONE_PREFIX = "ep_done:"

        private const val CATALOG_CACHE_TTL_MS = 5 * 60 * 1000L
        private const val LIVE_CACHE_TTL_MS = 10_000L
        private const val MIN_RESUME_SAVE_MS = 3_000L
        private const val COMPLETED_THRESHOLD_MS = 15_000L
        private const val MAX_SEARCH_RESULTS = 25
        private const val HTTP_CONNECT_TIMEOUT_MS = 3_000
        private const val HTTP_READ_TIMEOUT_MS = 5_000
        private const val USER_AGENT = "WeBeRadioApp/1.0 (AndroidAuto)"

        private val LIVE_KEYWORDS = listOf("webe", "radio", "diretta", "live", "stream")
    }
}
