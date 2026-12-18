package com.swifora.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.ContentResolver
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        createOrderNotificationChannel()
        createNewOrderNotificationChannel()
    }

    /**
     * While the app is open Android shows no notification for a push, so a
     * new order's sound is played from here when the app asks for it.
     */
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, SOUND_CHANNEL)
            .setMethodCallHandler { call, result ->
                if (call.method == "playNewOrder") {
                    result.success(playNewOrderSound())
                } else {
                    result.notImplemented()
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

    private fun newOrderSoundUri(): Uri = Uri.parse(
        "${ContentResolver.SCHEME_ANDROID_RESOURCE}://$packageName/${R.raw.new_order}",
    )

    private fun playNewOrderSound(): Boolean = try {
        RingtoneManager.getRingtone(applicationContext, newOrderSoundUri())
            ?.apply { play() } != null
    } catch (error: Exception) {
        false
    }

    /**
     * Every other push arrives on the `swifora_notify` channel (also the
     * default channel in AndroidManifest.xml), with Swifora's own sound
     * (res/raw/new_order.wav, the owner, 2026-12-18: one sound for every
     * notification). High importance: they pop up as heads-up
     * notifications, including when the app is closed. Creating an existing
     * channel is a no-op. It replaces `swifora_default` (the phone's own
     * sound; a channel's sound cannot change), which is removed.
     */
    private fun createOrderNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(
            ORDER_CHANNEL_ID,
            getString(R.string.order_notifications_channel_name),
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = getString(R.string.order_notifications_channel_description)
            enableVibration(true)
            setSound(newOrderSoundUri(), soundAttributes())
        }
        getSystemService(NotificationManager::class.java)?.apply {
            createNotificationChannel(channel)
            deleteNotificationChannel(OLD_ORDER_CHANNEL_ID)
        }
    }

    private fun soundAttributes(): AudioAttributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_NOTIFICATION)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()

    /**
     * A new order a driver can take arrives on its own channel with its own
     * sound (res/raw/new_order.wav), so it is told apart from other updates.
     * A channel's sound cannot change once created: a different sound needs
     * a new channel id, here and in the server's push (pushNotifications.js).
     */
    private fun createNewOrderNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val audio = soundAttributes()
        val channel = NotificationChannel(
            NEW_ORDER_CHANNEL_ID,
            getString(R.string.new_order_notifications_channel_name),
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = getString(R.string.new_order_notifications_channel_description)
            enableVibration(true)
            setSound(newOrderSoundUri(), audio)
        }
        getSystemService(NotificationManager::class.java)
            ?.createNotificationChannel(channel)
    }

    companion object {
        const val ORDER_CHANNEL_ID = "swifora_notify"
        const val OLD_ORDER_CHANNEL_ID = "swifora_default"
        const val NEW_ORDER_CHANNEL_ID = "swifora_new_order"
        const val SOUND_CHANNEL = "swifora/sound"
        const val DEVICE_CHANNEL = "swifora/device"
    }
}
