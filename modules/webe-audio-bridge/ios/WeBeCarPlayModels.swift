import Foundation

struct CarPlayEpisode {
  let slug: String
  let title: String
  let description: String
  let date: String
  let audioUrl: String
  let artworkUrl: String?
  let podcastTitle: String
  let podcastSlug: String
  let schoolName: String
}

struct CarPlayPodcast {
  let slug: String
  let title: String
  let description: String
  let artworkUrl: String?
  let schoolName: String
}

struct CarPlaySchool {
  let slug: String
  let name: String
  let shortName: String
  let artworkUrl: String?
}

struct CarPlayLiveTrackInfo {
  let title: String
  let artist: String
  let album: String
  let year: String
  let coverUrl: String?
  let listeners: Int
}

enum WeBeCarPlayParser {
  static let defaultStrapiBaseUrl = "https://api.webe.radio"
  static let liveHlsStreamUrl = "https://stream.webe.radio/hls/live.m3u8"
  /// -10 dB: the stream is mastered louder than the episodes. Same as LIVE_GAIN in ExpoAudioEngine.ts.
  static let liveGain: Float = 0.316
  static let icecastStatusUrl = "https://stream.webe.radio/status-json.xsl"
  static let itunesSearchUrl = "https://itunes.apple.com/search"

  private static let allowedArtworkHosts: Set<String> = [
    "api.webe.radio",
    "webe.radio",
    "stream.webe.radio",
    "coverartarchive.org",
    "archive.org",
  ]

  static func resolveMediaUrl(baseUrl: String = defaultStrapiBaseUrl, rawUrl: String?) -> String? {
    let trimmed = (rawUrl ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return nil }
    let lower = trimmed.lowercased()
    let candidate: String
    if lower.hasPrefix("http://") || lower.hasPrefix("https://") {
      candidate = trimmed
    } else {
      let normalizedBase = baseUrl
        .trimmingCharacters(in: .whitespacesAndNewlines)
        .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
      let normalizedPath = trimmed.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
      guard !normalizedPath.isEmpty else { return nil }
      candidate = "\(normalizedBase)/\(normalizedPath)"
    }
    guard let parsed = URL(string: candidate),
          let scheme = parsed.scheme?.lowercased(),
          scheme == "http" || scheme == "https",
          let host = parsed.host,
          !host.isEmpty else {
      return nil
    }
    return candidate
  }

  static func isRasterImageUrl(_ urlString: String?) -> Bool {
    let trimmed = (urlString ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let lower = trimmed.lowercased()
    guard lower.hasPrefix("http://") || lower.hasPrefix("https://") else {
      return false
    }
    let cleanPath = lower.components(separatedBy: "?").first?.components(separatedBy: "#").first ?? lower
    return !cleanPath.hasSuffix(".svg") && !cleanPath.hasSuffix(".svgz")
  }

  static func isAllowedArtworkUrl(_ urlString: String?) -> Bool {
    guard isRasterImageUrl(urlString),
          let raw = urlString?.trimmingCharacters(in: .whitespacesAndNewlines),
          let url = URL(string: raw),
          let host = url.host?.lowercased() else {
      return false
    }
    return allowedArtworkHosts.contains(host) || host.hasSuffix(".mzstatic.com")
  }

  static func parseIcyStreamTitle(_ rawTitle: String, listeners: Int = 0) -> CarPlayLiveTrackInfo? {
    let trimmed = rawTitle.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, trimmed.caseInsensitiveCompare("WeBe Radio") != .orderedSame else {
      return nil
    }
    let parts = trimmed.components(separatedBy: " - ").map {
      $0.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    return CarPlayLiveTrackInfo(
      title: parts.indices.contains(0) ? parts[0] : "",
      artist: parts.indices.contains(1) ? parts[1] : "",
      album: parts.indices.contains(3) ? parts[3] : "",
      year: parts.indices.contains(2) ? parts[2] : "",
      coverUrl: nil,
      listeners: max(0, listeners)
    )
  }

  static func parseEpisodesJson(_ data: Data, strapiBaseUrl: String = defaultStrapiBaseUrl) -> [CarPlayEpisode] {
    guard let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          let items = root["data"] as? [[String: Any]] else {
      return []
    }

    var episodes: [CarPlayEpisode] = []
    episodes.reserveCapacity(items.count)

    for obj in items {
      let slug = stringValue(obj["slug"])
      let title = stringValue(obj["title"])
      let audioObj = obj["audio"] as? [String: Any]
      guard let audioUrl = resolveMediaUrl(baseUrl: strapiBaseUrl, rawUrl: audioObj?["url"] as? String),
            !slug.isEmpty, !title.isEmpty, !audioUrl.isEmpty else {
        continue
      }

      let description = stringValue(obj["description"])
      let date = stringValue(obj["date"])

      let coverObj = obj["cover"] as? [String: Any]
      let coverUrl = resolveMediaUrl(baseUrl: strapiBaseUrl, rawUrl: coverObj?["url"] as? String)
        .flatMap { isRasterImageUrl($0) ? $0 : nil }

      let podcastObj = obj["podcast"] as? [String: Any]
      let podcastTitle = stringValue(podcastObj?["title"])
      let podcastSlug = stringValue(podcastObj?["slug"])
      let podcastCoverObj = podcastObj?["cover"] as? [String: Any]
      let podcastCoverUrl = resolveMediaUrl(baseUrl: strapiBaseUrl, rawUrl: podcastCoverObj?["url"] as? String)
        .flatMap { isRasterImageUrl($0) ? $0 : nil }

      let schoolName = extractFirstSchoolName(obj["schools"] as? [[String: Any]])

      episodes.append(
        CarPlayEpisode(
          slug: slug,
          title: title,
          description: description,
          date: date,
          audioUrl: audioUrl,
          artworkUrl: coverUrl ?? podcastCoverUrl,
          podcastTitle: podcastTitle,
          podcastSlug: podcastSlug,
          schoolName: schoolName
        )
      )
    }

    return episodes
  }

  static func parsePodcastsJson(_ data: Data, strapiBaseUrl: String = defaultStrapiBaseUrl) -> [CarPlayPodcast] {
    guard let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          let items = root["data"] as? [[String: Any]] else {
      return []
    }

    var podcasts: [CarPlayPodcast] = []
    podcasts.reserveCapacity(items.count)

    for obj in items {
      let slug = stringValue(obj["slug"])
      let title = stringValue(obj["title"])
      guard !slug.isEmpty, !title.isEmpty else { continue }

      let description = stringValue(obj["description"])
      let coverObj = obj["cover"] as? [String: Any]
      let artworkUrl = resolveMediaUrl(baseUrl: strapiBaseUrl, rawUrl: coverObj?["url"] as? String)
        .flatMap { isRasterImageUrl($0) ? $0 : nil }
      let schoolName = extractFirstSchoolName(obj["schools"] as? [[String: Any]])

      podcasts.append(
        CarPlayPodcast(
          slug: slug,
          title: title,
          description: description,
          artworkUrl: artworkUrl,
          schoolName: schoolName
        )
      )
    }

    return podcasts
  }

  static func parseSchoolsJson(_ data: Data, strapiBaseUrl: String = defaultStrapiBaseUrl) -> [CarPlaySchool] {
    guard let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          let items = root["data"] as? [[String: Any]] else {
      return []
    }

    var schools: [CarPlaySchool] = []
    schools.reserveCapacity(items.count)

    for obj in items {
      let slug = stringValue(obj["slug"])
      let name = stringValue(obj["name"])
      guard !slug.isEmpty, !name.isEmpty else { continue }

      let shortNameRaw = stringValue(obj["short_name"])
      let shortName = shortNameRaw.isEmpty ? name : shortNameRaw
      let logoObj = obj["logo"] as? [String: Any]
      let artworkUrl = resolveMediaUrl(baseUrl: strapiBaseUrl, rawUrl: logoObj?["url"] as? String)
        .flatMap { isRasterImageUrl($0) ? $0 : nil }

      schools.append(
        CarPlaySchool(
          slug: slug,
          name: name,
          shortName: shortName,
          artworkUrl: artworkUrl
        )
      )
    }

    return schools
  }

  static func parseIcecastStatusJson(_ data: Data) -> CarPlayLiveTrackInfo? {
    guard let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          let icestats = root["icestats"] as? [String: Any],
          let sourceAny = icestats["source"] else {
      return nil
    }

    let primarySource: [String: Any]?
    if let single = sourceAny as? [String: Any] {
      primarySource = single
    } else if let list = sourceAny as? [[String: Any]] {
      primarySource = list.first(where: { !stringValue($0["title"]).isEmpty }) ?? list.first
    } else {
      primarySource = nil
    }

    guard let source = primarySource else {
      return nil
    }

    let rawTitle = stringValue(source["title"])
    let listeners = max(0, (source["listeners"] as? NSNumber)?.intValue ?? 0)
    if let parsed = parseIcyStreamTitle(rawTitle, listeners: listeners) {
      return parsed
    }

    return CarPlayLiveTrackInfo(
      title: "",
      artist: "",
      album: "",
      year: "",
      coverUrl: nil,
      listeners: listeners
    )
  }

  static func parseItunesCoverJson(_ data: Data) -> String? {
    guard let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          let results = root["results"] as? [[String: Any]],
          let first = results.first else {
      return nil
    }

    let rawUrl = stringValue(first["artworkUrl100"])
    guard !rawUrl.isEmpty else { return nil }
    let upgraded = rawUrl
      .replacingOccurrences(of: "100x100bb", with: "600x600bb")
      .replacingOccurrences(of: "100x100", with: "600x600")
    guard upgraded.lowercased().hasPrefix("https://"), isRasterImageUrl(upgraded) else {
      return nil
    }
    return upgraded
  }

  private static func extractFirstSchoolName(_ schools: [[String: Any]]?) -> String {
    guard let first = schools?.first else { return "" }
    let shortName = stringValue(first["short_name"])
    return shortName.isEmpty ? stringValue(first["name"]) : shortName
  }

  private static func stringValue(_ raw: Any?) -> String {
    guard let str = raw as? String else { return "" }
    return str.trimmingCharacters(in: .whitespacesAndNewlines)
  }
}
