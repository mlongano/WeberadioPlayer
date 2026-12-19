package radio.webe.app.auto

import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.DeviceInfo
import androidx.media3.common.FlagSet
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Metadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import androidx.media3.common.TrackSelectionParameters
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.text.Cue
import androidx.media3.common.text.CueGroup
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

    @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
    private inner class ForwardingMetadataListener(
        private val delegate: Player.Listener
    ) : Player.Listener {

        override fun onEvents(player: Player, events: Player.Events) {
            delegate.onEvents(this@WeBeLiveMetadataPlayer, events)
        }

        override fun onTimelineChanged(timeline: Timeline, reason: Int) {
            delegate.onTimelineChanged(timeline, reason)
        }

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            delegate.onMediaItemTransition(mediaItem, reason)
        }

        override fun onTracksChanged(tracks: Tracks) {
            delegate.onTracksChanged(tracks)
        }

        override fun onMediaMetadataChanged(mediaMetadata: MediaMetadata) {
            delegate.onMediaMetadataChanged(this@WeBeLiveMetadataPlayer.mediaMetadata)
        }

        override fun onPlaylistMetadataChanged(mediaMetadata: MediaMetadata) {
            delegate.onPlaylistMetadataChanged(mediaMetadata)
        }

        override fun onIsLoadingChanged(isLoading: Boolean) {
            delegate.onIsLoadingChanged(isLoading)
        }

        override fun onLoadingChanged(isLoading: Boolean) {
            delegate.onLoadingChanged(isLoading)
        }

        override fun onAvailableCommandsChanged(availableCommands: Player.Commands) {
            delegate.onAvailableCommandsChanged(this@WeBeLiveMetadataPlayer.availableCommands)
        }

        override fun onTrackSelectionParametersChanged(parameters: TrackSelectionParameters) {
            delegate.onTrackSelectionParametersChanged(parameters)
        }

        override fun onPlayerStateChanged(playWhenReady: Boolean, playbackState: Int) {
            delegate.onPlayerStateChanged(playWhenReady, playbackState)
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            delegate.onPlaybackStateChanged(playbackState)
        }

        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
            delegate.onPlayWhenReadyChanged(playWhenReady, reason)
        }

        override fun onPlaybackSuppressionReasonChanged(playbackSuppressionReason: Int) {
            delegate.onPlaybackSuppressionReasonChanged(playbackSuppressionReason)
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            delegate.onIsPlayingChanged(isPlaying)
        }

        override fun onRepeatModeChanged(repeatMode: Int) {
            delegate.onRepeatModeChanged(repeatMode)
        }

        override fun onShuffleModeEnabledChanged(shuffleModeEnabled: Boolean) {
            delegate.onShuffleModeEnabledChanged(shuffleModeEnabled)
        }

        override fun onPlayerError(error: PlaybackException) {
            delegate.onPlayerError(error)
        }

        override fun onPlayerErrorChanged(error: PlaybackException?) {
            delegate.onPlayerErrorChanged(error)
        }

        override fun onPositionDiscontinuity(reason: Int) {
            delegate.onPositionDiscontinuity(reason)
        }

        override fun onPositionDiscontinuity(
            oldPosition: Player.PositionInfo,
            newPosition: Player.PositionInfo,
            reason: Int
        ) {
            delegate.onPositionDiscontinuity(oldPosition, newPosition, reason)
        }

        override fun onPlaybackParametersChanged(playbackParameters: PlaybackParameters) {
            delegate.onPlaybackParametersChanged(playbackParameters)
        }

        override fun onSeekBackIncrementChanged(seekBackIncrementMs: Long) {
            delegate.onSeekBackIncrementChanged(seekBackIncrementMs)
        }

        override fun onSeekForwardIncrementChanged(seekForwardIncrementMs: Long) {
            delegate.onSeekForwardIncrementChanged(seekForwardIncrementMs)
        }

        override fun onMaxSeekToPreviousPositionChanged(maxSeekToPreviousPositionMs: Long) {
            delegate.onMaxSeekToPreviousPositionChanged(maxSeekToPreviousPositionMs)
        }

        override fun onAudioSessionIdChanged(audioSessionId: Int) {
            delegate.onAudioSessionIdChanged(audioSessionId)
        }

        override fun onAudioAttributesChanged(audioAttributes: AudioAttributes) {
            delegate.onAudioAttributesChanged(audioAttributes)
        }

        override fun onVolumeChanged(volume: Float) {
            delegate.onVolumeChanged(volume)
        }

        override fun onSkipSilenceEnabledChanged(skipSilenceEnabled: Boolean) {
            delegate.onSkipSilenceEnabledChanged(skipSilenceEnabled)
        }

        override fun onDeviceInfoChanged(deviceInfo: DeviceInfo) {
            delegate.onDeviceInfoChanged(deviceInfo)
        }

        override fun onDeviceVolumeChanged(volume: Int, muted: Boolean) {
            delegate.onDeviceVolumeChanged(volume, muted)
        }

        override fun onVideoSizeChanged(videoSize: VideoSize) {
            delegate.onVideoSizeChanged(videoSize)
        }

        override fun onSurfaceSizeChanged(width: Int, height: Int) {
            delegate.onSurfaceSizeChanged(width, height)
        }

        override fun onRenderedFirstFrame() {
            delegate.onRenderedFirstFrame()
        }

        override fun onCues(cues: List<Cue>) {
            delegate.onCues(cues)
        }

        override fun onCues(cueGroup: CueGroup) {
            delegate.onCues(cueGroup)
        }

        override fun onMetadata(metadata: Metadata) {
            delegate.onMetadata(metadata)
        }
    }
}
