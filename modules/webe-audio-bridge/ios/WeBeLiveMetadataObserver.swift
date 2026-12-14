import AVFoundation
import Foundation

final class WeBeLiveMetadataObserver: NSObject, AVPlayerItemMetadataOutputPushDelegate {
  private weak var observedPlayer: AVPlayer?
  private weak var observedItem: AVPlayerItem?
  private var currentOutput: AVPlayerItemMetadataOutput?
  private var itemObservation: NSKeyValueObservation?
  private var lastEmittedTitle: String?
  private var generation: UInt64 = 0
  private let onTitle: (String, String) -> Void

  init(onTitle: @escaping (String, String) -> Void) {
    self.onTitle = onTitle
    super.init()
  }

  func attach(to player: AVPlayer) {
    performOnMain { [weak self, weak player] in
      guard let self, let player else { return }
      self.detachOnMain()
      self.generation &+= 1
      let activeGeneration = self.generation
      self.observedPlayer = player

      self.itemObservation = player.observe(\.currentItem, options: [.initial, .new]) { [weak self, weak player] _, _ in
        self?.performOnMain {
          guard let self, self.generation == activeGeneration, let player else { return }
          self.attachOutput(to: player.currentItem)
        }
      }
    }
  }

  func detach() {
    performOnMain { [weak self] in
      self?.detachOnMain()
    }
  }

  private func detachOnMain() {
    generation &+= 1
    itemObservation?.invalidate()
    itemObservation = nil
    detachOutputFromCurrentItem()
    observedPlayer = nil
    lastEmittedTitle = nil
  }

  private func attachOutput(to item: AVPlayerItem?) {
    if observedItem === item && currentOutput != nil {
      return
    }
    detachOutputFromCurrentItem()
    guard let item else {
      return
    }

    let output = AVPlayerItemMetadataOutput(identifiers: nil)
    output.setDelegate(self, queue: .main)
    output.advanceIntervalForDelegateInvocation = 0
    item.add(output)

    observedItem = item
    currentOutput = output
  }

  private func detachOutputFromCurrentItem() {
    if let item = observedItem, let output = currentOutput {
      item.remove(output)
    }
    observedItem = nil
    currentOutput = nil
  }

  func metadataOutput(
    _ output: AVPlayerItemMetadataOutput,
    didOutputTimedMetadataGroups groups: [AVTimedMetadataGroup],
    from track: AVPlayerItemTrack?
  ) {
    guard output === currentOutput else {
      return
    }

    for group in groups {
      for item in group.items {
        let isTitleItem =
          item.commonKey == .commonKeyTitle ||
          item.identifier == .id3MetadataTitleDescription ||
          item.identifier == .icyMetadataStreamTitle ||
          (item.key as? String) == "TIT2"

        guard isTitleItem else {
          continue
        }

        let rawTitle = (item.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !rawTitle.isEmpty, rawTitle.caseInsensitiveCompare("WeBe Radio") != .orderedSame else {
          continue
        }

        if rawTitle == lastEmittedTitle {
          continue
        }

        lastEmittedTitle = rawTitle
        let source = item.identifier == .icyMetadataStreamTitle
          ? "ios-avplayer-icy"
          : "ios-avplayer-id3"
        onTitle(rawTitle, source)
      }
    }
  }

  private func performOnMain(_ block: @escaping () -> Void) {
    if Thread.isMainThread {
      block()
    } else {
      DispatchQueue.main.async(execute: block)
    }
  }
}
