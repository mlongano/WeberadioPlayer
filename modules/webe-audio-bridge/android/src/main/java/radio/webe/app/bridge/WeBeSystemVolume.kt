package radio.webe.app.bridge

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioManager
import android.os.Build
import kotlin.math.roundToInt

private const val VOLUME_CHANGED_ACTION = "android.media.VOLUME_CHANGED_ACTION"
private const val STREAM_DEVICES_CHANGED_ACTION = "android.media.STREAM_DEVICES_CHANGED_ACTION"
private const val STREAM_MUTE_CHANGED_ACTION = "android.media.STREAM_MUTE_CHANGED_ACTION"
private const val EXTRA_VOLUME_STREAM_TYPE = "android.media.EXTRA_VOLUME_STREAM_TYPE"

/** Reads, sets and watches the media volume of the phone, as a fraction from 0 to 1. */
class WeBeSystemVolume(private val context: Context, private val onChange: (Double) -> Unit) {
  private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
  private var receiver: BroadcastReceiver? = null

  /** Null when the device does not let apps change it. */
  fun get(): Double? {
    val manager = audioManager ?: return null
    if (manager.isVolumeFixed) return null
    val max = manager.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
    if (max <= 0) return null
    return manager.getStreamVolume(AudioManager.STREAM_MUSIC).toDouble() / max
  }

  fun set(volume: Double) {
    val manager = audioManager ?: return
    if (!volume.isFinite()) return
    val max = manager.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
    val level = (volume.coerceIn(0.0, 1.0) * max).roundToInt()
    try {
      manager.setStreamVolume(AudioManager.STREAM_MUSIC, level, 0)
    } catch (_: SecurityException) {
      // Do Not Disturb can forbid the change; the slider goes back to the real value.
    }
  }

  /** Mutes like the system does, keeping the level to go back to. Returns the resulting volume. */
  fun setMuted(muted: Boolean): Double? {
    val direction = if (muted) AudioManager.ADJUST_MUTE else AudioManager.ADJUST_UNMUTE
    try {
      audioManager?.adjustStreamVolume(AudioManager.STREAM_MUSIC, direction, 0)
    } catch (_: SecurityException) {
      // Do Not Disturb can forbid the change.
    }
    return get()
  }

  @Synchronized
  fun start() {
    if (receiver != null) return
    val created = object : BroadcastReceiver() {
      override fun onReceive(context: Context, intent: Intent) {
        val stream = intent.getIntExtra(EXTRA_VOLUME_STREAM_TYPE, AudioManager.STREAM_MUSIC)
        if (stream == AudioManager.STREAM_MUSIC) get()?.let(onChange)
      }
    }
    val filter = IntentFilter(VOLUME_CHANGED_ACTION).apply {
      addAction(STREAM_MUTE_CHANGED_ACTION)
      addAction(STREAM_DEVICES_CHANGED_ACTION)
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      context.registerReceiver(created, filter, Context.RECEIVER_NOT_EXPORTED)
    } else {
      context.registerReceiver(created, filter)
    }
    receiver = created
  }

  @Synchronized
  fun stop() {
    receiver?.let(context::unregisterReceiver)
    receiver = null
  }
}
