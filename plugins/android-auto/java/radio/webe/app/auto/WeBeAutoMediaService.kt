package radio.webe.app.auto

import android.app.PendingIntent
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.Metadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.extractor.metadata.icy.IcyInfo
import androidx.media3.extractor.metadata.id3.TextInformationFrame
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.LibraryResult
import androidx.media3.session.MediaConstants
import androidx.media3.session.MediaLibraryService
import androidx.media3.session.MediaSession
import androidx.media3.session.SessionError
import com.google.common.collect.ImmutableList
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import com.google.common.util.concurrent.ListeningExecutorService
import com.google.common.util.concurrent.MoreExecutors
import radio.webe.app.R
import radio.webe.app.bridge.WeBeAutoPlaybackCoordinator
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

@OptIn(UnstableApi::class)
class WeBeAutoMediaService : MediaLibraryService() {

    private lateinit var catalog: WeBeAutoCatalog
    private lateinit var exoPlayer: ExoPlayer
    private lateinit var liveMetadataPlayer: WeBeLiveMetadataPlayer
    private var mediaLibrarySession: MediaLibrarySession? = null

    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioExecutor: ListeningExecutorService =
        MoreExecutors.listeningDecorator(Executors.newFixedThreadPool(4))
    private val backgroundExecutor: ExecutorService =
        Executors.newFixedThreadPool(2)
    private val scheduler: ScheduledExecutorService =
        Executors.newSingleThreadScheduledExecutor()

    private val searchResultsCache = ConcurrentHashMap<String, List<MediaItem>>()
    private val prewarmStarted = AtomicBoolean(false)

    @Volatile
    private var livePollFuture: ScheduledFuture<*>? = null

    @Volatile
    private var progressSaveFuture: ScheduledFuture<*>? = null

    @Volatile
    private var hasReceivedInBandIcy = false

    @Volatile
    private var lastInBandRawTitle: String? = null

    private var pendingLiveRetryRunnable: Runnable? = null
    private var liveRetryCount = 0

    private val playerListener = object : Player.Listener {
        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
            if (playWhenReady) {
                notifyAutoPlaybackActive()
            }
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            if (isPlaying) {
                liveRetryCount = 0
                cancelPendingLiveRetry()
                notifyAutoPlaybackActive()
                if (liveMetadataPlayer.isPlayingLiveStream()) {
                    startLivePolling()
                    stopProgressSaving()
                } else {
                    stopLivePolling()
                    startProgressSaving()
                }
            } else {
                stopLivePolling()
                stopProgressSaving()
                saveCurrentEpisodePositionOnMain()
            }
        }

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            saveCurrentEpisodePositionOnMain()
            exoPlayer.volume =
                if (mediaItem?.mediaId == WeBeAutoCatalog.MEDIA_ID_LIVE_WEBE) WeBeAutoParser.LIVE_GAIN else 1f
            if (mediaItem != null) {
                val remoteArtwork = catalog.getRemoteArtworkUrlForMediaId(mediaItem.mediaId)
                val posMs = exoPlayer.currentPosition.coerceAtLeast(0L)
                val durMs = exoPlayer.duration.let { if (it == C.TIME_UNSET) 0L else it }
                ioExecutor.submit {
                    catalog.saveLastPlayed(mediaItem, remoteArtwork, posMs, durMs)
                }
            }
            if (mediaItem?.mediaId == WeBeAutoCatalog.MEDIA_ID_LIVE_WEBE) {
                hasReceivedInBandIcy = false
                lastInBandRawTitle = null
                catalog.clearActiveInBandLiveTrack()
                refreshLiveMetadataAsync(forceRefresh = true)
                if (exoPlayer.isPlaying) {
                    startLivePolling()
                    stopProgressSaving()
                }
            } else {
                hasReceivedInBandIcy = false
                lastInBandRawTitle = null
                catalog.clearActiveInBandLiveTrack()
                liveMetadataPlayer.updateLiveMetadata(null)
                stopLivePolling()
                if (exoPlayer.isPlaying) {
                    startProgressSaving()
                }
            }
        }

        override fun onMetadata(metadata: Metadata) {
            if (!liveMetadataPlayer.isPlayingLiveStream()) return
            for (i in 0 until metadata.length()) {
                val rawTitle = when (val entry = metadata.get(i)) {
                    is IcyInfo -> entry.title?.trim().orEmpty()
                    is TextInformationFrame -> {
                        if (entry.id == "TIT2") entry.values.firstOrNull()?.trim().orEmpty() else ""
                    }
                    else -> ""
                }
                if (rawTitle.isEmpty() || rawTitle.equals("WeBe Radio", ignoreCase = true)) {
                    continue
                }
                if (rawTitle == lastInBandRawTitle) {
                    continue
                }
                lastInBandRawTitle = rawTitle
                hasReceivedInBandIcy = true
                ioExecutor.submit {
                    try {
                        val info = catalog.buildLiveTrackInfoFromIcyTitle(rawTitle) ?: return@submit
                        val mediaMetadata = catalog.buildLiveMediaMetadata(info)
                        liveMetadataPlayer.updateLiveMetadata(mediaMetadata)
                        notifyLiveTabChanged()
                        backgroundExecutor.execute { enrichLiveCoverInBackground(info) }
                    } catch (_: Exception) {
                        // Keep existing metadata if cover enrichment fails.
                    }
                }
            }
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            if (playbackState == Player.STATE_ENDED) {
                val item = exoPlayer.currentMediaItem
                if (item != null && item.mediaId.startsWith(WeBeAutoCatalog.PREFIX_EPISODE)) {
                    val slug = item.mediaId.removePrefix(WeBeAutoCatalog.PREFIX_EPISODE)
                    val durMs = exoPlayer.duration.let { if (it == C.TIME_UNSET) 0L else it }
                    val finalPos = if (durMs > 0L) durMs else exoPlayer.currentPosition
                    ioExecutor.submit {
                        catalog.saveEpisodePosition(slug, finalPos, durMs)
                    }
                }
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            cancelPendingLiveRetry()
            if (liveMetadataPlayer.isPlayingLiveStream() && liveRetryCount < MAX_LIVE_RETRIES) {
                liveRetryCount++
                val retryRunnable = Runnable {
                    pendingLiveRetryRunnable = null
                    if (mediaLibrarySession != null && liveMetadataPlayer.isPlayingLiveStream()) {
                        exoPlayer.prepare()
                        exoPlayer.play()
                    }
                }
                pendingLiveRetryRunnable = retryRunnable
                mainHandler.postDelayed(retryRunnable, LIVE_RETRY_DELAY_MS)
            } else {
                mediaLibrarySession?.sendError(
                    SessionError(
                        SessionError.ERROR_IO,
                        getString(R.string.webe_auto_error_playback)
                    )
                )
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        catalog = WeBeAutoCatalog(applicationContext)

        val httpDataSourceFactory = DefaultHttpDataSource.Factory()
            .setUserAgent(USER_AGENT)
            .setDefaultRequestProperties(mapOf("Icy-MetaData" to "1"))
            .setConnectTimeoutMs(10_000)
            .setReadTimeoutMs(15_000)
            .setAllowCrossProtocolRedirects(true)

        val audioAttributes = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()

        exoPlayer = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(httpDataSourceFactory))
            .setAudioAttributes(audioAttributes, true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .setSeekBackIncrementMs(15_000L)
            .setSeekForwardIncrementMs(30_000L)
            .build()

        liveMetadataPlayer = WeBeLiveMetadataPlayer(exoPlayer)
        exoPlayer.addListener(playerListener)

        val notificationProvider = DefaultMediaNotificationProvider.Builder(this)
            .setChannelId(NOTIFICATION_CHANNEL_ID)
            .setChannelName(R.string.webe_auto_notification_channel)
            .build()
            .apply {
                setSmallIcon(R.drawable.ic_auto_notification)
            }
        setMediaNotificationProvider(notificationProvider)

        val sessionBuilder = MediaLibrarySession.Builder(
            this,
            liveMetadataPlayer,
            WeBeLibraryCallback()
        )
            .setId(SESSION_ID)
            .setLibraryErrorReplicationMode(MediaLibrarySession.LIBRARY_ERROR_REPLICATION_MODE_NON_FATAL)

        buildLaunchPendingIntent()?.let { pendingIntent ->
            sessionBuilder.setSessionActivity(pendingIntent)
        }

        mediaLibrarySession = sessionBuilder.build()
        WeBeAutoPlaybackCoordinator.setAppPlaybackListener {
            yieldToAppPlayback()
        }
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaLibrarySession? {
        return mediaLibrarySession
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        if (!isPlaybackOngoing || !exoPlayer.isPlaying) {
            pauseAllPlayersAndStopSelf()
        }
    }

    override fun onDestroy() {
        WeBeAutoPlaybackCoordinator.setAppPlaybackListener(null)
        cancelPendingLiveRetry()
        saveCurrentEpisodePositionOnMain()
        stopLivePolling()
        stopProgressSaving()
        mainHandler.removeCallbacksAndMessages(null)
        exoPlayer.removeListener(playerListener)
        mediaLibrarySession?.release()
        mediaLibrarySession = null
        exoPlayer.release()
        scheduler.shutdownNow()
        ioExecutor.shutdownNow()
        backgroundExecutor.shutdownNow()
        super.onDestroy()
    }

    private fun ensurePrewarmStarted() {
        if (prewarmStarted.compareAndSet(false, true)) {
            backgroundExecutor.execute { catalog.prewarm() }
        }
    }

    private fun cancelPendingLiveRetry() {
        pendingLiveRetryRunnable?.let { runnable ->
            mainHandler.removeCallbacks(runnable)
            pendingLiveRetryRunnable = null
        }
    }

    private fun yieldToAppPlayback() {
        mainHandler.post {
            if (mediaLibrarySession == null) return@post
            cancelPendingLiveRetry()
            stopLivePolling()
            stopProgressSaving()
            saveCurrentEpisodePositionOnMain()
            if (exoPlayer.playWhenReady || exoPlayer.isPlaying) {
                exoPlayer.playWhenReady = false
                if (liveMetadataPlayer.isPlayingLiveStream()) {
                    catalog.clearActiveInBandLiveTrack()
                    exoPlayer.stop()
                }
            }
        }
    }

    private fun notifyAutoPlaybackActive() {
        val currentItem = exoPlayer.currentMediaItem
        val isLive = currentItem?.mediaId == WeBeAutoCatalog.MEDIA_ID_LIVE_WEBE
        val kind = if (isLive) "radio" else "episode"
        val metadata = liveMetadataPlayer.mediaMetadata
        val title = metadata.title?.toString()
        val artist = metadata.artist?.toString()
        val slug = if (!isLive && currentItem?.mediaId?.startsWith(WeBeAutoCatalog.PREFIX_EPISODE) == true) {
            currentItem.mediaId.removePrefix(WeBeAutoCatalog.PREFIX_EPISODE)
        } else {
            null
        }
        WeBeAutoPlaybackCoordinator.notifyAutoPlaybackStarted(
            kind = kind,
            title = title,
            artist = artist,
            slug = slug
        )
    }

    private fun buildLaunchPendingIntent(): PendingIntent? {
        val launchIntent = packageManager.getLaunchIntentForPackage(packageName) ?: return null
        return PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun startLivePolling() {
        if (livePollFuture != null && !livePollFuture!!.isCancelled) return
        livePollFuture = scheduler.scheduleAtFixedRate(
            { refreshLiveMetadataAsync(forceRefresh = true) },
            0L,
            LIVE_POLL_INTERVAL_SECONDS,
            TimeUnit.SECONDS
        )
    }

    private fun stopLivePolling() {
        livePollFuture?.cancel(false)
        livePollFuture = null
    }

    private fun startProgressSaving() {
        if (progressSaveFuture != null && !progressSaveFuture!!.isCancelled) return
        progressSaveFuture = scheduler.scheduleAtFixedRate(
            { mainHandler.post { saveCurrentEpisodePositionOnMain() } },
            PROGRESS_SAVE_INTERVAL_SECONDS,
            PROGRESS_SAVE_INTERVAL_SECONDS,
            TimeUnit.SECONDS
        )
    }

    private fun stopProgressSaving() {
        progressSaveFuture?.cancel(false)
        progressSaveFuture = null
    }

    private fun notifyLiveTabChanged() {
        mainHandler.post {
            mediaLibrarySession?.notifyChildrenChanged(
                WeBeAutoCatalog.MEDIA_ID_TAB_LIVE,
                1,
                null
            )
        }
    }

    private fun refreshLiveMetadataAsync(forceRefresh: Boolean) {
        backgroundExecutor.execute {
            try {
                if (hasReceivedInBandIcy) {
                    catalog.prefetchCoverForLiveStatus()
                    return@execute
                }
                val info = catalog.fetchLiveTrackInfo(forceRefresh = forceRefresh)
                val metadata = catalog.buildLiveMediaMetadata(info)
                liveMetadataPlayer.updateLiveMetadata(metadata)
                notifyLiveTabChanged()
                if (info != null) {
                    enrichLiveCoverInBackground(info)
                }
            } catch (_: Exception) {
                // Keep existing metadata if Icecast/iTunes is temporarily unreachable.
            }
        }
    }

    private fun enrichLiveCoverInBackground(info: LiveTrackInfo) {
        if (info.coverUrl != null) return
        if (info.artist.isEmpty() && info.title.isEmpty()) return
        try {
            val enriched = catalog.enrichLiveTrackInfo(info)
            if (enriched.coverUrl == null) return
            mainHandler.post {
                val currentTitle = liveMetadataPlayer.mediaMetadata.title?.toString()
                if (currentTitle == info.title) {
                    liveMetadataPlayer.updateLiveMetadata(catalog.buildLiveMediaMetadata(enriched))
                    notifyLiveTabChanged()
                }
            }
        } catch (_: Exception) {
            // Keep existing metadata if cover enrichment fails.
        }
    }

    private fun saveCurrentEpisodePositionOnMain() {
        val currentItem = exoPlayer.currentMediaItem ?: return
        val mediaId = currentItem.mediaId
        if (!mediaId.startsWith(WeBeAutoCatalog.PREFIX_EPISODE)) return
        val slug = mediaId.removePrefix(WeBeAutoCatalog.PREFIX_EPISODE)
        val posMs = exoPlayer.currentPosition.coerceAtLeast(0L)
        val durMs = exoPlayer.duration.let { if (it == C.TIME_UNSET) 0L else it }
        ioExecutor.submit {
            catalog.saveEpisodePosition(slug, posMs, durMs)
        }
    }

    private inner class WeBeLibraryCallback : MediaLibrarySession.Callback {

        override fun onGetLibraryRoot(
            session: MediaLibrarySession,
            browser: MediaSession.ControllerInfo,
            params: LibraryParams?
        ): ListenableFuture<LibraryResult<MediaItem>> {
            ensurePrewarmStarted()
            val isRecent = params?.isRecent == true
            val isSuggested = !isRecent && params?.isSuggested == true
            val rootItem = catalog.buildRootItem(isRecent = isRecent, isSuggested = isSuggested)
            val extras = Bundle().apply {
                putBoolean(BROWSER_SERVICE_EXTRAS_KEY_SEARCH_SUPPORTED, true)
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
            val rootParams = LibraryParams.Builder()
                .setRecent(isRecent)
                .setOffline(false)
                .setSuggested(isSuggested)
                .setExtras(extras)
                .build()
            return Futures.immediateFuture(LibraryResult.ofItem(rootItem, rootParams))
        }

        override fun onSubscribe(
            session: MediaLibrarySession,
            browser: MediaSession.ControllerInfo,
            parentId: String,
            params: LibraryParams?
        ): ListenableFuture<LibraryResult<Void>> {
            if (!catalog.isValidBrowsableId(parentId)) {
                return Futures.immediateFuture(LibraryResult.ofError(SessionError.ERROR_BAD_VALUE))
            }
            if (browser.controllerVersion != MediaSession.ControllerInfo.LEGACY_CONTROLLER_VERSION) {
                session.notifyChildrenChanged(browser, parentId, Int.MAX_VALUE, params)
            }
            return Futures.immediateFuture(LibraryResult.ofVoid(params))
        }

        override fun onGetChildren(
            session: MediaLibrarySession,
            browser: MediaSession.ControllerInfo,
            parentId: String,
            page: Int,
            pageSize: Int,
            params: LibraryParams?
        ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> {
            ensurePrewarmStarted()
            return ioExecutor.submit(Callable {
                try {
                    when (val result = catalog.getChildrenResult(parentId)) {
                        WeBeAutoCatalog.CatalogChildrenResult.InvalidParent ->
                            LibraryResult.ofError(
                                SessionError(
                                    SessionError.ERROR_BAD_VALUE,
                                    getString(R.string.webe_auto_error_not_found)
                                )
                            )
                        WeBeAutoCatalog.CatalogChildrenResult.NetworkError ->
                            LibraryResult.ofError(
                                SessionError(
                                    SessionError.ERROR_IO,
                                    getString(R.string.webe_auto_error_network)
                                )
                            )
                        is WeBeAutoCatalog.CatalogChildrenResult.Success -> {
                            mainHandler.post {
                                mediaLibrarySession?.clearReplicatedLibraryError()
                            }
                            if (parentId == WeBeAutoCatalog.MEDIA_ID_TAB_LIVE ||
                                parentId == WeBeAutoCatalog.MEDIA_ID_SUGGESTED_ROOT
                            ) {
                                catalog.getCachedLiveTrackInfo()?.takeIf { it.coverUrl == null }?.let { info ->
                                    backgroundExecutor.execute { enrichLiveCoverInBackground(info) }
                                }
                            }
                            LibraryResult.ofItemList(paginate(result.items, page, pageSize), params)
                        }
                    }
                } catch (_: Exception) {
                    LibraryResult.ofError(
                        SessionError(
                            SessionError.ERROR_IO,
                            getString(R.string.webe_auto_error_network)
                        )
                    )
                }
            })
        }

        override fun onGetItem(
            session: MediaLibrarySession,
            browser: MediaSession.ControllerInfo,
            mediaId: String
        ): ListenableFuture<LibraryResult<MediaItem>> {
            return ioExecutor.submit(Callable {
                try {
                    val item = catalog.getItem(mediaId)
                        ?: return@Callable LibraryResult.ofError(SessionError.ERROR_BAD_VALUE)
                    LibraryResult.ofItem(item, null)
                } catch (_: Exception) {
                    LibraryResult.ofError(SessionError.ERROR_BAD_VALUE)
                }
            })
        }

        override fun onSearch(
            session: MediaLibrarySession,
            browser: MediaSession.ControllerInfo,
            query: String,
            params: LibraryParams?
        ): ListenableFuture<LibraryResult<Void>> {
            ensurePrewarmStarted()
            return ioExecutor.submit(Callable {
                try {
                    val results = catalog.search(query)
                    searchResultsCache[query] = results
                    session.notifySearchResultChanged(browser, query, results.size, params)
                    LibraryResult.ofVoid(params)
                } catch (_: Exception) {
                    searchResultsCache[query] = emptyList()
                    try {
                        session.notifySearchResultChanged(browser, query, 0, params)
                    } catch (_: Exception) {
                        // Best-effort notification to the browser.
                    }
                    LibraryResult.ofVoid(params)
                }
            })
        }

        override fun onGetSearchResult(
            session: MediaLibrarySession,
            browser: MediaSession.ControllerInfo,
            query: String,
            page: Int,
            pageSize: Int,
            params: LibraryParams?
        ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> {
            return ioExecutor.submit(Callable {
                try {
                    val results = searchResultsCache[query] ?: catalog.search(query).also {
                        searchResultsCache[query] = it
                    }
                    LibraryResult.ofItemList(paginate(results, page, pageSize), params)
                } catch (_: Exception) {
                    LibraryResult.ofItemList(paginate(emptyList(), page, pageSize), params)
                }
            })
        }

        override fun onAddMediaItems(
            mediaSession: MediaSession,
            controller: MediaSession.ControllerInfo,
            mediaItems: MutableList<MediaItem>
        ): ListenableFuture<List<MediaItem>> {
            return ioExecutor.submit(Callable {
                try {
                    catalog.resolveMediaItems(mediaItems)
                } catch (_: Exception) {
                    listOf(catalog.buildLiveMediaItem())
                }
            })
        }

        override fun onSetMediaItems(
            mediaSession: MediaSession,
            controller: MediaSession.ControllerInfo,
            mediaItems: MutableList<MediaItem>,
            startIndex: Int,
            startPositionMs: Long
        ): ListenableFuture<MediaSession.MediaItemsWithStartPosition> {
            ensurePrewarmStarted()
            mainHandler.post {
                mediaLibrarySession?.clearReplicatedLibraryError()
            }
            return ioExecutor.submit(Callable {
                try {
                    catalog.resolvePlayableQueue(mediaItems, startIndex, startPositionMs)
                } catch (_: Exception) {
                    MediaSession.MediaItemsWithStartPosition(
                        listOf(catalog.buildLiveMediaItem()),
                        0,
                        C.TIME_UNSET
                    )
                }
            })
        }

        override fun onPlaybackResumption(
            mediaSession: MediaSession,
            controller: MediaSession.ControllerInfo,
            isForPlayback: Boolean
        ): ListenableFuture<MediaSession.MediaItemsWithStartPosition> {
            return ioExecutor.submit(Callable {
                try {
                    catalog.getPlaybackResumptionItems()
                } catch (_: Exception) {
                    MediaSession.MediaItemsWithStartPosition(
                        listOf(catalog.buildLiveMediaItem()),
                        0,
                        C.TIME_UNSET
                    )
                }
            })
        }

        private fun paginate(
            items: List<MediaItem>,
            page: Int,
            pageSize: Int
        ): ImmutableList<MediaItem> {
            if (items.isEmpty() || page < 0 || pageSize <= 0) {
                return ImmutableList.of()
            }
            val start = (page.toLong() * pageSize.toLong()).coerceAtMost(items.size.toLong()).toInt()
            if (start >= items.size) {
                return ImmutableList.of()
            }
            val end = (start.toLong() + pageSize.toLong()).coerceAtMost(items.size.toLong()).toInt()
            return ImmutableList.copyOf(items.subList(start, end))
        }
    }

    companion object {
        private const val SESSION_ID = "WeBeAutoMediaSession"
        private const val NOTIFICATION_CHANNEL_ID = "webe_auto_playback_channel"
        private const val BROWSER_SERVICE_EXTRAS_KEY_SEARCH_SUPPORTED =
            "android.media.browse.SEARCH_SUPPORTED"
        private const val USER_AGENT = "WeBeRadioApp/1.0 (AndroidAuto)"
        private const val LIVE_POLL_INTERVAL_SECONDS = 15L
        private const val PROGRESS_SAVE_INTERVAL_SECONDS = 10L
        private const val LIVE_RETRY_DELAY_MS = 3_000L
        private const val MAX_LIVE_RETRIES = 2
    }
}
