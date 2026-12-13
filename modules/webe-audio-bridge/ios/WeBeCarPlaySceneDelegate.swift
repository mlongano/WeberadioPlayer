#if canImport(CarPlay) && !targetEnvironment(macCatalyst)
import CarPlay
import Foundation
import UIKit

@objc(WeBeCarPlaySceneDelegate)
public final class WeBeCarPlaySceneDelegate: UIResponder, CPTemplateApplicationSceneDelegate {
  private var interfaceController: CPInterfaceController?
  private var liveTabTemplate: CPListTemplate?
  private var liveListItem: CPListItem?

  public func templateApplicationScene(
    _ templateApplicationScene: CPTemplateApplicationScene,
    didConnect interfaceController: CPInterfaceController
  ) {
    self.interfaceController = interfaceController

    let nowPlaying = CPNowPlayingTemplate.shared
    nowPlaying.isUpNextButtonEnabled = false
    nowPlaying.isAlbumArtistButtonEnabled = false

    let liveTab = makeLiveTab()
    let recentTab = makeRecentEpisodesTab()
    let podcastsTab = makePodcastsTab()
    let schoolsTab = makeSchoolsTab()

    let tabBar = CPTabBarTemplate(templates: [liveTab, recentTab, podcastsTab, schoolsTab])
    interfaceController.setRootTemplate(tabBar, animated: false, completion: nil)

    WeBeCarPlayPlayer.shared.onLiveMetadataUpdated = { [weak self] title, artist, artworkUrl in
      self?.updateLiveListItem(title: title, artist: artist, artworkUrl: artworkUrl)
    }

    refreshInitialLiveRow()
  }

  public func templateApplicationScene(
    _ templateApplicationScene: CPTemplateApplicationScene,
    didDisconnectInterfaceController interfaceController: CPInterfaceController
  ) {
    if WeBeCarPlayPlayer.shared.onLiveMetadataUpdated != nil {
      WeBeCarPlayPlayer.shared.onLiveMetadataUpdated = nil
    }
    self.liveListItem = nil
    self.liveTabTemplate = nil
    self.interfaceController = nil
  }

  private func makeLiveTab() -> CPListTemplate {
    let item = CPListItem(
      text: WeBeCarPlayPlayer.shared.currentLiveTitle,
      detailText: "Diretta WeBe Radio · \(WeBeCarPlayPlayer.shared.currentLiveArtist)",
      image: systemArtwork(named: "dot.radiowaves.left.and.right")
    )
    item.handler = { [weak self] _, completion in
      WeBeCarPlayPlayer.shared.playLiveRadio()
      DispatchQueue.main.async {
        self?.pushNowPlayingIfNeeded()
        completion()
      }
    }
    self.liveListItem = item

    let section = CPListSection(items: [item], header: "In onda adesso", sectionIndexTitle: nil)
    let template = CPListTemplate(title: "Diretta", sections: [section])
    template.tabImage = UIImage(systemName: "dot.radiowaves.left.and.right")
    self.liveTabTemplate = template
    return template
  }

  private func makeRecentEpisodesTab() -> CPListTemplate {
    let placeholder = CPListItem(text: "Caricamento episodi…", detailText: "WeBe Radio")
    let template = CPListTemplate(
      title: "Novità",
      sections: [CPListSection(items: [placeholder])]
    )
    template.tabImage = UIImage(systemName: "clock.fill")

    WeBeCarPlayCatalog.shared.fetchRecentEpisodes { [weak self, weak template] episodes in
      DispatchQueue.main.async {
        guard let self, let template else { return }
        let items = self.buildEpisodeListItems(episodes)
        let finalItems = items.isEmpty ? [CPListItem(text: "Nessun episodio disponibile", detailText: nil)] : items
        template.updateSections([CPListSection(items: finalItems)])
      }
    }
    return template
  }

  private func makePodcastsTab() -> CPListTemplate {
    let placeholder = CPListItem(text: "Caricamento podcast…", detailText: "WeBe Radio")
    let template = CPListTemplate(
      title: "Podcast",
      sections: [CPListSection(items: [placeholder])]
    )
    template.tabImage = UIImage(systemName: "mic.fill")

    WeBeCarPlayCatalog.shared.fetchPodcasts { [weak self, weak template] podcasts in
      DispatchQueue.main.async {
        guard let self, let template else { return }
        let limit = CPListTemplate.maximumItemCount
        let items: [CPListItem] = podcasts.prefix(limit).map { podcast in
          let subtitle = podcast.schoolName.isEmpty
            ? String(podcast.description.replacingOccurrences(of: "\n", with: " ").prefix(80))
            : podcast.schoolName
          let item = CPListItem(
            text: podcast.title,
            detailText: subtitle.isEmpty ? "Podcast WeBe" : subtitle,
            image: self.systemArtwork(named: "mic.circle.fill")
          )
          item.accessoryType = .disclosureIndicator
          item.handler = { [weak self] _, completion in
            self?.openPodcastEpisodes(podcast)
            completion()
          }
          WeBeCarPlayCatalog.shared.fetchImage(urlString: podcast.artworkUrl) { [weak item] image in
            if let image {
              item?.setImage(image)
            }
          }
          return item
        }
        let finalItems = items.isEmpty ? [CPListItem(text: "Nessun podcast disponibile", detailText: nil)] : items
        template.updateSections([CPListSection(items: finalItems)])
      }
    }
    return template
  }

  private func makeSchoolsTab() -> CPListTemplate {
    let placeholder = CPListItem(text: "Caricamento scuole…", detailText: "Rete WeBe")
    let template = CPListTemplate(
      title: "Scuole",
      sections: [CPListSection(items: [placeholder])]
    )
    template.tabImage = UIImage(systemName: "graduationcap.fill")

    WeBeCarPlayCatalog.shared.fetchSchools { [weak self, weak template] schools in
      DispatchQueue.main.async {
        guard let self, let template else { return }
        let limit = CPListTemplate.maximumItemCount
        let items: [CPListItem] = schools.prefix(limit).map { school in
          let detail = school.name != school.shortName ? school.name : nil
          let item = CPListItem(
            text: school.shortName,
            detailText: detail,
            image: self.systemArtwork(named: "graduationcap.circle.fill")
          )
          item.accessoryType = .disclosureIndicator
          item.handler = { [weak self] _, completion in
            self?.openSchoolEpisodes(school)
            completion()
          }
          WeBeCarPlayCatalog.shared.fetchImage(urlString: school.artworkUrl) { [weak item] image in
            if let image {
              item?.setImage(image)
            }
          }
          return item
        }
        let finalItems = items.isEmpty ? [CPListItem(text: "Nessuna scuola disponibile", detailText: nil)] : items
        template.updateSections([CPListSection(items: finalItems)])
      }
    }
    return template
  }

  private func openPodcastEpisodes(_ podcast: CarPlayPodcast) {
    let template = CPListTemplate(
      title: podcast.title,
      sections: [CPListSection(items: [CPListItem(text: "Caricamento…", detailText: nil)])]
    )
    interfaceController?.pushTemplate(template, animated: true, completion: nil)

    WeBeCarPlayCatalog.shared.fetchEpisodes(forPodcastSlug: podcast.slug) { [weak self, weak template] episodes in
      DispatchQueue.main.async {
        guard let self, let template else { return }
        let items = self.buildEpisodeListItems(episodes)
        let finalItems = items.isEmpty ? [CPListItem(text: "Nessun episodio disponibile", detailText: nil)] : items
        template.updateSections([CPListSection(items: finalItems)])
      }
    }
  }

  private func openSchoolEpisodes(_ school: CarPlaySchool) {
    let template = CPListTemplate(
      title: school.shortName,
      sections: [CPListSection(items: [CPListItem(text: "Caricamento…", detailText: nil)])]
    )
    interfaceController?.pushTemplate(template, animated: true, completion: nil)

    WeBeCarPlayCatalog.shared.fetchEpisodes(forSchoolSlug: school.slug) { [weak self, weak template] episodes in
      DispatchQueue.main.async {
        guard let self, let template else { return }
        let items = self.buildEpisodeListItems(episodes)
        let finalItems = items.isEmpty ? [CPListItem(text: "Nessun episodio disponibile", detailText: nil)] : items
        template.updateSections([CPListSection(items: finalItems)])
      }
    }
  }

  private func buildEpisodeListItems(_ episodes: [CarPlayEpisode]) -> [CPListItem] {
    let limit = CPListTemplate.maximumItemCount
    return episodes.prefix(limit).map { episode in
      let detailParts = [episode.podcastTitle, episode.schoolName].filter { !$0.isEmpty }
      let detailText = detailParts.isEmpty ? "WeBe Radio" : detailParts.joined(separator: " · ")
      let item = CPListItem(
        text: episode.title,
        detailText: detailText,
        image: systemArtwork(named: "waveform.circle.fill")
      )
      item.handler = { [weak self] _, completion in
        WeBeCarPlayPlayer.shared.playEpisode(episode, queue: episodes)
        DispatchQueue.main.async {
          self?.pushNowPlayingIfNeeded()
          completion()
        }
      }
      WeBeCarPlayCatalog.shared.fetchImage(urlString: episode.artworkUrl) { [weak item] image in
        if let image {
          item?.setImage(image)
        }
      }
      return item
    }
  }

  private func refreshInitialLiveRow() {
    WeBeCarPlayCatalog.shared.fetchLiveTrackInfo { [weak self] info in
      guard let info else { return }
      let title = info.title.isEmpty ? "WeBe Radio" : info.title
      let artist = info.artist.isEmpty ? "In diretta" : info.artist
      DispatchQueue.main.async {
        self?.updateLiveListItem(title: title, artist: artist, artworkUrl: info.coverUrl)
      }
    }
  }

  private func updateLiveListItem(title: String, artist: String, artworkUrl: String?) {
    guard let item = liveListItem else { return }
    let displayTitle = title.isEmpty ? "WeBe Radio" : title
    let displayArtist = artist.isEmpty ? "In diretta" : artist
    item.setText(displayTitle)
    item.setDetailText("Diretta WeBe Radio · \(displayArtist)")

    if let artworkUrl {
      WeBeCarPlayCatalog.shared.fetchImage(urlString: artworkUrl) { [weak item] image in
        if let image {
          item?.setImage(image)
        }
      }
    } else {
      item.setImage(systemArtwork(named: "dot.radiowaves.left.and.right"))
    }
  }

  private func pushNowPlayingIfNeeded() {
    guard let interfaceController else { return }
    let nowPlaying = CPNowPlayingTemplate.shared
    if interfaceController.topTemplate !== nowPlaying {
      interfaceController.pushTemplate(nowPlaying, animated: true, completion: nil)
    }
  }

  private func systemArtwork(named symbolName: String) -> UIImage? {
    let config = UIImage.SymbolConfiguration(pointSize: 36, weight: .regular)
    return UIImage(systemName: symbolName, withConfiguration: config)
  }
}
#endif
