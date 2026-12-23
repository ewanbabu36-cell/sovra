package network.sovra.mobile.update

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.content.FileProvider
import network.sovra.mobile.BuildConfig
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

/**
 * SovraUpdaterJsBridge: Play-Store-style native in-app OTA downloader, SHA-256 verifier,
 * and Android PackageInstaller launcher. Downloads directly inside the app with live
 * progress callbacks (zero external browser redirect).
 */
class SovraUpdaterJsBridge(
    private val activity: Activity,
    private val webView: WebView? = null
) {
    private val isDownloading = AtomicBoolean(false)

    private fun isAllowedUrl(uri: Uri): Boolean {
        val scheme = uri.scheme?.lowercase() ?: return false
        val host = uri.host?.lowercase() ?: return false
        val isLoopback = host == "localhost" || host == "127.0.0.1" || host == "10.0.2.2"
        return scheme == "https" || (scheme == "http" && isLoopback)
    }

    private fun emitEvent(payload: JSONObject) {
        val target = webView ?: return
        val json = payload.toString()
        activity.runOnUiThread {
            try {
                target.evaluateJavascript(
                    "window.__onSovraUpdateEvent && window.__onSovraUpdateEvent($json);",
                    null
                )
            } catch (_: Exception) {}
        }
    }

    private fun openInstallPermissionSettings() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val permIntent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${activity.packageName}")
            ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
            activity.startActivity(permIntent)
        }
    }

    private fun launchInstaller(apkFile: File) {
        val contentUri = FileProvider.getUriForFile(
            activity,
            "${activity.packageName}.fileprovider",
            apkFile
        )
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(contentUri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        activity.startActivity(installIntent)
    }

    @JavascriptInterface
    fun getInstalledBuildInfo(): String {
        val result = JSONObject()
        return try {
            val pkgInfo = activity.packageManager.getPackageInfo(activity.packageName, 0)
            val vCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                pkgInfo.longVersionCode
            } else {
                @Suppress("DEPRECATION")
                pkgInfo.versionCode.toLong()
            }
            result.put("ok", true)
            result.put("packageName", activity.packageName)
            result.put("versionName", pkgInfo.versionName ?: BuildConfig.VERSION_NAME)
            result.put("versionCode", vCode)
            result.put("buildTimeMs", BuildConfig.SOVRA_BUILD_TIME_MS)
            result.put("webAppUrl", BuildConfig.SOVRA_WEB_APP_URL)
            result.put("inAppInstaller", true)
            result.toString()
        } catch (e: Exception) {
            result.put("ok", false)
            result.put("versionName", BuildConfig.VERSION_NAME)
            result.put("versionCode", BuildConfig.VERSION_CODE.toLong())
            result.put("buildTimeMs", BuildConfig.SOVRA_BUILD_TIME_MS)
            result.put("inAppInstaller", true)
            result.toString()
        }
    }

    @JavascriptInterface
    fun hasInAppInstaller(): Boolean = true

    @JavascriptInterface
    fun canRequestPackageInstalls(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            activity.packageManager.canRequestPackageInstalls()
        } else {
            true
        }
    }

    @JavascriptInterface
    fun downloadAndInstallApk(url: String, expectedSha256Hex: String): Boolean {
        val cleanUrl = url.trim()
        val cleanExpected = expectedSha256Hex.trim().lowercase()
        val parsedUri = try { Uri.parse(cleanUrl) } catch (_: Exception) { return false }
        if (!isAllowedUrl(parsedUri)) {
            emitEvent(JSONObject().apply {
                put("state", "error")
                put("message", "Blocked insecure update URL.")
            })
            return false
        }
        if (cleanExpected.length != 64 || !cleanExpected.all { it in '0'..'9' || it in 'a'..'f' }) {
            emitEvent(JSONObject().apply {
                put("state", "error")
                put("message", "Invalid update checksum metadata.")
            })
            return false
        }

        if (!canRequestPackageInstalls()) {
            emitEvent(JSONObject().apply {
                put("state", "permission_required")
                put("message", "Allow 'Install unknown apps' once for Sovra, then tap Update again.")
            })
            try {
                openInstallPermissionSettings()
            } catch (_: Exception) {}
            return false
        }

        if (!isDownloading.compareAndSet(false, true)) {
            emitEvent(JSONObject().apply {
                put("state", "downloading")
                put("message", "Update download already in progress…")
            })
            return true
        }

        Thread {
            var partFile: File? = null
            var conn: HttpURLConnection? = null
            try {
                val updatesDir = File(activity.cacheDir, "updates").apply { mkdirs() }
                val finalApk = File(updatesDir, "sovra-verified-update.apk")

                // Fast-path: if exact verified APK is already cached, open installer immediately!
                if (finalApk.exists() && finalApk.length() > 1024) {
                    val existingDigest = MessageDigest.getInstance("SHA-256")
                    finalApk.inputStream().use { input ->
                        val buf = ByteArray(64 * 1024)
                        var n: Int
                        while (input.read(buf).also { n = it } != -1) {
                            existingDigest.update(buf, 0, n)
                        }
                    }
                    val existingHex = existingDigest.digest().joinToString("") { "%02x".format(it) }
                    if (existingHex.equals(cleanExpected, ignoreCase = true)) {
                        emitEvent(JSONObject().apply {
                            put("state", "installing")
                            put("progress", 100)
                            put("message", "Opening Android installer…")
                        })
                        activity.runOnUiThread {
                            try {
                                launchInstaller(finalApk)
                            } catch (e: Exception) {
                                emitEvent(JSONObject().apply {
                                    put("state", "error")
                                    put("message", e.message ?: "Failed to open installer.")
                                })
                            }
                        }
                        return@Thread
                    }
                }

                partFile = File(updatesDir, "sovra-update.apk.part")
                if (partFile.exists()) partFile.delete()

                emitEvent(JSONObject().apply {
                    put("state", "downloading")
                    put("progress", 0)
                    put("receivedMb", 0.0)
                    put("totalMb", 0.0)
                    put("message", "Starting in-app download…")
                })

                var currentUrl = cleanUrl
                var redirects = 0
                while (true) {
                    val nextUri = Uri.parse(currentUrl)
                    if (!isAllowedUrl(nextUri)) {
                        throw SecurityException("Blocked redirect to insecure URL.")
                    }
                    conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                        connectTimeout = 20000
                        readTimeout = 60000
                        instanceFollowRedirects = false
                        setRequestProperty("Accept", "application/vnd.android.package-archive")
                    }
                    val code = conn.responseCode
                    if (code in 300..399) {
                        val loc = conn.getHeaderField("Location")
                            ?: throw IllegalStateException("Redirect missing Location header.")
                        conn.disconnect()
                        if (++redirects > 5) throw IllegalStateException("Too many redirects.")
                        currentUrl = URL(URL(currentUrl), loc).toString()
                        continue
                    }
                    if (code !in 200..299) {
                        throw IllegalStateException("Update server returned HTTP $code.")
                    }
                    break
                }

                val totalBytes = conn!!.contentLengthLong
                val digest = MessageDigest.getInstance("SHA-256")
                var receivedBytes = 0L
                var lastEmitMs = 0L
                var lastPct = -1
                val headerMagic = ByteArray(2)
                var magicRead = 0

                conn.inputStream.use { input ->
                    FileOutputStream(partFile).use { output ->
                        val buffer = ByteArray(64 * 1024)
                        var read: Int
                        while (input.read(buffer).also { read = it } != -1) {
                            if (magicRead < 2) {
                                val take = minOf(2 - magicRead, read)
                                System.arraycopy(buffer, 0, headerMagic, magicRead, take)
                                magicRead += take
                            }
                            output.write(buffer, 0, read)
                            digest.update(buffer, 0, read)
                            receivedBytes += read

                            val now = System.currentTimeMillis()
                            val pct = if (totalBytes > 0) ((receivedBytes * 100L) / totalBytes).toInt().coerceIn(0, 100) else -1
                            if (pct != lastPct || (now - lastEmitMs) >= 250L) {
                                lastPct = pct
                                lastEmitMs = now
                                emitEvent(JSONObject().apply {
                                    put("state", "downloading")
                                    put("progress", if (pct >= 0) pct else 0)
                                    put("receivedMb", Math.round((receivedBytes / 1048576.0) * 10.0) / 10.0)
                                    put("totalMb", if (totalBytes > 0) Math.round((totalBytes / 1048576.0) * 10.0) / 10.0 else 0.0)
                                })
                            }
                        }
                        output.flush()
                    }
                }

                emitEvent(JSONObject().apply {
                    put("state", "verifying")
                    put("progress", 100)
                    put("message", "Verifying SHA-256 checksum…")
                })

                if (magicRead < 2 || headerMagic[0] != 0x50.toByte() || headerMagic[1] != 0x4B.toByte()) {
                    throw IllegalArgumentException("Downloaded file is not a valid Android APK.")
                }

                val actualHex = digest.digest().joinToString("") { "%02x".format(it) }
                if (!actualHex.equals(cleanExpected, ignoreCase = true)) {
                    throw SecurityException("SHA-256 checksum mismatch — aborted for safety.")
                }

                if (finalApk.exists()) finalApk.delete()
                if (!partFile.renameTo(finalApk)) {
                    partFile.copyTo(finalApk, overwrite = true)
                    partFile.delete()
                }

                emitEvent(JSONObject().apply {
                    put("state", "installing")
                    put("progress", 100)
                    put("message", "Opening Android installer…")
                })

                activity.runOnUiThread {
                    try {
                        launchInstaller(finalApk)
                    } catch (e: Exception) {
                        emitEvent(JSONObject().apply {
                            put("state", "error")
                            put("message", e.message ?: "Failed to launch installer.")
                        })
                    }
                }
            } catch (e: Exception) {
                try { partFile?.delete() } catch (_: Exception) {}
                emitEvent(JSONObject().apply {
                    put("state", "error")
                    put("message", e.message ?: "In-app update failed.")
                })
            } finally {
                try { conn?.disconnect() } catch (_: Exception) {}
                isDownloading.set(false)
            }
        }.start()

        return true
    }

    @JavascriptInterface
    fun openUpdateDownload(url: String): Boolean {
        return try {
            val uri = Uri.parse(url.trim())
            if (!isAllowedUrl(uri)) return false
            val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
            true
        } catch (_: Exception) {
            false
        }
    }

    @JavascriptInterface
    fun verifyAndInstallApkBase64(apkBase64: String, expectedSha256Hex: String): String {
        val result = JSONObject()
        return try {
            val cleanExpected = expectedSha256Hex.trim().lowercase()
            if (cleanExpected.length != 64) {
                throw IllegalArgumentException("Expected 64-char SHA-256 hex digest")
            }
            val apkBytes = Base64.decode(apkBase64, Base64.DEFAULT)
            if (apkBytes.size < 4 || apkBytes[0] != 0x50.toByte() || apkBytes[1] != 0x4B.toByte()) {
                throw IllegalArgumentException("Payload is not a valid APK ZIP archive")
            }
            val actualHex = MessageDigest.getInstance("SHA-256")
                .digest(apkBytes)
                .joinToString("") { "%02x".format(it) }
            if (!actualHex.equals(cleanExpected, ignoreCase = true)) {
                throw SecurityException("Native APK SHA-256 mismatch: expected $cleanExpected, got $actualHex")
            }

            val updatesDir = File(activity.cacheDir, "updates").apply { mkdirs() }
            val apkFile = File(updatesDir, "sovra-verified-update.apk")
            apkFile.writeBytes(apkBytes)

            if (!canRequestPackageInstalls()) {
                openInstallPermissionSettings()
                result.put("ok", false)
                result.put("permissionRequired", true)
                result.put("sha256Hex", actualHex)
                return result.toString()
            }

            launchInstaller(apkFile)

            result.put("ok", true)
            result.put("launched", true)
            result.put("sha256Hex", actualHex)
            result.toString()
        } catch (e: Exception) {
            result.put("ok", false)
            result.put("error", e.message ?: e.javaClass.simpleName)
            result.toString()
        }
    }
}
