import AVFoundation
import ExpoModulesCore
import Foundation

private enum WeBeBridgeEvents {
  static let timedMetadata = "onTimedMetadata"
  static let carPlayPlaybackStarted = "onCarPlayPlaybackStarted"
  static let systemVolume = "onSystemVolumeChange"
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

  private let systemVolume = WeBeSystemVolume()

  public func definition() -> ModuleDefinition {
    Name("WeBeAudioBridge")

    Events(
      WeBeBridgeEvents.timedMetadata,
      WeBeBridgeEvents.carPlayPlaybackStarted,
      WeBeBridgeEvents.systemVolume
    )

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

    Function("getSystemVolume") { () -> Double? in
      self.systemVolume.current
    }

    OnStartObserving(WeBeBridgeEvents.systemVolume) {
      self.systemVolume.start { [weak self] volume in
        self?.sendEvent(WeBeBridgeEvents.systemVolume, ["volume": volume])
      }
    }

    OnStopObserving(WeBeBridgeEvents.systemVolume) {
      self.systemVolume.stop()
    }

    View(WeBeVolumeView.self) {
      Prop("trackColor") { (view: WeBeVolumeView, color: UIColor) in
        view.setTrackColor(color)
      }

      Prop("remainingTrackColor") { (view: WeBeVolumeView, color: UIColor) in
        view.setRemainingTrackColor(color)
      }
    }

    OnDestroy {
      self.systemVolume.stop()
      self.metadataObserver.detach()
      WeBeCarPlayPlayer.shared.onPlaybackStarted = nil
    }
  }
}
