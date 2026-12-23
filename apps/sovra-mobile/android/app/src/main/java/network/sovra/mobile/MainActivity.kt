package network.sovra.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.bluetooth.BluetoothAdapter
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.widget.FrameLayout
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.util.Base64
import android.view.View
import android.view.WindowManager
import android.net.http.SslError
import android.webkit.*
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import network.sovra.mobile.ble.SovraBleForegroundService
import network.sovra.mobile.ble.SovraBleModule
import network.sovra.mobile.net.SovraHttpBridge
import network.sovra.mobile.p2p.SovraWifiDirectModule
import network.sovra.mobile.push.SovraUnifiedPushHub
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import network.sovra.mobile.push.SovraUnifiedPushJsBridge
import network.sovra.mobile.security.SovraBech32
import network.sovra.mobile.security.SovraHardwareKeystore
import network.sovra.mobile.security.SovraIntegrityJsBridge
import network.sovra.mobile.update.SovraUpdaterJsBridge
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var bleModule: SovraBleModule
    private lateinit var wifiDirectModule: SovraWifiDirectModule
    private lateinit var hardwareKeystore: SovraHardwareKeystore
    private var callWakeLock: PowerManager.WakeLock? = null
    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private var pendingWebPermissionRequest: PermissionRequest? = null
    private var configuredWebAppUrl: String = ""
    private var trustedWebOrigin: String? = null

    companion object {
        private const val PERMISSION_REQUEST_CODE = 1001
        private const val FILE_CHOOSER_REQUEST_CODE = 1002
        private const val MEDIA_PERMISSION_REQUEST_CODE = 1003
        private const val CALL_NOTIFICATION_CHANNEL_ID = "sovra_incoming_calls"
    }

    private fun extractOrigin(url: String?): String? {
        if (url.isNullOrBlank()) return null
        return try {
            val uri = Uri.parse(url.trim())
            val scheme = uri.scheme?.lowercase() ?: return null
            val authority = uri.authority?.lowercase() ?: return null
            if (scheme != "https" && scheme != "http") return null
            "$scheme://$authority"
        } catch (_: Exception) {
            null
        }
    }

    private fun isTrustedWebUrl(url: String?): Boolean {
        val origin = trustedWebOrigin ?: return false
        val targetOrigin = extractOrigin(url) ?: return false
        return targetOrigin == origin
    }

    private fun isLoopbackHost(host: String?): Boolean {
        val h = host?.lowercase() ?: return false
        return h == "localhost" || h == "127.0.0.1" || h == "10.0.2.2"
    }

    private fun showServerOfflineFallback(failingUrl: String?) {
        val safeRetry = configuredWebAppUrl
            .replace("&", "&amp;")
            .replace("\"", "&quot;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
        val safeDetail = (failingUrl ?: configuredWebAppUrl)
            .replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
        val html = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #090d16; color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 24px; box-sizing: border-box; }
  .card { width: 100%; max-width: 380px; background: #111827; border: 1px solid #1f2937; border-radius: 20px; padding: 24px; text-align: center; }
  h1 { font-size: 20px; margin: 0 0 8px; }
  p { font-size: 13px; color: #94a3b8; line-height: 1.5; margin: 0 0 18px; word-break: break-all; }
  a { display: block; padding: 13px 16px; border-radius: 12px; font-weight: 700; font-size: 14px; text-decoration: none; margin-bottom: 10px; }
  .primary { background: #10b981; color: #fff; }
  .secondary { background: #1e293b; color: #e2e8f0; border: 1px solid #334155; margin-bottom: 0; }
</style>
</head>
<body>
  <div class="card">
    <h1>Sovra Node Offline</h1>
    <p>Could not reach:<br/>$safeDetail</p>
    <a class="primary" href="$safeRetry">Retry Live Full App</a>
    <a class="secondary" href="file:///android_asset/index.html">Open Offline Mobile Mode</a>
  </div>
</body>
</html>"""
        webView.loadDataWithBaseURL("file:///android_asset/", html, "text/html", "UTF-8", null)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Dark system bars with proper WindowInsets padding (prevents Android 15/16 edge-to-edge overlap with clock/notch/battery)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.parseColor("#090d16")
        window.navigationBarColor = Color.parseColor("#090d16")
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        // WhatsApp-Grade: Allow activity to wake screen and display directly over lockscreen
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        }
        @Suppress("DEPRECATION")
        window.addFlags(
            WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
            WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
            WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
        )

        createCallNotificationChannel()

        val app = application as MainApplication
        bleModule = app.bleModule
        wifiDirectModule = app.wifiDirectModule
        hardwareKeystore = app.hardwareKeystore

        val candidateWebUrl = BuildConfig.SOVRA_WEB_APP_URL.trim()
        val candidateUri = if (candidateWebUrl.isNotEmpty()) Uri.parse(candidateWebUrl) else null
        val candidateOrigin = extractOrigin(candidateWebUrl)
        val schemeOk = candidateUri?.scheme?.equals("https", ignoreCase = true) == true ||
            (candidateUri?.scheme?.equals("http", ignoreCase = true) == true && isLoopbackHost(candidateUri.host))
        if (candidateWebUrl.isNotEmpty() && candidateOrigin != null && schemeOk) {
            configuredWebAppUrl = candidateWebUrl
            trustedWebOrigin = candidateOrigin
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#090d16"))
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                // Disable arbitrary file:// reads while allowing explicitly picked content:// URIs (Gallery / Photo Picker)
                allowFileAccess = false
                @Suppress("DEPRECATION")
                allowFileAccessFromFileURLs = false
                @Suppress("DEPRECATION")
                allowUniversalAccessFromFileURLs = false
                allowContentAccess = true
                mediaPlaybackRequiresUserGesture = false
                cacheMode = WebSettings.LOAD_DEFAULT
                useWideViewPort = true
                loadWithOverviewMode = true
                textZoom = 100
                setSupportMultipleWindows(false)
            }
            CookieManager.getInstance().setAcceptCookie(true)
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)

            setDownloadListener { downloadUrl, _, _, _, _ ->
                try {
                    val uri = Uri.parse(downloadUrl)
                    val s = uri.scheme?.lowercase()
                    if (s == "https" || s == "http") {
                        startActivity(Intent(Intent.ACTION_VIEW, uri).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        })
                    }
                } catch (_: Exception) {}
            }

            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val targetUri = request?.url ?: return false
                    val targetUrl = targetUri.toString()
                    if (targetUrl.startsWith("file:///android_asset/")) {
                        return false
                    }
                    val targetPath = (targetUri.path ?: "").lowercase()
                    val isApkDownload = targetPath.endsWith(".apk") || targetPath == "/download/sovra.apk" || targetPath == "/sovra.apk"
                    if (isTrustedWebUrl(targetUrl) && !isApkDownload) {
                        return false
                    }
                    return try {
                        val externalIntent = Intent(Intent.ACTION_VIEW, targetUri).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        startActivity(externalIntent)
                        true
                    } catch (_: Exception) {
                        true
                    }
                }

                override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                    super.onReceivedError(view, request, error)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
                        request?.isForMainFrame == true &&
                        configuredWebAppUrl.isNotEmpty() &&
                        isTrustedWebUrl(request.url?.toString())
                    ) {
                        showServerOfflineFallback(request.url?.toString())
                    }
                }

                override fun onReceivedSslError(view: WebView?, handler: SslErrorHandler?, error: SslError?) {
                    val approvedByPin = SovraHttpBridge.verifyWebViewSslErrorIfPinned(
                        error?.url,
                        error?.certificate,
                        handler
                    )
                    if (!approvedByPin) {
                        handler?.cancel()
                    }
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onPermissionRequest(request: PermissionRequest?) {
                    if (request == null) return
                    val origin = request.origin?.toString() ?: ""
                    val isAllowedOrigin = origin.startsWith("file://") || origin == "null" || isTrustedWebUrl(origin)
                    if (!isAllowedOrigin) {
                        request.deny()
                        return
                    }

                    val requiredOsPermissions = mutableListOf<String>()
                    val resources = request.resources ?: emptyArray()
                    if (resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                        if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                            requiredOsPermissions.add(Manifest.permission.RECORD_AUDIO)
                        }
                    }
                    if (resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
                        if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                            requiredOsPermissions.add(Manifest.permission.CAMERA)
                        }
                    }

                    if (requiredOsPermissions.isEmpty()) {
                        runOnUiThread {
                            try { request.grant(resources) } catch (_: Exception) {}
                        }
                    } else {
                        pendingWebPermissionRequest?.let { prev ->
                            try { prev.deny() } catch (_: Exception) {}
                        }
                        pendingWebPermissionRequest = request
                        ActivityCompat.requestPermissions(
                            this@MainActivity,
                            requiredOsPermissions.toTypedArray(),
                            MEDIA_PERMISSION_REQUEST_CODE
                        )
                    }
                }

                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    fileUploadCallback?.onReceiveValue(null)
                    fileUploadCallback = filePathCallback
                    return try {
                        val rawTypes = fileChooserParams?.acceptTypes
                            ?.flatMap { it.split(",") }
                            ?.map { it.trim() }
                            ?.filter { it.isNotEmpty() }
                            ?.distinct()
                            ?: emptyList()
                        val allowMultiple = fileChooserParams?.mode == FileChooserParams.MODE_OPEN_MULTIPLE

                        val pickerIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                            if (allowMultiple) {
                                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                            }
                            when {
                                rawTypes.size > 1 -> {
                                    type = "*/*"
                                    putExtra(Intent.EXTRA_MIME_TYPES, rawTypes.toTypedArray())
                                }
                                rawTypes.size == 1 -> {
                                    type = rawTypes[0]
                                }
                                else -> {
                                    type = "*/*"
                                }
                            }
                        }

                        val chooser = Intent.createChooser(pickerIntent, "Select Photo or Video")
                        startActivityForResult(chooser, FILE_CHOOSER_REQUEST_CODE)
                        true
                    } catch (_: Exception) {
                        try {
                            val fallback = Intent(Intent.ACTION_GET_CONTENT).apply {
                                addCategory(Intent.CATEGORY_OPENABLE)
                                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                type = "*/*"
                            }
                            startActivityForResult(Intent.createChooser(fallback, "Select Media"), FILE_CHOOSER_REQUEST_CODE)
                            true
                        } catch (_: Exception) {
                            fileUploadCallback?.onReceiveValue(null)
                            fileUploadCallback = null
                            false
                        }
                    }
                }
            }
        }

        // Bridge native Android BLE, Call, Wi-Fi Direct, HTTP/TLS/Tor, UnifiedPush, and Hardware Keystore directly into WebView runtime
        val bridge = SovraBleJsBridge(this, bleModule, webView)
        webView.addJavascriptInterface(bridge, "SovraBleNative")

        val callBridge = SovraCallJsBridge(this)
        webView.addJavascriptInterface(callBridge, "SovraCallNative")

        val wifiDirectBridge = SovraWifiDirectJsBridge(this, wifiDirectModule, webView)
        webView.addJavascriptInterface(wifiDirectBridge, "SovraWifiDirectNative")

        val keystoreBridge = SovraKeystoreJsBridge(this, webView, hardwareKeystore)
        webView.addJavascriptInterface(keystoreBridge, "SovraKeystoreNative")

        val httpBridge = SovraHttpBridge(this, webView)
        webView.addJavascriptInterface(httpBridge, "SovraHttpNative")

        val unifiedPushBridge = SovraUnifiedPushJsBridge(this)
        webView.addJavascriptInterface(unifiedPushBridge, "SovraUnifiedPushNative")
        SovraUnifiedPushHub.attachUi(this, webView)

        val updaterBridge = SovraUpdaterJsBridge(this, webView)
        webView.addJavascriptInterface(updaterBridge, "SovraUpdaterNative")

        val integrityBridge = SovraIntegrityJsBridge(this, webView)
        webView.addJavascriptInterface(integrityBridge, "SovraIntegrityNative")

        // Forward Wi-Fi Direct async discovery & media events into DOM CustomEvents
        wifiDirectModule.onDeviceDiscovered = { address, name, primaryType, status ->
            val json = org.json.JSONObject().apply {
                put("address", address)
                put("name", name)
                put("primaryType", primaryType)
                put("status", status)
            }
            val safeDiscovered = org.json.JSONObject.quote(json.toString())
            runOnUiThread {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('onWifiP2pDeviceDiscovered', { detail: JSON.parse($safeDiscovered) }));",
                    null
                )
            }
        }
        wifiDirectModule.onConnectionChanged = { isConn, isGo, goAddr ->
            val json = org.json.JSONObject().apply {
                put("isConnected", isConn)
                put("isGroupOwner", isGo)
                put("groupOwnerAddress", goAddr ?: "")
            }
            val safeConn = org.json.JSONObject.quote(json.toString())
            runOnUiThread {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('onWifiP2pConnectionChanged', { detail: JSON.parse($safeConn) }));",
                    null
                )
            }
        }
        wifiDirectModule.onIncomingMediaReceived = { transferId, senderAddr, dataB64, shaHex ->
            val json = org.json.JSONObject().apply {
                put("transferId", transferId)
                put("senderAddress", senderAddr)
                put("dataBase64", dataB64)
                put("sha256Hex", shaHex)
            }
            runOnUiThread {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('onWifiP2pIncomingMedia', { detail: $json }));",
                    null
                )
            }
        }

        // Forward native asynchronous BLE events to window event listeners in web runtime
        bleModule.onDeviceDiscovered = { address, rssi, serviceData, name ->
            val b64 = Base64.encodeToString(serviceData, Base64.NO_WRAP)
            val json = org.json.JSONObject().apply {
                put("address", address)
                put("rssi", rssi)
                put("serviceData", b64)
                put("name", name ?: ("Peer " + address.take(8)))
            }
            runOnUiThread {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('onDeviceDiscovered', { detail: $json }));",
                    null
                )
            }
        }

        bleModule.onIncomingDataReceived = { gattId, data ->
            val b64 = Base64.encodeToString(data, Base64.NO_WRAP)
            val json = org.json.JSONObject().apply {
                put("gattId", gattId)
                put("data", b64)
            }
            runOnUiThread {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('onIncomingDataReceived', { detail: $json }));",
                    null
                )
            }
        }

        bleModule.onPeerDisconnected = { gattId ->
            val json = org.json.JSONObject().apply {
                put("gattId", gattId)
            }
            runOnUiThread {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('onPeerDisconnected', { detail: $json }));",
                    null
                )
            }
        }

        val rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#090d16"))
            addView(
                webView,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
        }
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars()
                    or WindowInsetsCompat.Type.displayCutout()
                    or WindowInsetsCompat.Type.ime()
            )
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(rootContainer)
        ViewCompat.requestApplyInsets(rootContainer)

        // Request modern Bluetooth & Location permissions
        requestBlePermissions()

        // Load full live Sovra web super-app when configured, otherwise offline packaged bundle
        if (configuredWebAppUrl.isNotEmpty()) {
            webView.loadUrl(configuredWebAppUrl)
        } else {
            webView.loadUrl("file:///android_asset/index.html")
        }

        // Handle auto-answer or decline intents on launch
        handleCallIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleCallIntent(intent)
    }

    private fun handleCallIntent(intent: Intent?) {
        if (intent == null) return
        val deepLinkUri = intent.data
        if (deepLinkUri != null) {
            val urlJson = org.json.JSONObject.quote(deepLinkUri.toString())
            runOnUiThread {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('sovraDeepLink', { detail: { url: $urlJson } }));",
                    null
                )
            }
        }
        val autoAnswerCallId = intent.getStringExtra("autoAnswerCall")
        val declineCallId = intent.getStringExtra("declineCall")

        if (!autoAnswerCallId.isNullOrEmpty()) {
            dismissIncomingCallSystemNotification(autoAnswerCallId)
            runOnUiThread {
                webView.evaluateJavascript(
                    "window.autoAnswerIncomingCallById && window.autoAnswerIncomingCallById('$autoAnswerCallId');",
                    null
                )
            }
        } else if (!declineCallId.isNullOrEmpty()) {
            dismissIncomingCallSystemNotification(declineCallId)
            runOnUiThread {
                webView.evaluateJavascript(
                    "window.declineIncomingCall && window.declineIncomingCall();",
                    null
                )
            }
        }
    }

    private fun createCallNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val name = "Incoming Calls"
            val descriptionText = "High-priority full-screen incoming call notifications"
            val importance = NotificationManager.IMPORTANCE_HIGH
            val channel = NotificationChannel(CALL_NOTIFICATION_CHANNEL_ID, name, importance).apply {
                description = descriptionText
                enableLights(true)
                lightColor = Color.GREEN
                enableVibration(true)
                vibrationPattern = longArrayOf(0, 500, 250, 500, 250, 500, 250, 500)
                lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
                val ringtoneUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                val audioAttributes = AudioAttributes.Builder()
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                    .build()
                setSound(ringtoneUri, audioAttributes)
            }
            val notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            notificationManager.createNotificationChannel(channel)
        }
    }

    fun displayIncomingCallSystemNotification(callId: String, callerName: String, callType: String) {
        val notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        // Wake screen with PowerManager WakeLock
        try {
            val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
            if (callWakeLock == null) {
                @Suppress("DEPRECATION")
                callWakeLock = powerManager.newWakeLock(
                    PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
                    "sovra:incoming_call_wakelock"
                )
            }
            if (callWakeLock?.isHeld == false) {
                callWakeLock?.acquire(45000) // 45 seconds timeout
            }
        } catch (_: Exception) {}

        // Intent to accept call
        val acceptIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra("autoAnswerCall", callId)
            putExtra("callType", callType)
        }
        val acceptPendingIntent = PendingIntent.getActivity(
            this,
            callId.hashCode() + 1,
            acceptIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        // Intent to decline call
        val declineIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra("declineCall", callId)
        }
        val declinePendingIntent = PendingIntent.getActivity(
            this,
            callId.hashCode() + 2,
            declineIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        // Full-screen incoming call intent for lockscreen display
        val fullScreenIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra("incomingCallId", callId)
            putExtra("callerName", callerName)
            putExtra("callType", callType)
        }
        val fullScreenPendingIntent = PendingIntent.getActivity(
            this,
            callId.hashCode(),
            fullScreenIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val ringtoneUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)

        val notification = NotificationCompat.Builder(this, CALL_NOTIFICATION_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_call)
            .setContentTitle("Incoming " + (if (callType == "video") "Video" else "Voice") + " Call")
            .setContentText("$callerName is calling you on Sovra...")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setSound(ringtoneUri)
            .setVibrate(longArrayOf(0, 500, 250, 500, 250, 500, 250, 500))
            .setFullScreenIntent(fullScreenPendingIntent, true)
            .addAction(android.R.drawable.ic_menu_call, "🟢 Accept", acceptPendingIntent)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "🔴 Decline", declinePendingIntent)
            .build()

        notificationManager.notify(callId.hashCode(), notification)
    }

    fun dismissIncomingCallSystemNotification(callId: String?) {
        try {
            val notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (callId != null) {
                notificationManager.cancel(callId.hashCode())
            } else {
                notificationManager.cancelAll()
            }
        } catch (_: Exception) {}

        try {
            if (callWakeLock?.isHeld == true) {
                callWakeLock?.release()
                callWakeLock = null
            }
        } catch (_: Exception) {}
    }

    fun requestBlePermissions() {
        val permissions = mutableListOf<String>()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                permissions.add(Manifest.permission.POST_NOTIFICATIONS)
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.NEARBY_WIFI_DEVICES) != PackageManager.PERMISSION_GRANTED) {
                permissions.add(Manifest.permission.NEARBY_WIFI_DEVICES)
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED) {
                permissions.add(Manifest.permission.BLUETOOTH_SCAN)
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_ADVERTISE) != PackageManager.PERMISSION_GRANTED) {
                permissions.add(Manifest.permission.BLUETOOTH_ADVERTISE)
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                permissions.add(Manifest.permission.BLUETOOTH_CONNECT)
            }
        } else {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                permissions.add(Manifest.permission.ACCESS_FINE_LOCATION)
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                permissions.add(Manifest.permission.ACCESS_COARSE_LOCATION)
            }
        }

        if (permissions.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, permissions.toTypedArray(), PERMISSION_REQUEST_CODE)
        } else {
            startMeshForegroundServiceSafely()
        }
    }

    fun startMeshForegroundServiceSafely() {
        try {
            if (bleModule.hasPermissions()) {
                SovraBleForegroundService.start(this)
            }
        } catch (_: Exception) {}
    }

    fun requestEnableBluetooth() {
        try {
            val enableBtIntent = Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE)
            startActivity(enableBtIntent)
        } catch (e: Exception) {
            try {
                startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS))
            } catch (e2: Exception) {}
        }
    }

    fun openAppSettings() {
        try {
            val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.fromParts("package", packageName, null)
            }
            startActivity(intent)
        } catch (e: Exception) {}
    }

    fun openLocationSettings() {
        try {
            startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS))
        } catch (e: Exception) {}
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == PERMISSION_REQUEST_CODE) {
            val allGranted = grantResults.isNotEmpty() && grantResults.all { it == PackageManager.PERMISSION_GRANTED }
            if (allGranted) {
                startMeshForegroundServiceSafely()
                runOnUiThread {
                    webView.evaluateJavascript("if (typeof initBleNative === 'function') { initBleNative(); }", null)
                }
            }
        } else if (requestCode == MEDIA_PERMISSION_REQUEST_CODE) {
            val pending = pendingWebPermissionRequest
            pendingWebPermissionRequest = null
            if (pending != null) {
                val grantedResources = mutableListOf<String>()
                for (resName in pending.resources ?: emptyArray()) {
                    when (resName) {
                        PermissionRequest.RESOURCE_AUDIO_CAPTURE -> {
                            if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                                grantedResources.add(resName)
                            }
                        }
                        PermissionRequest.RESOURCE_VIDEO_CAPTURE -> {
                            if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                                grantedResources.add(resName)
                            }
                        }
                        else -> grantedResources.add(resName)
                    }
                }
                runOnUiThread {
                    try {
                        if (grantedResources.isNotEmpty()) {
                            pending.grant(grantedResources.toTypedArray())
                        } else {
                            pending.deny()
                        }
                    } catch (_: Exception) {}
                }
            }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == FILE_CHOOSER_REQUEST_CODE) {
            var results: Array<Uri>? = null
            if (resultCode == RESULT_OK && data != null) {
                val clip = data.clipData
                if (clip != null && clip.itemCount > 0) {
                    val uris = ArrayList<Uri>(clip.itemCount)
                    for (i in 0 until clip.itemCount) {
                        clip.getItemAt(i)?.uri?.let { uris.add(it) }
                    }
                    if (uris.isNotEmpty()) {
                        results = uris.toTypedArray()
                    }
                } else if (data.data != null) {
                    results = arrayOf(data.data!!)
                } else {
                    results = WebChromeClient.FileChooserParams.parseResult(resultCode, data)
                }
            }
            fileUploadCallback?.onReceiveValue(results)
            fileUploadCallback = null
        }
    }

    override fun onBackPressed() {
        webView.evaluateJavascript(
            "(function() { if (typeof activeRecipient !== 'undefined' && activeRecipient !== null) { closeThread(); return 'closed'; } return 'none'; })()"
        ) { result ->
            if (result != "\"closed\"") {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    super.onBackPressed()
                }
            }
        }
    }
}

class SovraBleJsBridge(
    private val activity: MainActivity,
    private val bleModule: SovraBleModule,
    private val webView: WebView
) {
    @JavascriptInterface
    fun isAvailable(): Boolean = bleModule.isAvailable()

    @JavascriptInterface
    fun isBluetoothEnabled(): Boolean = bleModule.isBluetoothEnabled()

    @JavascriptInterface
    fun hasPermissions(): Boolean = bleModule.hasPermissions()

    @JavascriptInterface
    fun isLocationEnabled(): Boolean = bleModule.isLocationEnabled()

    @JavascriptInterface
    fun requiresLocationServices(): Boolean = bleModule.requiresLocationServices()

    @JavascriptInterface
    fun isIgnoringBatteryOptimizations(): Boolean = bleModule.isIgnoringBatteryOptimizations()

    @JavascriptInterface
    fun requestIgnoreBatteryOptimizations() {
        activity.runOnUiThread {
            bleModule.requestIgnoreBatteryOptimizations()
        }
    }

    @JavascriptInterface
    fun registerPeerIdentity(did: String, address: String) {
        bleModule.registerPeerIdentity(did, address)
    }

    @JavascriptInterface
    fun resolveAddressForDid(did: String): String = bleModule.resolveAddressForDid(did)

    @JavascriptInterface
    fun requestPermissions() {
        activity.runOnUiThread {
            activity.requestBlePermissions()
        }
    }

    @JavascriptInterface
    fun requestEnableBluetooth() {
        activity.runOnUiThread {
            activity.requestEnableBluetooth()
        }
    }

    @JavascriptInterface
    fun openAppSettings() {
        activity.runOnUiThread {
            activity.openAppSettings()
        }
    }

    @JavascriptInterface
    fun openLocationSettings() {
        activity.runOnUiThread {
            activity.openLocationSettings()
        }
    }

    @JavascriptInterface
    fun startAdvertising(serviceUuid: String, dataBase64: String): Boolean {
        val bytes = try {
            Base64.decode(dataBase64, Base64.DEFAULT)
        } catch (e: Exception) {
            ByteArray(0)
        }
        val username = try {
            String(bytes, Charsets.UTF_8).trim()
        } catch (e: Exception) {
            ""
        }
        if (!bleModule.hasPermissions() || !bleModule.isBluetoothEnabled()) {
            return false
        }
        activity.startMeshForegroundServiceSafely()
        bleModule.startAdvertising(serviceUuid, bytes, username) { ok, errMsg ->
            val json = org.json.JSONObject().apply {
                put("ok", ok)
                put("error", errMsg ?: "")
            }
            activity.runOnUiThread {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('onBleAdvertiseResult', { detail: $json }));",
                    null
                )
            }
        }
        return true
    }

    @JavascriptInterface
    fun stopAdvertising() {
        bleModule.stopAdvertising()
    }

    @JavascriptInterface
    fun startScanning(serviceUuid: String): Boolean {
        if (!bleModule.hasPermissions() || !bleModule.isBluetoothEnabled()) {
            return false
        }
        activity.startMeshForegroundServiceSafely()
        bleModule.startScanning(serviceUuid) { ok, errMsg ->
            val json = org.json.JSONObject().apply {
                put("ok", ok)
                put("error", errMsg ?: "")
            }
            activity.runOnUiThread {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('onBleScanResult', { detail: $json }));",
                    null
                )
            }
        }
        return true
    }

    @JavascriptInterface
    fun stopScanning() {
        bleModule.stopScanning()
    }

    @JavascriptInterface
    fun sendData(targetAddress: String, dataBase64: String): Boolean {
        val bytes = try {
            Base64.decode(dataBase64, Base64.DEFAULT)
        } catch (e: Exception) {
            ByteArray(0)
        }
        bleModule.sendDataToAddress(targetAddress, bytes)
        return true
    }

    @JavascriptInterface
    fun broadcastData(dataBase64: String): Boolean {
        val bytes = try {
            Base64.decode(dataBase64, Base64.DEFAULT)
        } catch (e: Exception) {
            ByteArray(0)
        }
        bleModule.broadcastDataToDiscoveredPeers(bytes)
        return true
    }

    @JavascriptInterface
    fun connectGatt(targetAddress: String): Boolean {
        if (!bleModule.hasPermissions() || !bleModule.isBluetoothEnabled()) {
            return false
        }
        bleModule.connectGatt(targetAddress) { ok, gattId, mtu, errMsg ->
            activity.runOnUiThread {
                if (ok && gattId != null) {
                    webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('onGattConnected', { detail: { gattId: '$gattId', address: '$targetAddress', mtu: $mtu } }));",
                        null
                    )
                } else {
                    val errJson = org.json.JSONObject.quote(errMsg ?: "GATT connection failed")
                    webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('onGattError', { detail: { address: '$targetAddress', error: $errJson } }));",
                        null
                    )
                }
            }
        }
        return true
    }

    @JavascriptInterface
    fun disconnectGatt(gattId: String) {
        bleModule.disconnectGatt(gattId)
    }

    @JavascriptInterface
    fun writeCharacteristic(gattId: String, dataBase64: String): Boolean {
        val bytes = try {
            Base64.decode(dataBase64, Base64.DEFAULT)
        } catch (e: Exception) {
            ByteArray(0)
        }
        bleModule.writeCharacteristic(gattId, bytes) { ok, errMsg ->
            val json = org.json.JSONObject().apply {
                put("gattId", gattId)
                put("ok", ok)
                put("error", errMsg ?: "")
            }
            activity.runOnUiThread {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('onGattWriteResult', { detail: $json }));",
                    null
                )
            }
        }
        return true
    }
}

class SovraCallJsBridge(private val activity: MainActivity) {
    @JavascriptInterface
    fun showIncomingCallNotification(callId: String, callerName: String, callType: String) {
        activity.runOnUiThread {
            activity.displayIncomingCallSystemNotification(callId, callerName, callType)
        }
    }

    @JavascriptInterface
    fun cancelIncomingCallNotification(callId: String) {
        activity.runOnUiThread {
            activity.dismissIncomingCallSystemNotification(callId)
        }
    }
}

class SovraWifiDirectJsBridge(
    private val activity: MainActivity,
    private val wifiDirect: SovraWifiDirectModule,
    private val webView: WebView
) {
    @JavascriptInterface
    fun isAvailable(): Boolean = wifiDirect.isAvailable()

    @JavascriptInterface
    fun hasPermissions(): Boolean = wifiDirect.hasPermissions()

    @JavascriptInterface
    fun discoverPeers(): Boolean {
        if (!wifiDirect.hasPermissions()) return false
        wifiDirect.discoverPeers { ok, errMsg ->
            val json = org.json.JSONObject().apply {
                put("ok", ok)
                put("error", errMsg ?: "")
            }
            activity.runOnUiThread {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('onWifiP2pDiscoverResult', { detail: $json }));",
                    null
                )
            }
        }
        return true
    }

    @JavascriptInterface
    fun connectPeer(deviceAddress: String): Boolean {
        if (!wifiDirect.hasPermissions()) return false
        wifiDirect.connectPeer(deviceAddress) { ok, errMsg ->
            val json = org.json.JSONObject().apply {
                put("ok", ok)
                put("address", deviceAddress)
                put("error", errMsg ?: "")
            }
            activity.runOnUiThread {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('onWifiP2pConnectResult', { detail: $json }));",
                    null
                )
            }
        }
        return true
    }

    @JavascriptInterface
    fun createGroup(): Boolean {
        wifiDirect.createGroup { _, _ -> }
        return true
    }

    @JavascriptInterface
    fun removeGroup() {
        wifiDirect.removeGroup { _ -> }
    }

    @JavascriptInterface
    fun sendMediaPayload(targetHost: String, port: Int, transferId: String, base64Payload: String): Boolean {
        wifiDirect.sendMediaPayload(targetHost, port, transferId, base64Payload) { ok, resultOrErr ->
            val json = org.json.JSONObject().apply {
                put("transferId", transferId)
                put("ok", ok)
                put("result", resultOrErr ?: "")
            }
            activity.runOnUiThread {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('onWifiP2pSendResult', { detail: $json }));",
                    null
                )
            }
        }
        return true
    }
}

class SovraKeystoreJsBridge(
    private val activity: AppCompatActivity,
    private val webView: WebView,
    private val hardwareKeystore: SovraHardwareKeystore
) {
    @JavascriptInterface
    fun isHardwareBacked(): Boolean = hardwareKeystore.isHardwareBacked()

    @JavascriptInterface
    fun isStrongBoxOrTee(): Boolean = hardwareKeystore.isStrongBoxOrTee()

    @JavascriptInterface
    fun isBiometricAvailable(): Boolean = hardwareKeystore.canAuthenticateBiometric(activity)

    @JavascriptInterface
    fun deriveCosmosAddressFromDid(did: String): String = SovraBech32.deriveCosmosAddressFromDid(did)

    @JavascriptInterface
    fun wrapSecret(secretBase64: String): String = hardwareKeystore.wrapSecret(secretBase64)

    @JavascriptInterface
    fun unwrapSecret(wrappedJson: String): String = hardwareKeystore.unwrapSecret(wrappedJson)

    @JavascriptInterface
    fun wrapSecretBiometric(requestId: String, secretBase64: String): Boolean {
        if (!hardwareKeystore.canAuthenticateBiometric(activity)) {
            emitBiometricResult(requestId, false, "ERR_BIOMETRIC_UNAVAILABLE", "Biometric or device credential hardware unavailable", null)
            return false
        }
        return try {
            val cipher = hardwareKeystore.getBiometricEncryptCipher()
            showBiometricPrompt(
                requestId = requestId,
                title = "Protect Sovra Secret Key",
                subtitle = "Authenticate to seal key material in hardware keystore",
                cryptoObject = BiometricPrompt.CryptoObject(cipher)
            ) { authCipher ->
                val wrapped = hardwareKeystore.wrapSecretWithAuthenticatedCipher(secretBase64, authCipher)
                emitBiometricResult(requestId, true, null, null, wrapped)
            }
            true
        } catch (e: Exception) {
            emitBiometricResult(requestId, false, "ERR_BIOMETRIC_INIT_FAILED", e.message ?: "Cipher init failed", null)
            false
        }
    }

    @JavascriptInterface
    fun unwrapSecretBiometric(requestId: String, wrappedJson: String): Boolean {
        if (!hardwareKeystore.canAuthenticateBiometric(activity)) {
            emitBiometricResult(requestId, false, "ERR_BIOMETRIC_UNAVAILABLE", "Biometric or device credential hardware unavailable", null)
            return false
        }
        return try {
            val cipher = hardwareKeystore.getBiometricDecryptCipher(wrappedJson)
            showBiometricPrompt(
                requestId = requestId,
                title = "Unlock Sovra Signing Key",
                subtitle = "Authenticate to authorize cryptographic operation",
                cryptoObject = BiometricPrompt.CryptoObject(cipher)
            ) { authCipher ->
                val unwrapped = hardwareKeystore.unwrapSecretWithAuthenticatedCipher(wrappedJson, authCipher)
                emitBiometricResult(requestId, true, null, null, unwrapped)
            }
            true
        } catch (e: Exception) {
            emitBiometricResult(requestId, false, "ERR_BIOMETRIC_INIT_FAILED", e.message ?: "Cipher init failed", null)
            false
        }
    }

    private fun showBiometricPrompt(
        requestId: String,
        title: String,
        subtitle: String,
        cryptoObject: BiometricPrompt.CryptoObject,
        onAuthenticated: (javax.crypto.Cipher) -> Unit
    ) {
        activity.runOnUiThread {
            val executor = ContextCompat.getMainExecutor(activity)
            val prompt = BiometricPrompt(activity, executor, object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    val authedCipher = result.cryptoObject?.cipher
                    if (authedCipher == null) {
                        emitBiometricResult(requestId, false, "ERR_CRYPTO_OBJECT_MISSING", "Authenticated CryptoObject missing", null)
                        return
                    }
                    try {
                        onAuthenticated(authedCipher)
                    } catch (e: Exception) {
                        emitBiometricResult(requestId, false, "ERR_KEYSTORE_OP_FAILED", e.message ?: "Keystore operation failed", null)
                    }
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    emitBiometricResult(requestId, false, "ERR_BIOMETRIC_AUTH_$errorCode", errString.toString(), null)
                }

                override fun onAuthenticationFailed() {
                    // Prompt stays visible for retries until user cancels or locks out
                }
            })

            val promptBuilder = BiometricPrompt.PromptInfo.Builder()
                .setTitle(title)
                .setSubtitle(subtitle)
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                promptBuilder.setAllowedAuthenticators(
                    BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL
                )
            } else {
                promptBuilder
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                    .setNegativeButtonText("Cancel")
            }
            prompt.authenticate(promptBuilder.build(), cryptoObject)
        }
    }

    private fun emitBiometricResult(
        requestId: String,
        ok: Boolean,
        code: String?,
        error: String?,
        payload: String?
    ) {
        val obj = JSONObject().apply {
            put("requestId", requestId)
            put("ok", ok)
            if (code != null) put("code", code)
            if (error != null) put("error", error)
            if (payload != null) put("result", payload)
        }
        val quoted = JSONObject.quote(obj.toString())
        activity.runOnUiThread {
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('onBiometricKeystoreResult', { detail: JSON.parse($quoted) }));",
                null
            )
        }
    }
}
