package radio.webe.app.auto

import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.media3.common.FlagSet
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import java.util.IdentityHashMap

@OptIn(UnstableApi::class)
internal class WeBeLiveMetadataPlayer(
    player: Player
) : ForwardingPlayer(player) {

    private val handler = Handler(applicationLooper)
    private val listeners = IdentityHashMap<Player.Listener, Player.Listener>()
    private var liveMetadata: MediaMetadata? = null

    fun isPlayingLiveStream(): Boolean {
        return currentMediaItem?.mediaId == WeBeAutoCatalog.MEDIA_ID_LIVE_WEBE
    }

    override fun addListener(listener: Player.Listener) {
        val forwarding = synchronized(listeners) {
            listeners.getOrPut(listener) { ForwardingMetadataListener(listener) }
        }
        super.addListener(forwarding)
    }

    override fun removeListener(listener: Player.Listener) {
        val forwarding = synchronized(listeners) {
            listeners.remove(listener)
        }
        super.removeListener(forwarding ?: listener)
    }

    override fun getMediaMetadata(): MediaMetadata {
        val overrideMeta = liveMetadata
        if (isPlayingLiveStream() && overrideMeta != null) {
            return overrideMeta
        }
        return super.getMediaMetadata()
    }

    override fun isCommandAvailable(command: Int): Boolean {
        return availableCommands.contains(command)
    }

    override fun getAvailableCommands(): Player.Commands {
        val commands = super.getAvailableCommands()
        if (!isPlayingLiveStream()) {
            return commands
        }
        return commands.buildUpon()
            .remove(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)
            .remove(Player.COMMAND_SEEK_BACK)
            .remove(Player.COMMAND_SEEK_FORWARD)
            .build()
    }

    override fun play() {
        if (playbackState == Player.STATE_IDLE && currentMediaItem != null) {
            prepare()
        }
        super.play()
    }

    fun updateLiveMetadata(metadata: MediaMetadata?) {
        if (Looper.myLooper() != applicationLooper) {
            handler.post { updateLiveMetadata(metadata) }
            return
        }

        val previous = mediaMetadata
        liveMetadata = metadata
        val updated = mediaMetadata
        if (previous == updated) {
            return
        }

        val events = Player.Events(
            FlagSet.Builder()
                .add(Player.EVENT_MEDIA_METADATA_CHANGED)
                .build()
        )
        val snapshot = synchronized(listeners) { listeners.keys.toList() }
        for (listener in snapshot) {
            listener.onMediaMetadataChanged(updated)
        }
        for (listener in snapshot) {
            listener.onEvents(this, events)
        }
    }

    private inner class ForwardingMetadataListener(
        private val delegate: Player.Listener
    ) : Player.Listener by delegate {

        override fun onMediaMetadataChanged(mediaMetadata: MediaMetadata) {
            delegate.onMediaMetadataChanged(this@WeBeLiveMetadataPlayer.mediaMetadata)
        }

        override fun onEvents(player: Player, events: Player.Events) {
            delegate.onEvents(this@WeBeLiveMetadataPlayer, events)
        }
    }
}
