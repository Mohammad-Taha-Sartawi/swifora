package com.swifora.app

import android.media.Ringtone
import android.media.RingtoneManager
import android.provider.Settings
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    /** The sound playing now; kept, so it is not cut off half-way. */
    private var ringing: Ringtone? = null

    /**
     * While the app is open Android shows no notification for a push, so its
     * sound is played from here when the app asks for it.
     */
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, SOUND_CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "playNewOrder" -> result.success(play(NotificationChannels.ORDER_SOUND))
                    "playNotice" -> result.success(play(NotificationChannels.NOTICE_SOUND))
                    else -> result.notImplemented()
                }
            }
        // ANDROID_ID: the same for this phone and this app until a factory
        // reset (lib/services/device_identity.dart).
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, DEVICE_CHANNEL)
            .setMethodCallHandler { call, result ->
                if (call.method == "androidId") {
                    result.success(
                        try {
                            Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID)
                        } catch (error: Exception) {
                            null
                        },
                    )
                } else {
                    result.notImplemented()
                }
            }
    }

    /**
     * Back on the first screen sends the app to the background instead of
     * closing it, so a delivery's live location, its notification and the
     * live connection keep going (as Home does).
     */
    override fun popSystemNavigator(): Boolean {
        moveTaskToBack(true)
        return true
    }

    private fun play(sound: String): Boolean = try {
        ringing = RingtoneManager.getRingtone(
            applicationContext,
            NotificationChannels.soundUri(applicationContext, sound),
        )?.apply { play() }
        ringing != null
    } catch (error: Exception) {
        false
    }

    companion object {
        const val SOUND_CHANNEL = "swifora/sound"
        const val DEVICE_CHANNEL = "swifora/device"
    }
}
