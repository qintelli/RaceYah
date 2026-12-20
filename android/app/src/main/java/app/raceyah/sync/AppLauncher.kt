package app.raceyah.sync

import android.os.Bundle
import com.google.androidbrowserhelper.trusted.LauncherActivity

/** Opens Race Yah full screen in Chrome (so Google sign-in works), and keeps phone sync running. */
class AppLauncher : LauncherActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        if (Syncer.token(this) != null) {
            SyncWorker.schedule(this)
            SyncWorker.now(this)
        }
        super.onCreate(savedInstanceState)
    }
}
