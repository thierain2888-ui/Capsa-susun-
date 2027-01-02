package com.capsasusun.beta39

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.EditText
import android.widget.RadioGroup
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {

    private lateinit var etServerUrl: EditText
    private lateinit var etRoomCode: EditText
    private lateinit var rgSeat: RadioGroup
    private lateinit var swAutoWatch: Switch
    private lateinit var tvStatus: TextView

    private val screenCaptureLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            if (result.resultCode == Activity.RESULT_OK && result.data != null) {
                val serverUrl = normalizeServerUrl(etServerUrl.text.toString())
                val roomCode = normalizeRoomCode(etRoomCode.text.toString())
                val seat = selectedSeat()
                val autoWatch = swAutoWatch.isChecked
                savePrefs(serverUrl, roomCode, seat, autoWatch)

                val serviceIntent = Intent(this, FloatingCoinService::class.java).apply {
                    putExtra(FloatingCoinService.EXTRA_RESULT_CODE, result.resultCode)
                    putExtra(FloatingCoinService.EXTRA_DATA, result.data)
                    putExtra(FloatingCoinService.EXTRA_SERVER_URL, serverUrl)
                    putExtra(FloatingCoinService.EXTRA_ROOM_CODE, roomCode)
                    putExtra(FloatingCoinService.EXTRA_SEAT, seat)
                    putExtra(FloatingCoinService.EXTRA_AUTO_WATCH, autoWatch)
                }
                try {
                    ContextCompat.startForegroundService(this, serviceIntent)
                    tvStatus.text = if (autoWatch) {
                        "Koin Mengambang P$seat + Auto-Baca aktif (Kamar $roomCode). Buka game, kartu terbaca otomatis ke Induk!"
                    } else {
                        "Koin Mengambang P$seat aktif (Kamar $roomCode). Ketuk koin saat kartu muncul!"
                    }
                    etServerUrl.postDelayed({ moveTaskToBack(true) }, 350L)
                } catch (e: Exception) {
                    tvStatus.text = "Gagal memunculkan koin: ${e.message ?: "cek izin layar & notifikasi"}"
                }
            } else {
                tvStatus.text = "Izin tangkap layar dibatalkan. Tekan Munculkan Koin Mengambang lagi."
            }
        }

    private val notifPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { _ ->
            requestScreenCapture()
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        etServerUrl = findViewById(R.id.etServerUrl)
        etRoomCode = findViewById(R.id.etRoomCode)
        rgSeat = findViewById(R.id.rgSeat)
        swAutoWatch = findViewById(R.id.swAutoWatch)
        tvStatus = findViewById(R.id.tvStatus)

        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val defaultUrl = getString(R.string.default_server_url)
        val savedUrl = prefs.getString(KEY_SERVER_URL, defaultUrl)?.trim().orEmpty().ifEmpty { defaultUrl }
        val savedRoom = prefs.getString(KEY_ROOM_CODE, "9198")?.trim().orEmpty().ifEmpty { "9198" }
        val savedSeat = prefs.getInt(KEY_SEAT, 1)
        val savedAuto = prefs.getBoolean(KEY_AUTO_WATCH, true)

        etServerUrl.setText(savedUrl)
        etRoomCode.setText(savedRoom)
        swAutoWatch.isChecked = savedAuto
        when (savedSeat) {
            2 -> rgSeat.check(R.id.rbP2)
            3 -> rgSeat.check(R.id.rbP3)
            else -> rgSeat.check(R.id.rbP1)
        }

        findViewById<Button>(R.id.btnOverlayPerm).setOnClickListener {
            if (!Settings.canDrawOverlays(this)) {
                val intent = Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:$packageName")
                )
                startActivity(intent)
            } else {
                Toast.makeText(this, "Izin Mengambang sudah aktif!", Toast.LENGTH_SHORT).show()
            }
        }

        findViewById<Button>(R.id.btnStartCoin).setOnClickListener {
            if (!Settings.canDrawOverlays(this)) {
                Toast.makeText(
                    this,
                    "Aktifkan dulu izin Mengambang (SYSTEM_ALERT_WINDOW)",
                    Toast.LENGTH_LONG
                ).show()
                val intent = Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:$packageName")
                )
                startActivity(intent)
                return@setOnClickListener
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            } else {
                requestScreenCapture()
            }
        }

        findViewById<Button>(R.id.btnStopCoin).setOnClickListener {
            stopService(Intent(this, FloatingCoinService::class.java))
            tvStatus.text = "Koin Mengambang dimatikan."
        }
    }

    private fun requestScreenCapture() {
        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        screenCaptureLauncher.launch(mpm.createScreenCaptureIntent())
    }

    private fun selectedSeat(): Int {
        return when (rgSeat.checkedRadioButtonId) {
            R.id.rbP2 -> 2
            R.id.rbP3 -> 3
            else -> 1
        }
    }

    private fun normalizeServerUrl(raw: String): String {
        val trimmed = raw.trim().trimEnd('/')
        return trimmed.ifEmpty { getString(R.string.default_server_url) }
    }

    private fun normalizeRoomCode(raw: String): String {
        val cleaned = raw.trim().uppercase().replace(Regex("[^A-Z0-9]"), "").take(8)
        return cleaned.ifEmpty { "9198" }
    }

    private fun savePrefs(serverUrl: String, roomCode: String, seat: Int, autoWatch: Boolean) {
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            .putString(KEY_SERVER_URL, serverUrl)
            .putString(KEY_ROOM_CODE, roomCode)
            .putInt(KEY_SEAT, seat)
            .putBoolean(KEY_AUTO_WATCH, autoWatch)
            .apply()
    }

    companion object {
        const val PREFS_NAME = "beta39_prefs"
        const val KEY_SERVER_URL = "server_url"
        const val KEY_ROOM_CODE = "room_code"
        const val KEY_SEAT = "seat"
        const val KEY_AUTO_WATCH = "auto_watch"
    }
}
