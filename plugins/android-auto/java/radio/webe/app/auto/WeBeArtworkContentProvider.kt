package radio.webe.app.auto

import android.content.ContentProvider
import android.content.ContentResolver
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import androidx.annotation.DrawableRes
import radio.webe.app.R
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap

class WeBeArtworkContentProvider : ContentProvider() {

    override fun onCreate(): Boolean = true

    override fun query(
        uri: Uri,
        projection: Array<out String>?,
        selection: String?,
        selectionArgs: Array<out String>?,
        sortOrder: String?
    ): Cursor? = null

    override fun getType(uri: Uri): String {
        val remoteUrl = uri.getQueryParameter("url").orEmpty()
            .substringBefore('?')
            .substringBefore('#')
            .lowercase()
        return when {
            remoteUrl.isEmpty() || remoteUrl.endsWith(".png") -> "image/png"
            remoteUrl.endsWith(".webp") -> "image/webp"
            else -> "image/jpeg"
        }
    }

    override fun insert(uri: Uri, values: ContentValues?): Uri? {
        throw UnsupportedOperationException("Read-only artwork provider")
    }

    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int {
        throw UnsupportedOperationException("Read-only artwork provider")
    }

    override fun update(
        uri: Uri,
        values: ContentValues?,
        selection: String?,
        selectionArgs: Array<out String>?
    ): Int {
        throw UnsupportedOperationException("Read-only artwork provider")
    }

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        if (mode != "r" && mode != "rt") {
            throw SecurityException("Read-only artwork provider does not allow mode=$mode")
        }

        val ctx = context ?: throw FileNotFoundException("Provider context unavailable")
        val cacheDir = File(ctx.cacheDir, CACHE_DIR_NAME).apply { mkdirs() }
        val remoteUrl = uri.getQueryParameter("url")?.trim()

        val targetFile = if (isSafeRemoteArtworkUrl(remoteUrl)) {
            getOrDownloadFile(cacheDir, remoteUrl!!) ?: getOrCreateFallbackFile(ctx, cacheDir)
        } else {
            getOrCreateFallbackFile(ctx, cacheDir)
        }

        return ParcelFileDescriptor.open(targetFile, ParcelFileDescriptor.MODE_READ_ONLY)
    }

    private fun getOrDownloadFile(cacheDir: File, remoteUrl: String): File? {
        val ext = inferFileExtension(remoteUrl)
        val cacheFile = File(cacheDir, "${sha256Hex(remoteUrl)}.$ext")
        if (cacheFile.exists() && cacheFile.length() > 0L) {
            cacheFile.setLastModified(System.currentTimeMillis())
            return cacheFile
        }

        val lock = urlLocks.computeIfAbsent(remoteUrl) { Any() }
        synchronized(lock) {
            if (cacheFile.exists() && cacheFile.length() > 0L) {
                return cacheFile
            }
            val downloaded = downloadToFile(cacheDir, cacheFile, remoteUrl)
            if (downloaded) {
                pruneCacheIfNeeded(cacheDir)
                return cacheFile
            }
            return null
        }
    }

    private fun downloadToFile(cacheDir: File, destFile: File, remoteUrl: String): Boolean {
        var connection: HttpURLConnection? = null
        var tempFile: File? = null
        return try {
            connection = (URL(remoteUrl).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = CONNECT_TIMEOUT_MS
                readTimeout = READ_TIMEOUT_MS
                instanceFollowRedirects = true
                setRequestProperty("User-Agent", USER_AGENT)
            }
            connection.connect()
            val code = connection.responseCode
            val contentType = connection.contentType?.lowercase().orEmpty()
            if (code !in 200..299 ||
                !contentType.startsWith("image/") ||
                contentType.contains("svg")
            ) {
                return false
            }

            tempFile = File.createTempFile("art_", ".tmp", cacheDir)
            var totalBytes = 0
            connection.inputStream.use { input ->
                FileOutputStream(tempFile).use { output ->
                    val buffer = ByteArray(8192)
                    while (true) {
                        val read = input.read(buffer)
                        if (read == -1) break
                        totalBytes += read
                        if (totalBytes > MAX_DOWNLOAD_BYTES) {
                            return false
                        }
                        output.write(buffer, 0, read)
                    }
                    output.flush()
                }
            }

            if (totalBytes <= 0) {
                return false
            }

            if (!tempFile.renameTo(destFile)) {
                tempFile.copyTo(destFile, overwrite = true)
            }
            true
        } catch (_: Exception) {
            false
        } finally {
            tempFile?.takeIf { it.exists() }?.delete()
            connection?.disconnect()
        }
    }

    private fun getOrCreateFallbackFile(ctx: Context, cacheDir: File): File {
        val fallbackFile = File(cacheDir, FALLBACK_FILE_NAME)
        if (fallbackFile.exists() && fallbackFile.length() > 0L) {
            return fallbackFile
        }
        synchronized(fallbackLock) {
            if (fallbackFile.exists() && fallbackFile.length() > 0L) {
                return fallbackFile
            }
            var tempFile: File? = null
            try {
                tempFile = File.createTempFile("fallback_", ".tmp", cacheDir)
                ctx.resources.openRawResource(R.drawable.webe_auto_artwork).use { input ->
                    FileOutputStream(tempFile).use { output ->
                        input.copyTo(output)
                        output.flush()
                    }
                }
                if (!tempFile.renameTo(fallbackFile)) {
                    tempFile.copyTo(fallbackFile, overwrite = true)
                }
            } finally {
                tempFile?.takeIf { it.exists() }?.delete()
            }
            return fallbackFile
        }
    }

    private fun pruneCacheIfNeeded(cacheDir: File) {
        val entries = cacheDir.listFiles { file ->
            file.isFile &&
                file.name != FALLBACK_FILE_NAME &&
                !file.name.endsWith(".tmp")
        } ?: return
        if (entries.size <= MAX_CACHE_FILES) return
        entries.sortBy { it.lastModified() }
        val toRemove = entries.size - PRUNE_TARGET_FILES
        for (i in 0 until toRemove) {
            entries[i].delete()
        }
    }

    companion object {
        private const val CACHE_DIR_NAME = "webe_auto_artwork"
        private const val FALLBACK_FILE_NAME = "fallback_logo.png"
        private const val MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024
        private const val MAX_CACHE_FILES = 50
        private const val PRUNE_TARGET_FILES = 40
        private const val CONNECT_TIMEOUT_MS = 5_000
        private const val READ_TIMEOUT_MS = 8_000
        private const val USER_AGENT = "WeBeRadioApp/1.0 (AndroidAutoArtwork)"

        private val fallbackLock = Any()
        private val urlLocks = ConcurrentHashMap<String, Any>()

        fun authority(context: Context): String = "${context.packageName}.auto.artwork"

        fun resourceUri(context: Context, @DrawableRes resId: Int): Uri {
            val resources = context.resources
            return Uri.Builder()
                .scheme(ContentResolver.SCHEME_ANDROID_RESOURCE)
                .authority(resources.getResourcePackageName(resId))
                .appendPath(resources.getResourceTypeName(resId))
                .appendPath(resources.getResourceEntryName(resId))
                .build()
        }

        fun fallbackArtworkUri(context: Context): Uri =
            Uri.Builder()
                .scheme(ContentResolver.SCHEME_CONTENT)
                .authority(authority(context))
                .appendPath("fallback")
                .build()

        fun buildArtworkUri(context: Context, remoteUrl: String?): Uri {
            if (!isSafeRemoteArtworkUrl(remoteUrl)) {
                return fallbackArtworkUri(context)
            }
            return Uri.Builder()
                .scheme(ContentResolver.SCHEME_CONTENT)
                .authority(authority(context))
                .appendPath("image")
                .appendQueryParameter("url", remoteUrl!!.trim())
                .build()
        }

        private fun isSafeRemoteArtworkUrl(remoteUrl: String?): Boolean {
            val candidate = remoteUrl?.trim().orEmpty()
            if (!candidate.startsWith("https://", ignoreCase = true)) return false
            if (!WeBeAutoParser.isRasterImageUrl(candidate)) return false
            val host = WeBeAutoParser.extractHost(candidate)
            return WeBeAutoParser.isAllowedArtworkHost(host)
        }

        private fun inferFileExtension(url: String): String {
            val path = url.substringBefore('?').substringBefore('#').lowercase()
            return when {
                path.endsWith(".png") -> "png"
                path.endsWith(".webp") -> "webp"
                else -> "jpg"
            }
        }

        private fun sha256Hex(value: String): String {
            val bytes = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
            val sb = StringBuilder(bytes.size * 2)
            for (b in bytes) {
                sb.append(String.format("%02x", b.toInt() and 0xFF))
            }
            return sb.toString()
        }
    }
}
