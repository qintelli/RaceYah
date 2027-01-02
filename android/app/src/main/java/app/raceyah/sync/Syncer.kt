package app.raceyah.sync

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ElevationGainedRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.Period
import java.time.ZoneId

/** Reads new workouts and daily steps from Health Connect and sends them to Race Yah. */
object Syncer {
    const val INGEST_URL = "https://africa-south1-raceyah.cloudfunctions.net/ingestWorkouts"
    const val WEB_URL = "https://raceyah.web.app/"
    private const val PREFS = "raceyah"
    const val BACKGROUND = "android.permission.health.READ_HEALTH_DATA_IN_BACKGROUND"

    val REQUIRED = setOf(
        HealthPermission.getReadPermission(ExerciseSessionRecord::class),
        HealthPermission.getReadPermission(DistanceRecord::class),
        HealthPermission.getReadPermission(StepsRecord::class),
        HealthPermission.getReadPermission(ElevationGainedRecord::class),
    )

    fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    fun token(ctx: Context): String? = prefs(ctx).getString("token", null)

    /** Health Connect exercise types mapped to Race Yah sports; anything else is skipped. */
    private fun sportOf(type: Int): String? = when (type) {
        ExerciseSessionRecord.EXERCISE_TYPE_RUNNING,
        ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL -> "run"
        ExerciseSessionRecord.EXERCISE_TYPE_WALKING,
        ExerciseSessionRecord.EXERCISE_TYPE_HIKING,
        ExerciseSessionRecord.EXERCISE_TYPE_STAIR_CLIMBING -> "walk"
        ExerciseSessionRecord.EXERCISE_TYPE_BIKING,
        ExerciseSessionRecord.EXERCISE_TYPE_BIKING_STATIONARY -> "cycle"
        ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_POOL,
        ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_OPEN_WATER -> "swim"
        ExerciseSessionRecord.EXERCISE_TYPE_ROWING,
        ExerciseSessionRecord.EXERCISE_TYPE_ROWING_MACHINE,
        ExerciseSessionRecord.EXERCISE_TYPE_PADDLING -> "row"
        else -> null
    }

    /** Names the app a workout came from, by its package. */
    private fun sourceOf(pkg: String): String = when {
        pkg.startsWith("com.garmin") -> "Garmin"
        pkg.startsWith("com.sec.android.app.shealth") || pkg.startsWith("com.samsung") -> "Samsung Health"
        pkg.startsWith("com.coros") -> "Coros"
        pkg.startsWith("fi.polar") -> "Polar"
        pkg.startsWith("com.stt.android") || pkg.contains("suunto") -> "Suunto"
        pkg.startsWith("com.google.android.apps.fitness") -> "Google Fit"
        pkg.startsWith("com.fitbit") -> "Fitbit"
        pkg.startsWith("com.strava") -> "Strava"
        pkg.startsWith("com.wahoofitness") -> "Wahoo"
        pkg.startsWith("com.huami") || pkg.startsWith("com.zepp") -> "Zepp"
        pkg.startsWith("com.huawei.health") -> "Huawei Health"
        pkg.startsWith("com.hihonor") -> "Honor Health"
        else -> "Health Connect"
    }

    /** Returns a short status line for the screen. */
    suspend fun run(ctx: Context): String {
        val token = token(ctx) ?: return "Not linked yet. Tap Link your Race Yah account."
        if (HealthConnectClient.getSdkStatus(ctx) != HealthConnectClient.SDK_AVAILABLE) return "Health Connect is not installed or needs an update."
        val client = HealthConnectClient.getOrCreate(ctx)
        val granted = client.permissionController.getGrantedPermissions()
        if (!granted.containsAll(REQUIRED)) return "Allow Health Connect access to sync."

        val p = prefs(ctx)
        val now = Instant.now()
        val last = p.getLong("lastSync", 0L)
        // First sync looks back 30 days; later syncs overlap by 2 days so late-arriving workouts are caught.
        val since = if (last == 0L) now.minus(Duration.ofDays(30)) else Instant.ofEpochMilli(last).minus(Duration.ofDays(2))

        val workouts = JSONArray()
        var pageToken: String? = null
        do {
            val resp = client.readRecords(
                ReadRecordsRequest(ExerciseSessionRecord::class, TimeRangeFilter.between(since, now), pageToken = pageToken)
            )
            for (s in resp.records) {
                val sport = sportOf(s.exerciseType) ?: continue
                val agg = client.aggregate(
                    AggregateRequest(
                        metrics = setOf(DistanceRecord.DISTANCE_TOTAL, ElevationGainedRecord.ELEVATION_GAINED_TOTAL, StepsRecord.COUNT_TOTAL),
                        timeRangeFilter = TimeRangeFilter.between(s.startTime, s.endTime),
                        dataOriginFilter = setOf(s.metadata.dataOrigin),
                    )
                )
                val up = agg[ElevationGainedRecord.ELEVATION_GAINED_TOTAL]?.inMeters ?: 0.0
                workouts.put(JSONObject().apply {
                    put("id", s.metadata.id)
                    put("sport", sport)
                    put("km", agg[DistanceRecord.DISTANCE_TOTAL]?.inKilometers ?: 0.0)
                    put("up", up)
                    put("dn", up) // Health Connect has no descent record; most routes finish where they start
                    put("steps", agg[StepsRecord.COUNT_TOTAL] ?: 0L)
                    put("min", Duration.between(s.startTime, s.endTime).toMinutes())
                    put("startAt", s.startTime.toEpochMilli())
                    put("source", sourceOf(s.metadata.dataOrigin.packageName))
                })
            }
            pageToken = resp.pageToken
        } while (pageToken != null)

        // Daily step totals for the same window; the server takes walking and running steps off these.
        val zone = ZoneId.systemDefault()
        val firstDay = LocalDate.ofInstant(since, zone)
        val days = JSONArray()
        val buckets = client.aggregateGroupByPeriod(
            AggregateGroupByPeriodRequest(
                metrics = setOf(StepsRecord.COUNT_TOTAL),
                timeRangeFilter = TimeRangeFilter.between(firstDay.atStartOfDay(), LocalDateTime.now(zone)),
                timeRangeSlicer = Period.ofDays(1),
            )
        )
        for (b in buckets) {
            val steps = b.result[StepsRecord.COUNT_TOTAL] ?: 0L
            if (steps <= 0) continue
            val day = b.startTime.toLocalDate()
            days.put(JSONObject().apply {
                put("day", day.toString())
                put("steps", steps)
                put("startAt", day.atStartOfDay(zone).toInstant().toEpochMilli())
            })
        }

        val body = JSONObject().put("workouts", workouts).put("days", days)
            .put("background", granted.contains(BACKGROUND)).toString()
        val (code, text) = withContext(Dispatchers.IO) { post(token, body) }
        if (code == 401) {
            p.edit().remove("token").apply()
            return "This phone was unlinked. Link it again."
        }
        if (code !in 200..299) return "Sync failed ($code). It will retry."
        val r = JSONObject(text)
        p.edit().putLong("lastSync", now.toEpochMilli()).apply()
        val added = r.optInt("added")
        val upd = r.optInt("updatedDays")
        return "Synced. $added new workout${if (added == 1) "" else "s"}, $upd day${if (upd == 1) "" else "s"} of steps updated."
    }

    private fun post(token: String, body: String): Pair<Int, String> {
        val c = URL(INGEST_URL).openConnection() as HttpURLConnection
        return try {
            c.requestMethod = "POST"
            c.connectTimeout = 20000
            c.readTimeout = 30000
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json")
            c.setRequestProperty("Authorization", "Bearer $token")
            c.outputStream.use { it.write(body.toByteArray()) }
            val code = c.responseCode
            val text = (if (code in 200..299) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
            code to text
        } finally {
            c.disconnect()
        }
    }
}
