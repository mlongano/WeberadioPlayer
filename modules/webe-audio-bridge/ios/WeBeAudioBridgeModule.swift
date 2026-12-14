import AVFoundation
import ExpoModulesCore
import Foundation

private enum WeBeBridgeEvents {
  static let timedMetadata = "onTimedMetadata"
  static let carPlayPlaybackStarted = "onCarPlayPlaybackStarted"
}

public class WeBeAudioBridgeModule: Module {
  private lazy var metadataObserver = WeBeLiveMetadataObserver { [weak self] rawTitle, source in
    self?.sendEvent(
      WeBeBridgeEvents.timedMetadata,
      [
        "rawTitle": rawTitle,
        "source": source,
        "timestamp": Date().timeIntervalSince1970 * 1000.0,
      ]
    )
  }

  public func definition() -> ModuleDefinition {
    Name("WeBeAudioBridge")

    Events(WeBeBridgeEvents.timedMetadata, WeBeBridgeEvents.carPlayPlaybackStarted)

    OnCreate {
      #if canImport(CarPlay) && !targetEnvironment(macCatalyst)
      // Preserve WeBeCarPlaySceneDelegate in static-linked App Store binaries.
      _ = WeBeCarPlaySceneDelegate.self
      #endif
      WeBeCarPlayPlayer.shared.onPlaybackStarted = { [weak self] payload in
        self?.sendEvent(WeBeBridgeEvents.carPlayPlaybackStarted, payload)
      }
    }

    Function("attachLiveMetadata") { (playerRef: SharedRef<AVPlayer>) -> Bool in
      self.metadataObserver.attach(to: playerRef.ref)
      return true
    }

    Function("detachLiveMetadata") {
      self.metadataObserver.detach()
    }

    Function("notifyAppPlaybackStarted") {
      DispatchQueue.main.async {
        WeBeCarPlayPlayer.shared.yieldToAppPlayer()
      }
    }

    Function("updateCarPlayLiveMetadata") { (title: String, artist: String, artworkUrl: String?) in
      WeBeCarPlayPlayer.shared.updateExternalLiveMetadata(
        title: title,
        artist: artist,
        artworkUrl: artworkUrl
      )
    }

    OnDestroy {
      self.metadataObserver.detach()
      WeBeCarPlayPlayer.shared.onPlaybackStarted = nil
    }
  }
}
