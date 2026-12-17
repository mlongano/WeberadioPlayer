import Foundation
import UIKit

final class WeBeCarPlayCatalog {
  static let shared = WeBeCarPlayCatalog()

  private struct TimedValue<T> {
    let value: T
    let fetchedAt: Date
  }

  private let lock = NSLock()
  private let session: URLSession
  private let imageCache = NSCache<NSString, UIImage>()
  private let coverUrlCache = NSCache<NSString, NSString>()

  private var recentEpisodesCache: TimedValue<[CarPlayEpisode]>?
  private var podcastsCache: TimedValue<[CarPlayPodcast]>?
  private var schoolsCache: TimedValue<[CarPlaySchool]>?
  private var podcastEpisodesCache: [String: TimedValue<[CarPlayEpisode]>] = [:]
  private var schoolEpisodesCache: [String: TimedValue<[CarPlayEpisode]>] = [:]
  private var liveInfoCache: TimedValue<CarPlayLiveTrackInfo>?

  private let catalogTtlSeconds: TimeInterval = 5 * 60
  private let liveTtlSeconds: TimeInterval = 10
  private let positionPrefix = "webe_carplay_ep_pos:"
  private let minResumeSaveSeconds: Double = 3
  private let completedThresholdSeconds: Double = 15

  private init() {
    let config = URLSessionConfiguration.default
    config.timeoutIntervalForRequest = 10
    config.timeoutIntervalForResource = 15
    config.requestCachePolicy = .reloadIgnoringLocalCacheData
    session = URLSession(configuration: config)
    imageCache.countLimit = 80
    coverUrlCache.countLimit = 100
  }

  func fetchRecentEpisodes(completion: @escaping ([CarPlayEpisode]) -> Void) {
    lock.lock()
    if let cached = recentEpisodesCache, Date().timeIntervalSince(cached.fetchedAt) < catalogTtlSeconds {
      lock.unlock()
      completion(cached.value)
      return
    }
    lock.unlock()

    guard let url = buildEpisodesUrl(pageSize: 30) else {
      completion([])
      return
    }
    fetchData(url: url) { [weak self] data in
      guard let self else { return }
      guard let data else {
        self.lock.lock()
        let fallback = self.recentEpisodesCache?.value ?? []
        self.lock.unlock()
        completion(fallback)
        return
      }
      let parsed = WeBeCarPlayParser.parseEpisodesJson(data)
      self.lock.lock()
      self.recentEpisodesCache = TimedValue(value: parsed, fetchedAt: Date())
      self.lock.unlock()
      completion(parsed)
    }
  }

  func fetchPodcasts(completion: @escaping ([CarPlayPodcast]) -> Void) {
    lock.lock()
    if let cached = podcastsCache, Date().timeIntervalSince(cached.fetchedAt) < catalogTtlSeconds {
      lock.unlock()
      completion(cached.value)
      return
    }
    lock.unlock()

    let urlString = "\(WeBeCarPlayParser.defaultStrapiBaseUrl)/api/podcasts" +
      "?pagination%5Bpage%5D=1&pagination%5BpageSize%5D=50&sort%5B0%5D=date%3Adesc" +
      "&fields%5B0%5D=title&fields%5B1%5D=slug&fields%5B2%5D=description" +
      "&populate%5Bcover%5D%5Bfields%5D%5B0%5D=url" +
      "&populate%5Bschools%5D%5Bfields%5D%5B0%5D=name&populate%5Bschools%5D%5Bfields%5D%5B1%5D=short_name" +
      "&filters%5Bepisodes%5D%5Baudio%5D%5Bid%5D%5B%24notNull%5D=true"

    guard let url = URL(string: urlString) else {
      completion([])
      return
    }
    fetchData(url: url) { [weak self] data in
      guard let self else { return }
      guard let data else {
        self.lock.lock()
        let fallback = self.podcastsCache?.value ?? []
        self.lock.unlock()
        completion(fallback)
        return
      }
      let parsed = WeBeCarPlayParser.parsePodcastsJson(data)
      self.lock.lock()
      self.podcastsCache = TimedValue(value: parsed, fetchedAt: Date())
      self.lock.unlock()
      completion(parsed)
    }
  }

  func fetchSchools(completion: @escaping ([CarPlaySchool]) -> Void) {
    lock.lock()
    if let cached = schoolsCache, Date().timeIntervalSince(cached.fetchedAt) < catalogTtlSeconds {
      lock.unlock()
      completion(cached.value)
      return
    }
    lock.unlock()

    let urlString = "\(WeBeCarPlayParser.defaultStrapiBaseUrl)/api/schools" +
      "?pagination%5Bpage%5D=1&pagination%5BpageSize%5D=50&sort%5B0%5D=name%3Aasc" +
      "&fields%5B0%5D=name&fields%5B1%5D=short_name&fields%5B2%5D=slug" +
      "&populate%5Blogo%5D%5Bfields%5D%5B0%5D=url" +
      "&filters%5Bepisodes%5D%5Baudio%5D%5Bid%5D%5B%24notNull%5D=true"

    guard let url = URL(string: urlString) else {
      completion([])
      return
    }
    fetchData(url: url) { [weak self] data in
      guard let self else { return }
      guard let data else {
        self.lock.lock()
        let fallback = self.schoolsCache?.value ?? []
        self.lock.unlock()
        completion(fallback)
        return
      }
      let parsed = WeBeCarPlayParser.parseSchoolsJson(data)
      self.lock.lock()
      self.schoolsCache = TimedValue(value: parsed, fetchedAt: Date())
      self.lock.unlock()
      completion(parsed)
    }
  }

  func fetchEpisodes(forPodcastSlug slug: String, completion: @escaping ([CarPlayEpisode]) -> Void) {
    lock.lock()
    if let cached = podcastEpisodesCache[slug], Date().timeIntervalSince(cached.fetchedAt) < catalogTtlSeconds {
      lock.unlock()
      completion(cached.value)
      return
    }
    lock.unlock()

    let encoded = slug.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? slug
    guard let url = buildEpisodesUrl(
      pageSize: 50,
      extraFilter: "filters%5Bpodcast%5D%5Bslug%5D%5B%24eq%5D=\(encoded)"
    ) else {
      completion([])
      return
    }
    fetchData(url: url) { [weak self] data in
      guard let self else { return }
      guard let data else {
        self.lock.lock()
        let fallback = self.podcastEpisodesCache[slug]?.value ?? []
        self.lock.unlock()
        completion(fallback)
        return
      }
      let parsed = WeBeCarPlayParser.parseEpisodesJson(data)
      self.lock.lock()
      self.podcastEpisodesCache[slug] = TimedValue(value: parsed, fetchedAt: Date())
      self.lock.unlock()
      completion(parsed)
    }
  }

  func fetchEpisodes(forSchoolSlug slug: String, completion: @escaping ([CarPlayEpisode]) -> Void) {
    lock.lock()
    if let cached = schoolEpisodesCache[slug], Date().timeIntervalSince(cached.fetchedAt) < catalogTtlSeconds {
      lock.unlock()
      completion(cached.value)
      return
    }
    lock.unlock()

    let encoded = slug.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? slug
    guard let url = buildEpisodesUrl(
      pageSize: 50,
      extraFilter: "filters%5Bschools%5D%5Bslug%5D%5B%24eq%5D=\(encoded)"
    ) else {
      completion([])
      return
    }
    fetchData(url: url) { [weak self] data in
      guard let self else { return }
      guard let data else {
        self.lock.lock()
        let fallback = self.schoolEpisodesCache[slug]?.value ?? []
        self.lock.unlock()
        completion(fallback)
        return
      }
      let parsed = WeBeCarPlayParser.parseEpisodesJson(data)
      self.lock.lock()
      self.schoolEpisodesCache[slug] = TimedValue(value: parsed, fetchedAt: Date())
      self.lock.unlock()
      completion(parsed)
    }
  }

  func fetchLiveTrackInfo(forceRefresh: Bool = false, completion: @escaping (CarPlayLiveTrackInfo?) -> Void) {
    lock.lock()
    if !forceRefresh, let cached = liveInfoCache, Date().timeIntervalSince(cached.fetchedAt) < liveTtlSeconds {
      lock.unlock()
      completion(cached.value)
      return
    }
    lock.unlock()

    guard let url = URL(string: WeBeCarPlayParser.icecastStatusUrl) else {
      completion(nil)
      return
    }
    fetchData(url: url) { [weak self] data in
      guard let self else { return }
      guard let data, let parsed = WeBeCarPlayParser.parseIcecastStatusJson(data) else {
        self.lock.lock()
        let fallback = self.liveInfoCache?.value
        self.lock.unlock()
        completion(fallback)
        return
      }
      self.enrichLiveTrackInfo(parsed) { enriched in
        self.lock.lock()
        self.liveInfoCache = TimedValue(value: enriched, fetchedAt: Date())
        self.lock.unlock()
        completion(enriched)
      }
    }
  }

  func resolveLiveTrackInfo(fromIcyTitle rawTitle: String, listeners: Int = 0, completion: @escaping (CarPlayLiveTrackInfo?) -> Void) {
    guard let parsed = WeBeCarPlayParser.parseIcyStreamTitle(rawTitle, listeners: listeners) else {
      completion(nil)
      return
    }
    enrichLiveTrackInfo(parsed, completion: completion)
  }

  func prefetchCoverForStatus() {
    guard let url = URL(string: WeBeCarPlayParser.icecastStatusUrl) else { return }
    fetchData(url: url) { [weak self] data in
      guard let self, let data, let parsed = WeBeCarPlayParser.parseIcecastStatusJson(data), !parsed.title.isEmpty else {
        return
      }
      self.enrichLiveTrackInfo(parsed) { enriched in
        if let coverUrl = enriched.coverUrl {
          self.fetchImage(urlString: coverUrl) { _ in }
        }
      }
    }
  }

  func fetchImage(urlString: String?, completion: @escaping (UIImage?) -> Void) {
    guard let urlString,
          WeBeCarPlayParser.isAllowedArtworkUrl(urlString),
          let url = URL(string: urlString) else {
      DispatchQueue.main.async { completion(nil) }
      return
    }

    let key = urlString as NSString
    if let cached = imageCache.object(forKey: key) {
      DispatchQueue.main.async { completion(cached) }
      return
    }

    var request = URLRequest(url: url)
    request.setValue("WeBeRadioApp/1.0 (CarPlay)", forHTTPHeaderField: "User-Agent")
    session.dataTask(with: request) { [weak self] data, response, _ in
      guard let self,
            let http = response as? HTTPURLResponse,
            (200...299).contains(http.statusCode),
            let data,
            let image = UIImage(data: data) else {
        DispatchQueue.main.async { completion(nil) }
        return
      }
      self.imageCache.setObject(image, forKey: key)
      DispatchQueue.main.async { completion(image) }
    }.resume()
  }

  func resumePositionSeconds(forSlug slug: String) -> Double {
    UserDefaults.standard.double(forKey: "\(positionPrefix)\(slug)")
  }

  func saveEpisodePosition(slug: String, positionSeconds: Double, durationSeconds: Double) {
    let key = "\(positionPrefix)\(slug)"
    if durationSeconds > 0, (durationSeconds - positionSeconds) <= completedThresholdSeconds {
      UserDefaults.standard.removeObject(forKey: key)
    } else if positionSeconds >= minResumeSaveSeconds {
      UserDefaults.standard.set(positionSeconds, forKey: key)
    }
  }

  private func enrichLiveTrackInfo(_ base: CarPlayLiveTrackInfo, completion: @escaping (CarPlayLiveTrackInfo) -> Void) {
    let query = "\(base.artist) \(base.title)".trimmingCharacters(in: .whitespacesAndNewlines)
    guard !query.isEmpty else {
      completion(base)
      return
    }

    let cacheKey = query.lowercased() as NSString
    if let cached = coverUrlCache.object(forKey: cacheKey) {
      let url = String(cached)
      completion(
        CarPlayLiveTrackInfo(
          title: base.title,
          artist: base.artist,
          album: base.album,
          year: base.year,
          coverUrl: url.isEmpty ? nil : url,
          listeners: base.listeners
        )
      )
      return
    }

    let encoded = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
    guard !encoded.isEmpty,
          let url = URL(string: "\(WeBeCarPlayParser.itunesSearchUrl)?term=\(encoded)&media=music&entity=song&limit=1") else {
      completion(base)
      return
    }

    fetchData(url: url) { [weak self] data in
      let coverUrl = data.flatMap { WeBeCarPlayParser.parseItunesCoverJson($0) }
      self?.coverUrlCache.setObject((coverUrl ?? "") as NSString, forKey: cacheKey)
      completion(
        CarPlayLiveTrackInfo(
          title: base.title,
          artist: base.artist,
          album: base.album,
          year: base.year,
          coverUrl: coverUrl,
          listeners: base.listeners
        )
      )
    }
  }

  private func buildEpisodesUrl(pageSize: Int, extraFilter: String? = nil) -> URL? {
    let base = "\(WeBeCarPlayParser.defaultStrapiBaseUrl)/api/episodes" +
      "?pagination%5Bpage%5D=1&pagination%5BpageSize%5D=\(pageSize)&sort%5B0%5D=date%3Adesc" +
      "&fields%5B0%5D=title&fields%5B1%5D=slug&fields%5B2%5D=date&fields%5B3%5D=description" +
      "&populate%5Bcover%5D%5Bfields%5D%5B0%5D=url" +
      "&populate%5Baudio%5D%5Bfields%5D%5B0%5D=url" +
      "&populate%5Bpodcast%5D%5Bfields%5D%5B0%5D=title&populate%5Bpodcast%5D%5Bfields%5D%5B1%5D=slug" +
      "&populate%5Bpodcast%5D%5Bpopulate%5D%5Bcover%5D%5Bfields%5D%5B0%5D=url" +
      "&populate%5Bschools%5D%5Bfields%5D%5B0%5D=name&populate%5Bschools%5D%5Bfields%5D%5B1%5D=short_name" +
      "&filters%5Baudio%5D%5Bid%5D%5B%24notNull%5D=true"
    let full = extraFilter.map { "\(base)&\($0)" } ?? base
    return URL(string: full)
  }

  private func fetchData(url: URL, completion: @escaping (Data?) -> Void) {
    var request = URLRequest(url: url)
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("WeBeRadioApp/1.0 (CarPlay)", forHTTPHeaderField: "User-Agent")
    session.dataTask(with: request) { data, response, _ in
      guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
        completion(nil)
        return
      }
      completion(data)
    }.resume()
  }
}
