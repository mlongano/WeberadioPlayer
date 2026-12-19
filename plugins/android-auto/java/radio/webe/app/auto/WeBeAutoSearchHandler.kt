package radio.webe.app.auto

import android.app.SearchManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import java.util.concurrent.atomic.AtomicBoolean

@OptIn(UnstableApi::class)
object WeBeAutoSearchHandler {
    const val ACTION_MEDIA_PLAY_FROM_SEARCH = "android.media.action.MEDIA_PLAY_FROM_SEARCH"
    private const val RELEASE_TIMEOUT_MS = 10_000L
    private const val RELEASE_AFTER_PLAYING_DELAY_MS = 1_500L

    fun handleIntent(context: Context, intent: Intent?): Boolean {
        if (intent?.action != ACTION_MEDIA_PLAY_FROM_SEARCH) {
            return false
        }

        val query = intent.getStringExtra(SearchManager.QUERY)?.trim().orEmpty()
        // Prevent re-handling the same voice-search intent on activity recreation.
        intent.action = Intent.ACTION_MAIN

        val appContext = context.applicationContext
        val sessionToken = SessionToken(
            appContext,
            ComponentName(appContext, WeBeAutoMediaService::class.java)
        )
        val future = MediaController.Builder(appContext, sessionToken).buildAsync()
        future.addListener(
            {
                val controller = try {
                    future.get()
                } catch (_: Exception) {
                    MediaController.releaseFuture(future)
                    return@addListener
                }

                val mainHandler = Handler(Looper.getMainLooper())
                val released = AtomicBoolean(false)
                lateinit var timeoutRunnable: Runnable
                var delayedReleaseRunnable: Runnable? = null
                lateinit var listener: Player.Listener

                val releaseOnce = {
                    if (released.compareAndSet(false, true)) {
                        mainHandler.removeCallbacks(timeoutRunnable)
                        delayedReleaseRunnable?.let { mainHandler.removeCallbacks(it) }
                        delayedReleaseRunnable = null
                        try {
                            controller.removeListener(listener)
                        } catch (_: Exception) {
                            // Ignore if controller is already disconnected.
                        }
                        MediaController.releaseFuture(future)
                    }
                }

                listener = object : Player.Listener {
                    override fun onIsPlayingChanged(isPlaying: Boolean) {
                        if (isPlaying && delayedReleaseRunnable == null) {
                            val runnable = Runnable { releaseOnce() }
                            delayedReleaseRunnable = runnable
                            mainHandler.postDelayed(runnable, RELEASE_AFTER_PLAYING_DELAY_MS)
                        }
                    }

                    override fun onPlayerError(error: PlaybackException) {
                        releaseOnce()
                    }
                }

                timeoutRunnable = Runnable { releaseOnce() }
                controller.addListener(listener)
                mainHandler.postDelayed(timeoutRunnable, RELEASE_TIMEOUT_MS)

                try {
                    val item = MediaItem.Builder()
                        .setRequestMetadata(
                            MediaItem.RequestMetadata.Builder()
                                .setSearchQuery(query)
                                .build()
                        )
                        .build()
                    controller.setMediaItem(item)
                    controller.prepare()
                    controller.play()
                } catch (_: Exception) {
                    releaseOnce()
                }
            },
            ContextCompat.getMainExecutor(appContext)
        )

        return true
    }
}
