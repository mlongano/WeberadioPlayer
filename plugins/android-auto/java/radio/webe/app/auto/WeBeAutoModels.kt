package radio.webe.app.auto

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI

data class AutoEpisode(
    val slug: String,
    val title: String,
    val description: String,
    val date: String,
    val audioUrl: String,
    val artworkUrl: String?,
    val podcastTitle: String,
    val podcastSlug: String,
    val schoolName: String
)

data class AutoPodcast(
    val slug: String,
    val title: String,
    val description: String,
    val artworkUrl: String?,
    val schoolName: String,
    val date: String = "",
    val latestEpisodeDate: String = ""
)

data class AutoSchool(
    val slug: String,
    val name: String,
    val shortName: String,
    val artworkUrl: String?,
    val sortOrder: Int = Int.MAX_VALUE,
    val latestEpisodeDate: String = ""
)

data class LiveTrackInfo(
    val title: String,
    val artist: String,
    val album: String,
    val year: String,
    val coverUrl: String?,
    val listeners: Int
)

object WeBeAutoParser {
    const val DEFAULT_STRAPI_BASE_URL = "https://api.webe.radio"
    const val LIVE_STREAM_URL = "https://stream.webe.radio/live"
    /** -10 dB: the stream is mastered louder than the episodes. Same as LIVE_GAIN in ExpoAudioEngine.ts. */
    const val LIVE_GAIN = 0.316f
    const val ICECAST_STATUS_URL = "https://stream.webe.radio/status-json.xsl"
    const val ITUNES_SEARCH_URL = "https://itunes.apple.com/search"

    private val ALLOWED_ARTWORK_HOSTS = setOf(
        "api.webe.radio",
        "webe.radio",
        "stream.webe.radio",
        "coverartarchive.org",
        "archive.org"
    )

    fun resolveMediaUrl(baseUrl: String, rawUrl: String?): String? {
        val trimmed = rawUrl?.trim().orEmpty()
        if (trimmed.isEmpty()) return null
        if (trimmed.startsWith("http://", ignoreCase = true) ||
            trimmed.startsWith("https://", ignoreCase = true)
        ) {
            return trimmed
        }
        val normalizedBase = baseUrl.trim().trimEnd('/')
        val normalizedPath = trimmed.trimStart('/')
        return "$normalizedBase/$normalizedPath"
    }

    fun isRasterImageUrl(url: String?): Boolean {
        val trimmed = url?.trim().orEmpty()
        if (!trimmed.startsWith("http://", ignoreCase = true) &&
            !trimmed.startsWith("https://", ignoreCase = true)
        ) {
            return false
        }
        val cleanPath = trimmed.substringBefore('?').substringBefore('#').lowercase()
        return !cleanPath.endsWith(".svg") && !cleanPath.endsWith(".svgz")
    }

    fun extractHost(url: String?): String? {
        val trimmed = url?.trim().orEmpty()
        if (trimmed.isEmpty()) return null
        return try {
            URI(trimmed).host?.lowercase()?.trim()
        } catch (_: Exception) {
            null
        }
    }

    fun isAllowedArtworkHost(host: String?): Boolean {
        val normalized = host?.lowercase()?.trim().orEmpty()
        if (normalized.isEmpty()) return false
        return normalized in ALLOWED_ARTWORK_HOSTS || normalized.endsWith(".mzstatic.com")
    }

    fun parseEpisodesJson(
        json: String,
        strapiBaseUrl: String = DEFAULT_STRAPI_BASE_URL
    ): List<AutoEpisode> {
        val data = JSONObject(json).optJSONArray("data") ?: return emptyList()
        val result = ArrayList<AutoEpisode>(data.length())

        for (i in 0 until data.length()) {
            val obj = data.optJSONObject(i) ?: continue
            val slug = optNonNullString(obj, "slug")
            val title = optNonNullString(obj, "title")
            val audioObj = obj.optJSONObject("audio")
            val audioUrl = resolveMediaUrl(strapiBaseUrl, optNullableString(audioObj, "url"))

            if (slug.isEmpty() || title.isEmpty() || audioUrl.isNullOrEmpty()) {
                continue
            }

            val description = optNonNullString(obj, "description")
            val date = optNonNullString(obj, "date")

            val coverObj = obj.optJSONObject("cover")
            val coverUrl = resolveMediaUrl(strapiBaseUrl, optNullableString(coverObj, "url"))
                ?.takeIf { isRasterImageUrl(it) }

            val podcastObj = obj.optJSONObject("podcast")
            val podcastTitle = optNonNullString(podcastObj, "title")
            val podcastSlug = optNonNullString(podcastObj, "slug")
            val podcastCoverObj = podcastObj?.optJSONObject("cover")
            val podcastCoverUrl = resolveMediaUrl(strapiBaseUrl, optNullableString(podcastCoverObj, "url"))
                ?.takeIf { isRasterImageUrl(it) }

            val schoolName = extractFirstSchoolName(obj.optJSONArray("schools"))

            result.add(
                AutoEpisode(
                    slug = slug,
                    title = title,
                    description = description,
                    date = date,
                    audioUrl = audioUrl,
                    artworkUrl = coverUrl ?: podcastCoverUrl,
                    podcastTitle = podcastTitle,
                    podcastSlug = podcastSlug,
                    schoolName = schoolName
                )
            )
        }

        return result
    }

    fun parsePodcastsJson(
        json: String,
        strapiBaseUrl: String = DEFAULT_STRAPI_BASE_URL
    ): List<AutoPodcast> {
        val data = JSONObject(json).optJSONArray("data") ?: return emptyList()
        val result = ArrayList<AutoPodcast>(data.length())

        for (i in 0 until data.length()) {
            val obj = data.optJSONObject(i) ?: continue
            val slug = optNonNullString(obj, "slug")
            val title = optNonNullString(obj, "title")
            if (slug.isEmpty() || title.isEmpty()) continue

            val description = optNonNullString(obj, "description")
            val date = optNonNullString(obj, "date")
            val latestEpisodeDate = extractLatestEpisodeDate(obj.optJSONArray("episodes"))
            val coverObj = obj.optJSONObject("cover")
            val artworkUrl = resolveMediaUrl(strapiBaseUrl, optNullableString(coverObj, "url"))
                ?.takeIf { isRasterImageUrl(it) }
            val schoolName = extractFirstSchoolName(obj.optJSONArray("schools"))

            result.add(
                AutoPodcast(
                    slug = slug,
                    title = title,
                    description = description,
                    artworkUrl = artworkUrl,
                    schoolName = schoolName,
                    date = date,
                    latestEpisodeDate = latestEpisodeDate
                )
            )
        }

        return result.sortedWith(
            compareByDescending<AutoPodcast> { it.latestEpisodeDate.ifEmpty { it.date } }
                .thenByDescending { it.date }
                .thenBy { it.title.lowercase() }
        )
    }

    fun parseSchoolsJson(
        json: String,
        strapiBaseUrl: String = DEFAULT_STRAPI_BASE_URL
    ): List<AutoSchool> {
        val data = JSONObject(json).optJSONArray("data") ?: return emptyList()
        val result = ArrayList<AutoSchool>(data.length())

        for (i in 0 until data.length()) {
            val obj = data.optJSONObject(i) ?: continue
            val slug = optNonNullString(obj, "slug")
            val name = optNonNullString(obj, "name")
            if (slug.isEmpty() || name.isEmpty()) continue

            val shortName = optNonNullString(obj, "short_name").ifEmpty { name }
            val sortOrder = if (obj.has("sort_order") && !obj.isNull("sort_order")) {
                obj.optInt("sort_order", Int.MAX_VALUE)
            } else {
                Int.MAX_VALUE
            }
            val latestEpisodeDate = extractLatestEpisodeDate(obj.optJSONArray("episodes"))
            val logoObj = obj.optJSONObject("logo")
            val artworkUrl = resolveMediaUrl(strapiBaseUrl, optNullableString(logoObj, "url"))
                ?.takeIf { isRasterImageUrl(it) }

            result.add(
                AutoSchool(
                    slug = slug,
                    name = name,
                    shortName = shortName,
                    artworkUrl = artworkUrl,
                    sortOrder = sortOrder,
                    latestEpisodeDate = latestEpisodeDate
                )
            )
        }

        return result.sortedWith(
            compareByDescending<AutoSchool> { it.latestEpisodeDate }
                .thenBy { it.sortOrder }
                .thenBy { it.shortName.lowercase() }
        )
    }

    fun parseIcyStreamTitle(rawTitle: String, listeners: Int = 0): LiveTrackInfo? {
        val trimmed = rawTitle.trim()
        if (trimmed.isEmpty() || trimmed.equals("WeBe Radio", ignoreCase = true)) {
            return null
        }
        val parts = trimmed.split(" - ").map { it.trim() }
        return LiveTrackInfo(
            title = parts.getOrElse(0) { "" },
            artist = parts.getOrElse(1) { "" },
            year = parts.getOrElse(2) { "" },
            album = parts.getOrElse(3) { "" },
            coverUrl = null,
            listeners = listeners.coerceAtLeast(0)
        )
    }

    fun parseIcecastStatusJson(json: String): LiveTrackInfo? {
        val icestats = JSONObject(json).optJSONObject("icestats") ?: return null
        val sourceAny = icestats.opt("source") ?: return null
        val primarySource = when (sourceAny) {
            is JSONObject -> sourceAny
            is JSONArray -> findPrimarySource(sourceAny)
            else -> null
        } ?: return null

        val rawTitle = optNonNullString(primarySource, "title")
        val listeners = primarySource.optInt("listeners", 0).coerceAtLeast(0)

        return parseIcyStreamTitle(rawTitle, listeners) ?: LiveTrackInfo(
            title = "",
            artist = "",
            album = "",
            year = "",
            coverUrl = null,
            listeners = listeners
        )
    }

    fun parseItunesCoverJson(json: String): String? {
        val results = JSONObject(json).optJSONArray("results") ?: return null
        if (results.length() == 0) return null
        val first = results.optJSONObject(0) ?: return null
        val rawUrl = optNonNullString(first, "artworkUrl100")
        if (rawUrl.isEmpty()) return null
        val upgraded = rawUrl.replace("100x100bb", "600x600bb")
        if (!upgraded.startsWith("https://", ignoreCase = true)) return null
        return upgraded.takeIf { isRasterImageUrl(it) }
    }

    private fun findPrimarySource(sources: JSONArray): JSONObject? {
        var firstValid: JSONObject? = null
        for (i in 0 until sources.length()) {
            val item = sources.optJSONObject(i) ?: continue
            if (firstValid == null) firstValid = item
            if (optNonNullString(item, "title").isNotEmpty()) {
                return item
            }
        }
        return firstValid
    }

    private fun extractLatestEpisodeDate(episodes: JSONArray?): String {
        if (episodes == null) return ""
        var latest = ""
        for (i in 0 until episodes.length()) {
            val date = optNonNullString(episodes.optJSONObject(i), "date")
            if (date.isNotEmpty() && date > latest) {
                latest = date
            }
        }
        return latest
    }

    private fun extractFirstSchoolName(schools: JSONArray?): String {
        val first = schools?.optJSONObject(0) ?: return ""
        return optNonNullString(first, "short_name").ifEmpty { optNonNullString(first, "name") }
    }

    private fun optNonNullString(obj: JSONObject?, key: String): String {
        if (obj == null || !obj.has(key) || obj.isNull(key)) return ""
        return obj.optString(key, "").trim()
    }

    private fun optNullableString(obj: JSONObject?, key: String): String? {
        val value = optNonNullString(obj, key)
        return value.ifEmpty { null }
    }
}
