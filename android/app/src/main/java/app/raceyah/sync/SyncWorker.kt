package app.raceyah.sync

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/** Runs a sync in the background. Health Connect needs the background-read permission for this. */
class SyncWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result = try {
        val status = Syncer.run(applicationContext)
        Syncer.prefs(applicationContext).edit()
            .putString("status", status)
            .putLong("statusAt", System.currentTimeMillis())
            .apply()
        if (status.startsWith("Sync failed")) Result.retry() else Result.success()
    } catch (e: SecurityException) {
        Syncer.prefs(applicationContext).edit()
            .putString("status", "Background access not allowed. Open the app to sync, or allow it in Health Connect.")
            .apply()
        Result.success()
    } catch (e: Exception) {
        Syncer.prefs(applicationContext).edit().putString("status", "Sync error: ${e.message}").apply()
        Result.retry()
    }

    companion object {
        private val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

        /** Every hour while the phone is online. */
        fun schedule(ctx: Context) {
            val req = PeriodicWorkRequestBuilder<SyncWorker>(1, TimeUnit.HOURS).setConstraints(online).build()
            WorkManager.getInstance(ctx).enqueueUniquePeriodicWork("raceyah-sync", ExistingPeriodicWorkPolicy.KEEP, req)
        }

        fun now(ctx: Context) {
            val req = OneTimeWorkRequestBuilder<SyncWorker>().setConstraints(online).build()
            WorkManager.getInstance(ctx).enqueueUniqueWork("raceyah-sync-now", ExistingWorkPolicy.REPLACE, req)
        }
    }
}
