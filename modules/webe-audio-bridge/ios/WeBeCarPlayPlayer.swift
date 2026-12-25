import AVFoundation
import Foundation
import MediaPlayer
import UIKit

final class WeBeCarPlayPlayer: NSObject {
  static let shared = WeBeCarPlayPlayer()

  enum ActiveMode {
    case idle
    case live
    case episode
  }

  private var player: AVPlayer?
  private let liveMetadataObserver: WeBeLiveMetadataObserver
  private var remoteCommandTargets: [(command: MPRemoteCommand, target: Any)] = []
  private var timeObserverToken: Any?
  private var endObserver: NSObjectProtocol?
  private var prefetchTimer: Timer?

  private(set) var mode: ActiveMode = .idle
  private(set) var currentLiveTitle: String = "WeBe Radio"
  private(set) var currentLiveArtist: String = "In diretta"
  private(set) var currentLiveArtworkUrl: String?
  private var hasReceivedInBandMetadata = false
  private var lastInBandRawTitle: String?
  private var playbackSessionId = UUID()

  private var currentQueue: [CarPlayEpisode] = []
  private var currentQueueIndex = 0
  private var isOwnedByCarPlay = false

  var onPlaybackStarted: (([String: Any]) -> Void)?
  var onLiveMetadataUpdated: ((String, String, String?) -> Void)?

  private override init() {
    var emitHandler: ((String, String) -> Void)?
    self.liveMetadataObserver = WeBeLiveMetadataObserver { rawTitle, source in
      emitHandler?(rawTitle, source)
    }
    super.init()
    emitHandler = { [weak self] rawTitle, _ in
      self?.handleInBandLiveMetadata(rawTitle: rawTitle)
    }
  }

  func playLiveRadio() {
    DispatchQueue.main.async {
      guard let url = URL(string: WeBeCarPlayParser.liveHlsStreamUrl) else { return }

      let sessionId = UUID()
      self.playbackSessionId = sessionId
      self.mode = .live
      self.isOwnedByCarPlay = true
      self.hasReceivedInBandMetadata = false
      self.lastInBandRawTitle = nil
      self.currentQueue = []
      self.currentQueueIndex = 0

      self.onPlaybackStarted?([
        "kind": "radio",
        "title": self.currentLiveTitle,
        "artist": self.currentLiveArtist,
      ])

      self.activateAudioSession()
      let player = self.ensurePlayer()
      let item = AVPlayerItem(url: url)
      player.replaceCurrentItem(with: item)
      player.volume = WeBeCarPlayParser.liveGain
      self.liveMetadataObserver.attach(to: player)
      self.stopEpisodeObservers()
      self.installRemoteCommands(isLive: true)
      self.updateNowPlaying(
        title: self.currentLiveTitle,
        artist: self.currentLiveArtist,
        album: "WeBe Radio · In diretta",
        artworkUrl: self.currentLiveArtworkUrl,
        isLive: true,
        elapsed: nil,
        duration: nil,
        rate: 1.0,
        sessionId: sessionId
      )
      player.play()
      self.startLivePrefetchTimer(sessionId: sessionId)

      WeBeCarPlayCatalog.shared.fetchLiveTrackInfo(forceRefresh: true) { [weak self] info in
        DispatchQueue.main.async {
          guard let self,
                self.playbackSessionId == sessionId,
                self.isOwnedByCarPlay,
                self.mode == .live,
                !self.hasReceivedInBandMetadata,
                let info else {
            return
          }
          self.applyLiveTrackInfo(info, sessionId: sessionId)
        }
      }
    }
  }

  func playEpisode(_ episode: CarPlayEpisode, queue: [CarPlayEpisode]) {
    DispatchQueue.main.async {
      guard let url = URL(string: episode.audioUrl) else { return }

      let sessionId = UUID()
      self.playbackSessionId = sessionId
      self.mode = .episode
      self.isOwnedByCarPlay = true
      self.hasReceivedInBandMetadata = false
      self.lastInBandRawTitle = nil
      self.stopLivePrefetchTimer()
      self.liveMetadataObserver.detach()

      self.currentQueue = queue.isEmpty ? [episode] : queue
      self.currentQueueIndex = self.currentQueue.firstIndex(where: { $0.slug == episode.slug }) ?? 0

      self.onPlaybackStarted?([
        "kind": "episode",
        "slug": episode.slug,
        "title": episode.title,
        "artist": self.subtitle(for: episode),
      ])

      self.activateAudioSession()
      let player = self.ensurePlayer()
      self.stopEpisodeObservers()

      let item = AVPlayerItem(url: url)
      player.replaceCurrentItem(with: item)
      player.volume = 1
      self.installRemoteCommands(isLive: false)

      let resumeSeconds = WeBeCarPlayCatalog.shared.resumePositionSeconds(forSlug: episode.slug)
      if resumeSeconds > 0 {
        let target = CMTime(seconds: resumeSeconds, preferredTimescale: CMTimeScale(NSEC_PER_SEC))
        player.seek(to: target)
      }

      self.observeEpisodePlayback(episode: episode, item: item, sessionId: sessionId)
      self.updateNowPlaying(
        title: episode.title,
        artist: self.subtitle(for: episode),
        album: episode.podcastTitle.isEmpty ? "WeBe Radio" : episode.podcastTitle,
        artworkUrl: episode.artworkUrl,
        isLive: false,
        elapsed: resumeSeconds,
        duration: nil,
        rate: 1.0,
        sessionId: sessionId
      )
      player.play()
    }
  }

  func yieldToAppPlayer() {
    DispatchQueue.main.async {
      self.playbackSessionId = UUID()
      self.isOwnedByCarPlay = false
      self.mode = .idle
      self.hasReceivedInBandMetadata = false
      self.lastInBandRawTitle = nil
      self.stopLivePrefetchTimer()
      self.stopEpisodeObservers()
      self.liveMetadataObserver.detach()
      self.removeRemoteCommands()
      self.player?.pause()
      self.player?.replaceCurrentItem(with: nil)
    }
  }

  func updateExternalLiveMetadata(title: String, artist: String, artworkUrl: String?) {
    DispatchQueue.main.async {
      guard !self.isOwnedByCarPlay else { return }
      let nextTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
      let nextArtist = artist.trimmingCharacters(in: .whitespacesAndNewlines)
      self.currentLiveTitle = nextTitle.isEmpty ? "WeBe Radio" : nextTitle
      self.currentLiveArtist = nextArtist.isEmpty ? "In diretta" : nextArtist
      self.currentLiveArtworkUrl = artworkUrl
      self.onLiveMetadataUpdated?(self.currentLiveTitle, self.currentLiveArtist, self.currentLiveArtworkUrl)
    }
  }

  private func ensurePlayer() -> AVPlayer {
    if let existing = player {
      return existing
    }
    let created = AVPlayer()
    created.automaticallyWaitsToMinimizeStalling = true
    player = created
    return created
  }

  private func activateAudioSession() {
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playback, mode: .default)
      try session.setActive(true)
    } catch {
      // Best effort: system still allows playback when already configured.
    }
  }

  private func handleInBandLiveMetadata(rawTitle: String) {
    DispatchQueue.main.async {
      guard self.isOwnedByCarPlay, self.mode == .live else { return }
      if rawTitle == self.lastInBandRawTitle { return }
      self.lastInBandRawTitle = rawTitle
      self.hasReceivedInBandMetadata = true

      let sessionId = self.playbackSessionId
      WeBeCarPlayCatalog.shared.resolveLiveTrackInfo(fromIcyTitle: rawTitle) { [weak self] info in
        DispatchQueue.main.async {
          guard let self,
                self.playbackSessionId == sessionId,
                self.isOwnedByCarPlay,
                self.mode == .live,
                let info else {
            return
          }
          self.applyLiveTrackInfo(info, sessionId: sessionId)
        }
      }
    }
  }

  private func applyLiveTrackInfo(_ info: CarPlayLiveTrackInfo, sessionId: UUID) {
    let title = info.title.isEmpty ? "WeBe Radio" : info.title
    let artist = info.artist.isEmpty ? "In diretta" : info.artist
    let album = info.album.isEmpty ? "WeBe Radio · In diretta" : info.album

    currentLiveTitle = title
    currentLiveArtist = artist
    currentLiveArtworkUrl = info.coverUrl
    onLiveMetadataUpdated?(title, artist, info.coverUrl)

    let rate = player?.rate ?? 1.0
    updateNowPlaying(
      title: title,
      artist: artist,
      album: album,
      artworkUrl: info.coverUrl,
      isLive: true,
      elapsed: nil,
      duration: nil,
      rate: rate,
      sessionId: sessionId
    )
  }

  private func startLivePrefetchTimer(sessionId: UUID) {
    stopLivePrefetchTimer()
    prefetchTimer = Timer.scheduledTimer(withTimeInterval: 10.0, repeats: true) { [weak self] _ in
      guard let self,
            self.playbackSessionId == sessionId,
            self.isOwnedByCarPlay,
            self.mode == .live else {
        return
      }
      if self.hasReceivedInBandMetadata {
        WeBeCarPlayCatalog.shared.prefetchCoverForStatus()
      } else {
        WeBeCarPlayCatalog.shared.fetchLiveTrackInfo(forceRefresh: true) { [weak self] info in
          DispatchQueue.main.async {
            guard let self,
                  self.playbackSessionId == sessionId,
                  self.isOwnedByCarPlay,
                  self.mode == .live,
                  !self.hasReceivedInBandMetadata,
                  let info else {
              return
            }
            self.applyLiveTrackInfo(info, sessionId: sessionId)
          }
        }
      }
    }
  }

  private func stopLivePrefetchTimer() {
    prefetchTimer?.invalidate()
    prefetchTimer = nil
  }

  private func observeEpisodePlayback(episode: CarPlayEpisode, item: AVPlayerItem, sessionId: UUID) {
    guard let player else { return }
    let interval = CMTime(seconds: 5.0, preferredTimescale: CMTimeScale(NSEC_PER_SEC))
    timeObserverToken = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self, weak item, weak player] currentTime in
      guard let self,
            self.playbackSessionId == sessionId,
            self.isOwnedByCarPlay,
            self.mode == .episode,
            let item,
            let player else {
        return
      }
      let pos = max(0, currentTime.seconds.isFinite ? currentTime.seconds : 0)
      let dur = (item.duration.seconds.isFinite && item.duration.seconds > 0) ? item.duration.seconds : 0
      WeBeCarPlayCatalog.shared.saveEpisodePosition(slug: episode.slug, positionSeconds: pos, durationSeconds: dur)

      var info = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
      info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = pos
      if dur > 0 {
        info[MPMediaItemPropertyPlaybackDuration] = dur
      }
      info[MPNowPlayingInfoPropertyPlaybackRate] = player.rate
      MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    endObserver = NotificationCenter.default.addObserver(
      forName: .AVPlayerItemDidPlayToEndTime,
      object: item,
      queue: .main
    ) { [weak self, weak item] _ in
      guard let self,
            self.playbackSessionId == sessionId,
            self.isOwnedByCarPlay,
            self.mode == .episode else {
        return
      }
      let dur = (item?.duration.seconds.isFinite == true) ? (item?.duration.seconds ?? 0) : 0
      WeBeCarPlayCatalog.shared.saveEpisodePosition(slug: episode.slug, positionSeconds: dur, durationSeconds: dur)
      self.skipToAdjacentEpisode(offset: 1)
    }
  }

  private func stopEpisodeObservers() {
    if let token = timeObserverToken {
      player?.removeTimeObserver(token)
      timeObserverToken = nil
    }
    if let observer = endObserver {
      NotificationCenter.default.removeObserver(observer)
      endObserver = nil
    }
  }

  private func skipToAdjacentEpisode(offset: Int) {
    guard mode == .episode, !currentQueue.isEmpty else { return }
    let nextIndex = currentQueueIndex + offset
    guard currentQueue.indices.contains(nextIndex) else {
      player?.pause()
      return
    }
    playEpisode(currentQueue[nextIndex], queue: currentQueue)
  }

  private func installRemoteCommands(isLive: Bool) {
    removeRemoteCommands()
    let center = MPRemoteCommandCenter.shared()

    addCommandTarget(center.playCommand) { [weak self] _ in
      guard let self, self.isOwnedByCarPlay, let player = self.player else { return .commandFailed }
      player.play()
      self.refreshPlaybackRate(player.rate > 0 ? player.rate : 1.0)
      return .success
    }

    addCommandTarget(center.pauseCommand) { [weak self] _ in
      guard let self, self.isOwnedByCarPlay, let player = self.player else { return .commandFailed }
      player.pause()
      self.refreshPlaybackRate(0.0)
      return .success
    }

    addCommandTarget(center.togglePlayPauseCommand) { [weak self] _ in
      guard let self, self.isOwnedByCarPlay, let player = self.player else { return .commandFailed }
      if player.timeControlStatus == .playing {
        player.pause()
        self.refreshPlaybackRate(0.0)
      } else {
        player.play()
        self.refreshPlaybackRate(player.rate > 0 ? player.rate : 1.0)
      }
      return .success
    }

    center.skipBackwardCommand.isEnabled = !isLive
    center.skipForwardCommand.isEnabled = !isLive
    center.nextTrackCommand.isEnabled = !isLive && currentQueue.count > 1
    center.previousTrackCommand.isEnabled = !isLive && currentQueue.count > 1
    center.changePlaybackPositionCommand.isEnabled = !isLive

    if !isLive {
      center.skipBackwardCommand.preferredIntervals = [15]
      center.skipForwardCommand.preferredIntervals = [30]

      addCommandTarget(center.skipBackwardCommand) { [weak self] _ in
        self?.seekBy(seconds: -15)
        return .success
      }
      addCommandTarget(center.skipForwardCommand) { [weak self] _ in
        self?.seekBy(seconds: 30)
        return .success
      }
      addCommandTarget(center.nextTrackCommand) { [weak self] _ in
        self?.skipToAdjacentEpisode(offset: 1)
        return .success
      }
      addCommandTarget(center.previousTrackCommand) { [weak self] _ in
        self?.skipToAdjacentEpisode(offset: -1)
        return .success
      }
      addCommandTarget(center.changePlaybackPositionCommand) { [weak self] event in
        guard let posEvent = event as? MPChangePlaybackPositionCommandEvent,
              let self, self.isOwnedByCarPlay, let player = self.player else {
          return .commandFailed
        }
        let target = CMTime(seconds: max(0, posEvent.positionTime), preferredTimescale: CMTimeScale(NSEC_PER_SEC))
        player.seek(to: target)
        return .success
      }
    }
  }

  private func seekBy(seconds: Double) {
    guard isOwnedByCarPlay, let player else { return }
    let current = player.currentTime().seconds
    let safeCurrent = current.isFinite ? current : 0
    let targetSeconds = max(0, safeCurrent + seconds)
    let target = CMTime(seconds: targetSeconds, preferredTimescale: CMTimeScale(NSEC_PER_SEC))
    player.seek(to: target)
  }

  private func addCommandTarget(_ command: MPRemoteCommand, handler: @escaping (MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus) {
    command.isEnabled = true
    let token = command.addTarget(handler: handler)
    remoteCommandTargets.append((command, token))
  }

  private func removeRemoteCommands() {
    for entry in remoteCommandTargets {
      entry.command.removeTarget(entry.target)
    }
    remoteCommandTargets.removeAll()
  }

  private func refreshPlaybackRate(_ rate: Float) {
    var info = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
    info[MPNowPlayingInfoPropertyPlaybackRate] = rate
    if let player {
      let current = player.currentTime().seconds
      if current.isFinite && mode == .episode {
        info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = max(0, current)
      }
    }
    MPNowPlayingInfoCenter.default().nowPlayingInfo = info
  }

  private func updateNowPlaying(
    title: String,
    artist: String,
    album: String,
    artworkUrl: String?,
    isLive: Bool,
    elapsed: Double?,
    duration: Double?,
    rate: Float,
    sessionId: UUID
  ) {
    var info: [String: Any] = [
      MPMediaItemPropertyTitle: title,
      MPMediaItemPropertyArtist: artist,
      MPMediaItemPropertyAlbumTitle: album,
      MPNowPlayingInfoPropertyIsLiveStream: isLive,
      MPNowPlayingInfoPropertyPlaybackRate: rate,
      MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
    ]
    if let elapsed, !isLive {
      info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = elapsed
    }
    if let duration, duration > 0, !isLive {
      info[MPMediaItemPropertyPlaybackDuration] = duration
    }
    MPNowPlayingInfoCenter.default().nowPlayingInfo = info

    WeBeCarPlayCatalog.shared.fetchImage(urlString: artworkUrl) { [weak self] image in
      guard let self,
            self.playbackSessionId == sessionId,
            self.isOwnedByCarPlay,
            let image else {
        return
      }
      var updated = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? info
      updated[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
      MPNowPlayingInfoCenter.default().nowPlayingInfo = updated
    }
  }

  private func subtitle(for episode: CarPlayEpisode) -> String {
    if !episode.schoolName.isEmpty && !episode.podcastTitle.isEmpty {
      return "\(episode.podcastTitle) · \(episode.schoolName)"
    }
    return !episode.podcastTitle.isEmpty ? episode.podcastTitle : (!episode.schoolName.isEmpty ? episode.schoolName : "WeBe Radio")
  }
}
