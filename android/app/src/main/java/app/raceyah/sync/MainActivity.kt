package app.raceyah.sync

import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Date

/** Phone sync settings: link the account, allow Health Connect, then syncing runs by itself. */
class MainActivity : ComponentActivity() {
    private val blue = Color.parseColor("#101B2D")
    private val orange = Color.parseColor("#C7F547")
    private lateinit var linkState: TextView
    private lateinit var hcState: TextView
    private lateinit var syncState: TextView
    private lateinit var batteryState: TextView
    private lateinit var batteryLauncher: ActivityResultLauncher<Intent>
    private lateinit var permLauncher: ActivityResultLauncher<Set<String>>
    private var fromLink = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        batteryLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
            if (fromLink) openRaceYah() else refresh()
        }
        permLauncher = registerForActivityResult(PermissionController.createRequestPermissionResultContract()) { granted ->
            if (granted.containsAll(Syncer.REQUIRED)) {
                SyncWorker.schedule(this)
                SyncWorker.now(this)
                if (fromLink) { finishLink(); return@registerForActivityResult }
                syncNow()
            }
            refresh()
        }
        setContentView(build())
        handleLink(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleLink(intent)
    }

    override fun onResume() {
        super.onResume()
        refresh()
        if (Syncer.token(this) != null) {
            SyncWorker.schedule(this)
            syncNow()
        }
    }

    /** raceyah://link?t=TOKEN from the web app. */
    private fun handleLink(intent: Intent?) {
        val uri = intent?.data ?: return
        if (uri.scheme == "raceyah" && uri.host == "link") {
            val t = uri.getQueryParameter("t")
            if (!t.isNullOrBlank() && t.length >= 20) {
                Syncer.prefs(this).edit().putString("token", t).remove("lastSync").apply()
                Toast.makeText(this, "Linked to your Race Yah account", Toast.LENGTH_LONG).show()
                fromLink = true
                refresh()
                // Straight on to Health Connect, then back to the race.
                lifecycleScope.launch {
                    val ok = HealthConnectClient.getSdkStatus(this@MainActivity) == HealthConnectClient.SDK_AVAILABLE &&
                        HealthConnectClient.getOrCreate(this@MainActivity).permissionController.getGrantedPermissions().containsAll(Syncer.REQUIRED + Syncer.BACKGROUND)
                    if (ok) { SyncWorker.schedule(this@MainActivity); SyncWorker.now(this@MainActivity); finishLink() } else allowHealthConnect()
                }
            }
        }
    }

    private fun batteryOk() = getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)

    /** Asks the phone not to stop background syncing to save battery. */
    private fun askBattery() {
        try {
            batteryLauncher.launch(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
        } catch (e: Exception) {
            try { batteryLauncher.launch(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }
            catch (e2: Exception) { if (fromLink) openRaceYah() }
        }
    }

    /** Last step of linking: the battery question if needed, then back to the race. */
    private fun finishLink() { if (batteryOk()) openRaceYah() else askBattery() }

    private fun syncNow() {
        syncState.text = "Syncing…"
        lifecycleScope.launch {
            val status = try { Syncer.run(this@MainActivity) } catch (e: Exception) { "Sync error: ${e.message}" }
            Syncer.prefs(this@MainActivity).edit().putString("status", status).putLong("statusAt", System.currentTimeMillis()).apply()
            refresh()
        }
    }

    private fun refresh() {
        val linked = Syncer.token(this) != null
        linkState.text = if (linked) "✓ Linked to your Race Yah account" else "Not linked yet"
        val sdk = HealthConnectClient.getSdkStatus(this)
        if (sdk != HealthConnectClient.SDK_AVAILABLE) {
            hcState.text = "Health Connect is not available. Install or update it from the Play Store."
        } else {
            lifecycleScope.launch {
                val g = HealthConnectClient.getOrCreate(this@MainActivity).permissionController.getGrantedPermissions()
                hcState.text = when {
                    !g.containsAll(Syncer.REQUIRED) -> "Health Connect access not allowed yet"
                    g.contains(Syncer.BACKGROUND) -> "✓ Health Connect allowed, syncing in the background every hour"
                    else -> "✓ Health Connect allowed. Background access is OFF, so it only syncs when you open the app. Tap Allow access and turn it on."
                }
            }
        }
        batteryState.text = if (batteryOk()) "✓ Allowed to run in the background" else "Your phone may stop syncing to save battery"
        val p = Syncer.prefs(this)
        val last = p.getLong("lastSync", 0L)
        val status = p.getString("status", null)
        syncState.text = buildString {
            append(if (last > 0) "Last sync: " + DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(last)) else "Not synced yet")
            if (status != null) append("\n").append(status)
        }
    }

    private fun allowHealthConnect() {
        if (HealthConnectClient.getSdkStatus(this) != HealthConnectClient.SDK_AVAILABLE) {
            open("market://details?id=com.google.android.apps.healthdata", "https://play.google.com/store/apps/details?id=com.google.android.apps.healthdata")
            return
        }
        permLauncher.launch(Syncer.REQUIRED + Syncer.BACKGROUND)
    }

    /** Back to the app itself, optionally at a screen. */
    private fun openRaceYah(screen: String = "home") {
        startActivity(Intent(this, AppLauncher::class.java).setData(Uri.parse(Syncer.WEB_URL + "#" + screen)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        finish()
    }

    private fun open(url: String, fallback: String? = null) {
        try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
        catch (e: Exception) { if (fallback != null) startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(fallback))) }
    }

    // ---------- Layout, built in code ----------

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun build(): View {
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(36), dp(22), dp(28))
            setBackgroundColor(blue)
        }
        col.addView(TextView(this).apply {
            text = "PHONE\nSYNC"
            setTextColor(Color.WHITE)
            textSize = 40f
            typeface = Typeface.create("sans-serif-condensed", Typeface.BOLD)
            setLineSpacing(0f, 0.9f)
        })
        col.addView(note("Sends your workouts and steps from Health Connect to your races, automatically. Garmin, Samsung Health, Coros and other apps that share with Health Connect all count.", 15f, 0.9f))

        linkState = note("", 16f, 1f)
        col.addView(step("1", "Link your Race Yah account", linkState, "Link account") {
            openRaceYah("link-device")
        })
        hcState = note("", 16f, 1f)
        col.addView(step("2", "Allow Health Connect", hcState, "Allow access") { allowHealthConnect() })
        batteryState = note("", 16f, 1f)
        col.addView(step("3", "Keep syncing when closed", batteryState, "Allow background") { askBattery() })
        syncState = note("", 16f, 1f)
        col.addView(step("4", "Sync", syncState, "Sync now") { syncNow() })

        col.addView(button("Back to Race Yah", Color.WHITE, blue) { openRaceYah() }, LinearLayout.LayoutParams(-1, dp(56)).apply { topMargin = dp(18) })
        col.addView(note("Privacy: Race Yah reads exercise sessions, distance, steps and elevation from Health Connect, only to score your races. It sends them to your Race Yah account and nowhere else, and never writes to Health Connect. Unlink by clearing this app's data.", 13f, 0.75f))
        return ScrollView(this).apply { setBackgroundColor(blue); addView(col) }
    }

    private fun note(t: String, size: Float, alpha: Float) = TextView(this).apply {
        text = t
        setTextColor(Color.WHITE)
        this.alpha = alpha
        textSize = size
        setPadding(0, dp(10), 0, 0)
    }

    private fun step(n: String, title: String, state: TextView, action: String, onClick: () -> Unit): View {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(14), dp(16), dp(16))
            background = GradientDrawable().apply { cornerRadius = dp(18).toFloat(); setColor(Color.argb(40, 255, 255, 255)) }
        }
        card.addView(TextView(this).apply {
            text = "$n  $title"
            setTextColor(Color.WHITE)
            textSize = 19f
            typeface = Typeface.DEFAULT_BOLD
        })
        card.addView(state)
        card.addView(button(action, orange, Color.parseColor("#101B2D"), onClick), LinearLayout.LayoutParams(-1, dp(52)).apply { topMargin = dp(12) })
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(16), 0, 0)
            addView(card)
        }
    }

    private fun button(label: String, bg: Int, fg: Int, onClick: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        textSize = 17f
        setTextColor(fg)
        typeface = Typeface.DEFAULT_BOLD
        gravity = Gravity.CENTER
        background = GradientDrawable().apply { cornerRadius = dp(14).toFloat(); setColor(bg) }
        setOnClickListener { onClick() }
    }
}
