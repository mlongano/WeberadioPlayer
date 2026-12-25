import AVFoundation
import ExpoModulesCore
import MediaPlayer
import UIKit

/// Watches the volume of the device. Apple lets apps read it but not set it.
final class WeBeSystemVolume {
  private var observation: NSKeyValueObservation?

  var current: Double {
    Double(AVAudioSession.sharedInstance().outputVolume)
  }

  func start(onChange: @escaping (Double) -> Void) {
    observation = AVAudioSession.sharedInstance().observe(\.outputVolume, options: [.new]) { session, _ in
      let volume = Double(session.outputVolume)
      DispatchQueue.main.async { onChange(volume) }
    }
  }

  func stop() {
    observation?.invalidate()
    observation = nil
  }
}

/// Apple's own volume slider, the only one that can change the device volume, in the app colours.
final class WeBeVolumeView: ExpoView {
  private let volumeView = MPVolumeView()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    addSubview(volumeView)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let height = min(bounds.height, max(volumeView.sizeThatFits(bounds.size).height, 34))
    volumeView.frame = CGRect(x: 0, y: (bounds.height - height) / 2, width: bounds.width, height: height)
  }

  func setTrackColor(_ color: UIColor) {
    volumeView.setMinimumVolumeSliderImage(Self.track(color), for: .normal)
    volumeView.setVolumeThumbImage(Self.circle(color, diameter: 20), for: .normal)
  }

  func setRemainingTrackColor(_ color: UIColor) {
    volumeView.setMaximumVolumeSliderImage(Self.track(color), for: .normal)
  }

  private static func circle(_ color: UIColor, diameter: CGFloat) -> UIImage {
    let size = CGSize(width: diameter, height: diameter)
    return UIGraphicsImageRenderer(size: size).image { context in
      color.setFill()
      context.cgContext.fillEllipse(in: CGRect(origin: .zero, size: size))
    }
  }

  private static func track(_ color: UIColor) -> UIImage {
    circle(color, diameter: 4)
      .resizableImage(withCapInsets: UIEdgeInsets(top: 0, left: 2, bottom: 0, right: 2), resizingMode: .stretch)
  }
}
