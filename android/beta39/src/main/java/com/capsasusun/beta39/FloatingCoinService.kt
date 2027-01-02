package com.capsasusun.beta39

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Base64
import android.view.Gravity
import android.view.LayoutInflater
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.core.app.NotificationCompat
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.abs

class FloatingCoinService : Service() {

    private lateinit var windowManager: WindowManager
    private var overlayView: View? = null
    private lateinit var coinCircle: LinearLayout
    private lateinit var tvCoinTitle: TextView
    private lateinit var tvCoinCount: TextView
    private lateinit var tvCoinToast: TextView

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null

    private var screenWidth = 1080
    private var screenHeight = 1920
    private var screenDpi = 320

    private var serverUrl = ""
    private var roomCode = "9198"
    private var seat = 1
    private var autoWatch = true

    private val mainHandler = Handler(Looper.getMainLooper())
    private val executor = Executors.newCachedThreadPool()
    private val autoWatchExecutor = Executors.newSingleThreadExecutor()
    private val scanGeneration = AtomicInteger(0)
    @Volatile private var activeConnection: HttpURLConnection? = null
    @Volatile private var autoWatchRunning = false
    @Volatile private var isScanningNow = false
    @Volatile private var lockedForCurrentScreen = false
    private var lastGrid: IntArray? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val metrics = resources.displayMetrics
        screenWidth = metrics.widthPixels.coerceAtLeast(720)
        screenHeight = metrics.heightPixels.coerceAtLeast(1280)
        screenDpi = metrics.densityDpi
        createNotificationChannel()
    }

    private val projectionCallback = object : MediaProjection.Callback() {
        override fun onStop() {
            mainHandler.post {
                teardownProjection()
                updateCoinUi("STOP", false, "Izin tangkap layar berhenti. Aktifkan ulang dari app.")
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val notification = buildNotification()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIF_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                )
            } else {
                startForeground(NOTIF_ID, notification)
            }
        } catch (e: Exception) {
            mainHandler.post {
                Toast.makeText(
                    this,
                    "Gagal mulai layanan layar: ${e.message ?: "cek izin notifikasi/layar"}",
                    Toast.LENGTH_LONG
                ).show()
            }
            stopSelf()
            return START_NOT_STICKY
        }

        if (intent == null) return START_NOT_STICKY

        val resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
        val data: Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(EXTRA_DATA, Intent::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(EXTRA_DATA)
        }

        serverUrl = (intent.getStringExtra(EXTRA_SERVER_URL) ?: "").trim().trimEnd('/')
            .ifEmpty { getString(R.string.default_server_url) }
        roomCode = intent.getStringExtra(EXTRA_ROOM_CODE) ?: "9198"
        seat = intent.getIntExtra(EXTRA_SEAT, 1)
        autoWatch = intent.getBooleanExtra(EXTRA_AUTO_WATCH, true)

        if (resultCode == Activity.RESULT_OK && data != null) {
            // Show floating coin FIRST so it always appears even if projection takes a moment
            showOverlay()
            try {
                setupProjection(resultCode, data)
                if (autoWatch) {
                    startAutoWatchLoop()
                }
                updateCoinUi("SCAN", false, "Koin P$seat aktif! Buka meja IDN.")
            } catch (e: Exception) {
                updateCoinUi("ERR", false, "Layar belum siap: ${e.message ?: "ulangi izin layar"}")
            }
        } else {
            stopSelf()
        }

        return START_NOT_STICKY
    }

    private fun setupProjection(resultCode: Int, data: Intent) {
        teardownProjection()
        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val projection = mpm.getMediaProjection(resultCode, data)
            ?: throw IllegalStateException("MediaProjection kosong")
        mediaProjection = projection

        // REQUIRED on Android 14+ (API 34): must register callback BEFORE createVirtualDisplay()
        projection.registerCallback(projectionCallback, mainHandler)

        // Downscale virtual display slightly for fast zero-lag capture
        val capW = if (screenWidth > 1080) 1080 else screenWidth
        val capH = (capW.toFloat() * screenHeight / screenWidth).toInt().coerceAtLeast(720)

        val reader = ImageReader.newInstance(capW, capH, PixelFormat.RGBA_8888, 2)
        imageReader = reader
        virtualDisplay = projection.createVirtualDisplay(
            "Beta39ScreenReader",
            capW,
            capH,
            screenDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            reader.surface,
            null,
            mainHandler
        )
    }

    private fun showOverlay() {
        if (overlayView != null) {
            tvCoinTitle.text = "P$seat"
            return
        }

        val view = LayoutInflater.from(this).inflate(R.layout.overlay_floating_coin, null)
        overlayView = view
        coinCircle = view.findViewById(R.id.coinCircle)
        tvCoinTitle = view.findViewById(R.id.tvCoinTitle)
        tvCoinCount = view.findViewById(R.id.tvCoinCount)
        tvCoinToast = view.findViewById(R.id.tvCoinToast)

        tvCoinTitle.text = "P$seat"
        tvCoinCount.text = "SCAN"

        val layoutFlag = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            layoutFlag,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = 24
            y = 220
        }

        var initX = 0
        var initY = 0
        var touchX = 0f
        var touchY = 0f
        var isDragging = false

        coinCircle.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    initX = params.x
                    initY = params.y
                    touchX = event.rawX
                    touchY = event.rawY
                    isDragging = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - touchX).toInt()
                    val dy = (event.rawY - touchY).toInt()
                    if (abs(dx) > 12 || abs(dy) > 12) {
                        isDragging = true
                        params.x = initX + dx
                        params.y = initY + dy
                        windowManager.updateViewLayout(view, params)
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!isDragging) {
                        onCoinTapped()
                    }
                    true
                }
                else -> false
            }
        }

        coinCircle.setOnLongClickListener {
            val openApp = Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(openApp)
            true
        }

        try {
            windowManager.addView(view, params)
        } catch (e: Exception) {
            overlayView = null
            Toast.makeText(
                this,
                "Koin gagal muncul — cek izin 'Tampil di atas aplikasi lain'!",
                Toast.LENGTH_LONG
            ).show()
        }
    }

    private fun startAutoWatchLoop() {
        if (autoWatchRunning) return
        autoWatchRunning = true
        autoWatchExecutor.execute {
            try {
                while (autoWatchRunning) {
                    Thread.sleep(1500)
                    if (!autoWatchRunning || isScanningNow) continue
                    val snap = captureScreenFrame() ?: continue
                    val prev = lastGrid
                    if (prev != null && !gridChangedSignificantly(prev, snap.grid)) {
                        continue
                    }
                    lastGrid = snap.grid
                    lockedForCurrentScreen = false
                    triggerScanPass(isAuto = true)
                }
            } catch (_: InterruptedException) {
                // Stopped cleanly
            }
        }
    }

    private fun onCoinTapped() {
        lockedForCurrentScreen = false
        triggerScanPass(isAuto = false)
    }

    private fun triggerScanPass(isAuto: Boolean) {
        // Increment generation and disconnect any previous slow request immediately (zero queue wait)
        val gen = scanGeneration.incrementAndGet()
        isScanningNow = true
        try {
            activeConnection?.disconnect()
        } catch (_: Exception) {
        }
        updateCoinUi("...", false, if (isAuto) "Auto-baca P$seat..." else "Membaca layar P$seat...")

        executor.execute {
            try {
                var attempt = 0
                while (gen == scanGeneration.get() && attempt < 6) {
                    val snap = captureScreenFrame()
                    if (snap == null) {
                        Thread.sleep(150)
                        attempt++
                        continue
                    }
                    lastGrid = snap.grid

                    try {
                        val result = pushImageToServer(snap.base64Jpeg)
                        if (gen != scanGeneration.get()) return@execute

                        if (result.statusCode == 429) {
                            updateCoinUi("429", false, "Kuota AI penuh, coba lagi sebentar")
                            return@execute
                        }

                        if (result.cardCount >= 13) {
                            lockedForCurrentScreen = true
                            updateCoinUi("13/13", true, "P$seat 13/13 Sinkron ke Induk!")
                            return@execute
                        } else {
                            if (isAuto && result.cardCount == 0 && attempt >= 1) {
                                // Screen has no cards yet (e.g. lobby/animation); wait for next screen change
                                updateCoinUi("AUTO", false, "Menunggu kartu tampil...")
                                return@execute
                            }
                            updateCoinUi(
                                "${result.cardCount}/13",
                                false,
                                "Baru ${result.cardCount}/13, refresh otomatis..."
                            )
                            attempt++
                            Thread.sleep(320)
                        }
                    } catch (e: Exception) {
                        if (gen != scanGeneration.get()) return@execute
                        updateCoinUi("ERR", false, e.message ?: "Gagal kirim ke server")
                        return@execute
                    }
                }
            } catch (_: InterruptedException) {
                // Service stopped cleanly
            } finally {
                if (gen == scanGeneration.get()) {
                    isScanningNow = false
                }
            }
        }
    }

    private data class ScreenSnap(val base64Jpeg: String, val grid: IntArray)

    private fun captureScreenFrame(): ScreenSnap? {
        val reader = imageReader ?: return null
        val image = reader.acquireLatestImage() ?: return null
        try {
            val planes = image.planes
            val buffer = planes[0].buffer
            val pixelStride = planes[0].pixelStride
            val rowStride = planes[0].rowStride
            val rowPadding = rowStride - pixelStride * image.width

            val rawBmp = Bitmap.createBitmap(
                image.width + rowPadding / pixelStride,
                image.height,
                Bitmap.Config.ARGB_8888
            )
            rawBmp.copyPixelsFromBuffer(buffer)
            val cropped = Bitmap.createBitmap(rawBmp, 0, 0, image.width, image.height)
            if (rawBmp != cropped) rawBmp.recycle()

            val grid = computeGridSignature(cropped)
            val out = ByteArrayOutputStream()
            cropped.compress(Bitmap.CompressFormat.JPEG, 88, out)
            cropped.recycle()
            val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
            return ScreenSnap(b64, grid)
        } finally {
            image.close()
        }
    }

    private fun computeGridSignature(bmp: Bitmap): IntArray {
        val small = Bitmap.createScaledBitmap(bmp, 8, 8, false)
        val grid = IntArray(64)
        for (y in 0 until 8) {
            for (x in 0 until 8) {
                val px = small.getPixel(x, y)
                val r = (px shr 16) and 0xFF
                val g = (px shr 8) and 0xFF
                val b = px and 0xFF
                grid[y * 8 + x] = (r + g + b) / 3
            }
        }
        small.recycle()
        return grid
    }

    private fun gridChangedSignificantly(a: IntArray, b: IntArray): Boolean {
        var diffSum = 0
        for (i in 0 until 64) {
            diffSum += abs(a[i] - b[i])
        }
        return (diffSum / 64) > 10
    }

    private data class PushResponse(val statusCode: Int, val cardCount: Int)

    private fun pushImageToServer(base64Jpeg: String): PushResponse {
        val endpoint = "$serverUrl/api/rooms/$roomCode/push"
        val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 8000
            readTimeout = 30000
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
        }
        activeConnection = conn

        val payload = JSONObject().apply {
            put("seat", seat)
            put("imageBase64", base64Jpeg)
            put("mimeType", "image/jpeg")
        }

        try {
            conn.outputStream.use { os ->
                os.write(payload.toString().toByteArray(Charsets.UTF_8))
            }

            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val bodyText = stream?.bufferedReader()?.use { it.readText() } ?: "{}"

            if (code == 429) {
                return PushResponse(429, 0)
            }
            if (code !in 200..299) {
                val errMsg = JSONObject(bodyText).optString("error", "HTTP $code")
                throw RuntimeException(errMsg)
            }

            val json = JSONObject(bodyText)
            val count = json.optInt("cardCount", 0)
            return PushResponse(code, count)
        } finally {
            if (activeConnection === conn) {
                activeConnection = null
            }
            conn.disconnect()
        }
    }

    private fun updateCoinUi(countText: String, isComplete: Boolean, toastMsg: String) {
        mainHandler.post {
            if (overlayView == null) return@post
            tvCoinTitle.text = "P$seat"
            tvCoinCount.text = countText
            coinCircle.setBackgroundResource(
                if (isComplete) R.drawable.bg_coin_green else R.drawable.bg_coin_amber
            )
            tvCoinToast.text = toastMsg
            tvCoinToast.visibility = View.VISIBLE
            mainHandler.removeCallbacks(hideToastRunnable)
            mainHandler.postDelayed(hideToastRunnable, 3200)
        }
    }

    private val hideToastRunnable = Runnable {
        if (overlayView != null) {
            tvCoinToast.visibility = View.GONE
        }
    }

    private fun teardownProjection() {
        try {
            virtualDisplay?.release()
        } catch (_: Exception) {}
        virtualDisplay = null
        try {
            imageReader?.close()
        } catch (_: Exception) {}
        imageReader = null
        try {
            mediaProjection?.unregisterCallback(projectionCallback)
            mediaProjection?.stop()
        } catch (_: Exception) {}
        mediaProjection = null
    }

    override fun onDestroy() {
        autoWatchRunning = false
        scanGeneration.incrementAndGet()
        try {
            activeConnection?.disconnect()
        } catch (_: Exception) {
        }
        autoWatchExecutor.shutdownNow()
        executor.shutdownNow()
        teardownProjection()
        overlayView?.let { windowManager.removeView(it) }
        overlayView = null
        super.onDestroy()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val chan = NotificationChannel(
                CHANNEL_ID,
                "Beta39 Floating Coin Scanner",
                NotificationManager.IMPORTANCE_LOW
            )
            val nm = getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(chan)
        }
    }

    private fun buildNotification(): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Beta39 P$seat Aktif (Kamar $roomCode)")
            .setContentText("Koin mengambang siap baca layar & sinkron ke HP Induk")
            .setSmallIcon(android.R.drawable.ic_menu_camera)
            .setOngoing(true)
            .build()
    }

    companion object {
        const val EXTRA_RESULT_CODE = "result_code"
        const val EXTRA_DATA = "data"
        const val EXTRA_SERVER_URL = "server_url"
        const val EXTRA_ROOM_CODE = "room_code"
        const val EXTRA_SEAT = "seat"
        const val EXTRA_AUTO_WATCH = "auto_watch"

        private const val CHANNEL_ID = "beta39_floating_coin"
        private const val NOTIF_ID = 3901
    }
}
