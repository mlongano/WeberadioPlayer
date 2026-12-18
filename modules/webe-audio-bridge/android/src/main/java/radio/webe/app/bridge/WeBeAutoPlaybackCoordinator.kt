package radio.webe.app.bridge

import android.os.Handler
import androidx.media3.exoplayer.ExoPlayer
import java.lang.ref.WeakReference

object WeBeAutoPlaybackCoordinator {

  private val lock = Any()
  private var appPlayerRef: WeakReference<ExoPlayer>? = null
  private var autoPlaybackListener: ((Map<String, Any?>) -> Unit)? = null
  private var appPlaybackListener: (() -> Unit)? = null

  fun registerAppPlayer(player: ExoPlayer?) {
    synchronized(lock) {
      appPlayerRef = player?.let { WeakReference(it) }
    }
  }

  fun clearAppPlayer(player: ExoPlayer?) {
    synchronized(lock) {
      if (player == null || appPlayerRef?.get() === player) {
        appPlayerRef = null
      }
    }
  }

  fun setAutoPlaybackListener(listener: ((Map<String, Any?>) -> Unit)?) {
    synchronized(lock) {
      autoPlaybackListener = listener
    }
  }

  fun setAppPlaybackListener(listener: (() -> Unit)?) {
    synchronized(lock) {
      appPlaybackListener = listener
    }
  }

  fun notifyAutoPlaybackStarted(
    kind: String,
    title: String? = null,
    artist: String? = null,
    slug: String? = null
  ) {
    val player: ExoPlayer?
    val listener: ((Map<String, Any?>) -> Unit)?
    synchronized(lock) {
      player = appPlayerRef?.get()
      listener = autoPlaybackListener
    }

    if (player != null) {
      try {
        Handler(player.applicationLooper).post {
          try {
            if (player.playWhenReady || player.isPlaying) {
              player.pause()
            }
          } catch (_: Exception) {
            // Player may already be released on the main thread.
          }
        }
      } catch (_: Exception) {
        // Ignore if looper is shutting down.
      }
    }

    val payload = LinkedHashMap<String, Any?>()
    payload["kind"] = kind
    if (!title.isNullOrBlank()) {
      payload["title"] = title
    }
    if (!artist.isNullOrBlank()) {
      payload["artist"] = artist
    }
    if (!slug.isNullOrBlank()) {
      payload["slug"] = slug
    }

    try {
      listener?.invoke(payload)
    } catch (_: Exception) {
      // Ignore listener errors during background transitions.
    }
  }

  fun notifyAppPlaybackStarted() {
    val listener = synchronized(lock) { appPlaybackListener }
    try {
      listener?.invoke()
    } catch (_: Exception) {
      // Ignore listener errors if Android Auto service is stopping.
    }
  }
}
