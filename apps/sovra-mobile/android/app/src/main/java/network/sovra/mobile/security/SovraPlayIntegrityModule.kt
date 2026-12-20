package network.sovra.mobile.security

import android.app.Activity
import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.google.android.play.core.integrity.IntegrityManagerFactory
import com.google.android.play.core.integrity.IntegrityTokenRequest
import network.sovra.mobile.BuildConfig
import org.json.JSONObject

/**
 * SovraPlayIntegrityModule: Native Android hardware & binary integrity attestation hook
 * via Google Play Integrity API (never fabricates mock attestation tokens offline).
 */
class SovraIntegrityJsBridge(
    private val activity: Activity,
    private val webView: WebView
) {
    @JavascriptInterface
    fun isConfigured(): Boolean = BuildConfig.SOVRA_CLOUD_PROJECT_NUMBER > 0L

    @JavascriptInterface
    fun requestIntegrityToken(requestId: String, nonceBase64Url: String): Boolean {
        val projectNum = BuildConfig.SOVRA_CLOUD_PROJECT_NUMBER
        if (projectNum <= 0L) {
            emitResult(JSONObject().apply {
                put("requestId", requestId)
                put("ok", false)
                put("code", "ERR_PLAY_INTEGRITY_PROJECT_UNCONFIGURED")
                put("error", "SOVRA_CLOUD_PROJECT_NUMBER is not configured in BuildConfig")
            })
            return false
        }
        if (nonceBase64Url.length < 16) {
            emitResult(JSONObject().apply {
                put("requestId", requestId)
                put("ok", false)
                put("code", "ERR_INVALID_NONCE")
                put("error", "Cryptographic nonce (>= 16 chars base64url) is required")
            })
            return false
        }

        val integrityManager = IntegrityManagerFactory.create(activity.applicationContext)
        val req = IntegrityTokenRequest.builder()
            .setNonce(nonceBase64Url)
            .setCloudProjectNumber(projectNum)
            .build()

        integrityManager.requestIntegrityToken(req)
            .addOnSuccessListener { response ->
                emitResult(JSONObject().apply {
                    put("requestId", requestId)
                    put("ok", true)
                    put("integrityToken", response.token())
                })
            }
            .addOnFailureListener { err ->
                emitResult(JSONObject().apply {
                    put("requestId", requestId)
                    put("ok", false)
                    put("code", "ERR_PLAY_INTEGRITY_FAILED")
                    put("error", err.message ?: "Play Integrity request failed")
                })
            }
        return true
    }

    private fun emitResult(payload: JSONObject) {
        val quoted = JSONObject.quote(payload.toString())
        activity.runOnUiThread {
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('onPlayIntegrityResult', { detail: JSON.parse($quoted) }));",
                null
            )
        }
    }
}
