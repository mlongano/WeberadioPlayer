package radio.webe.app.bridge

import android.os.Handler
import androidx.annotation.OptIn
import androidx.media3.common.Metadata
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.extractor.metadata.icy.IcyInfo
import androidx.media3.extractor.metadata.id3.TextInformationFrame
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.sharedobjects.SharedRef

private const val EVENT_TIMED_METADATA = "onTimedMetadata"
private const val EVENT_CARPLAY_PLAYBACK_STARTED = "onCarPlayPlaybackStarted"
private const val EVENT_SYSTEM_VOLUME = "onSystemVolumeChange"

@OptIn(UnstableApi::class)
class WeBeAudioBridgeModule : Module() {

  private var attachedPlayer: ExoPlayer? = null
  private var attachedListener: Player.Listener? = null
  private var lastEmittedTitle: String? = null
  private val systemVolume by lazy {
    appContext.reactContext?.applicationContext?.let { context ->
      WeBeSystemVolume(context) { volume -> sendEvent(EVENT_SYSTEM_VOLUME, mapOf("volume" to volume)) }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("WeBeAudioBridge")

    Events(EVENT_TIMED_METADATA, EVENT_CARPLAY_PLAYBACK_STARTED, EVENT_SYSTEM_VOLUME)

    OnCreate {
      WeBeAutoPlaybackCoordinator.setAutoPlaybackListener { payload ->
        try {
          sendEvent(EVENT_CARPLAY_PLAYBACK_STARTED, payload)
        } catch (_: Exception) {
          // Ignore when JS runtime is not active yet (cold background Android Auto start).
        }
      }
    }

    Function("registerAppPlayer") { playerRef: SharedRef<ExoPlayer> ->
      WeBeAutoPlaybackCoordinator.registerAppPlayer(playerRef.ref)
      true
    }

    Function("attachLiveMetadata") { playerRef: SharedRef<ExoPlayer> ->
      val player = playerRef.ref
      WeBeAutoPlaybackCoordinator.registerAppPlayer(player)
      detachCurrentPlayer()

      val handler = Handler(player.applicationLooper)
      val listener = object : Player.Listener {
        override fun onMetadata(metadata: Metadata) {
          handleMedia3Metadata(metadata)
        }
      }

      synchronized(this@WeBeAudioBridgeModule) {
        attachedPlayer = player
        attachedListener = listener
        lastEmittedTitle = null
      }

      handler.post {
        val stillSame = synchronized(this@WeBeAudioBridgeModule) {
          attachedPlayer === player && attachedListener === listener
        }
        if (stillSame) {
          player.addListener(listener)
        }
      }
      true
    }

    Function("detachLiveMetadata") {
      detachCurrentPlayer()
    }

    Function("notifyAppPlaybackStarted") {
      WeBeAutoPlaybackCoordinator.notifyAppPlaybackStarted()
    }

    Function("updateCarPlayLiveMetadata") { _: String, _: String, _: String? ->
      // No-op on Android; Android Auto maintains its own MediaLibraryService session.
    }

    Function("getSystemVolume") { systemVolume?.get() }

    Function("setSystemVolume") { volume: Double -> systemVolume?.set(volume) }

    Function("setSystemMuted") { muted: Boolean -> systemVolume?.setMuted(muted) }

    OnStartObserving(EVENT_SYSTEM_VOLUME) { systemVolume?.start() }

    OnStopObserving(EVENT_SYSTEM_VOLUME) { systemVolume?.stop() }

    OnDestroy {
      systemVolume?.stop()
      val prev = synchronized(this@WeBeAudioBridgeModule) { attachedPlayer }
      detachCurrentPlayer()
      WeBeAutoPlaybackCoordinator.clearAppPlayer(prev)
      WeBeAutoPlaybackCoordinator.setAutoPlaybackListener(null)
    }
  }

  private fun detachCurrentPlayer() {
    val playerToDetach: ExoPlayer?
    val listenerToDetach: Player.Listener?
    synchronized(this) {
      playerToDetach = attachedPlayer
      listenerToDetach = attachedListener
      attachedPlayer = null
      attachedListener = null
      lastEmittedTitle = null
    }
    if (playerToDetach != null && listenerToDetach != null) {
      Handler(playerToDetach.applicationLooper).post {
        playerToDetach.removeListener(listenerToDetach)
      }
    }
  }

  private fun handleMedia3Metadata(metadata: Metadata) {
    for (i in 0 until metadata.length()) {
      val entry = metadata.get(i)
      val (rawTitle, source) = when (entry) {
        is IcyInfo -> entry.title?.trim().orEmpty() to "android-exoplayer-icy"
        is TextInformationFrame -> {
          if (entry.id == "TIT2") {
            entry.values.firstOrNull()?.trim().orEmpty() to "android-exoplayer-id3"
          } else {
            "" to ""
          }
        }
        else -> "" to ""
      }

      if (rawTitle.isEmpty() || rawTitle.equals("WeBe Radio", ignoreCase = true)) {
        continue
      }

      val shouldEmit = synchronized(this) {
        if (rawTitle == lastEmittedTitle) {
          false
        } else {
          lastEmittedTitle = rawTitle
          true
        }
      }

      if (shouldEmit) {
        sendEvent(
          EVENT_TIMED_METADATA,
          mapOf(
            "rawTitle" to rawTitle,
            "source" to source,
            "timestamp" to System.currentTimeMillis().toDouble()
          )
        )
      }
    }
  }
}
