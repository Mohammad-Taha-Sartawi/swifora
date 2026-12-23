package com.swifora.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.ContentResolver
import android.content.Context
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.util.Log

/**
 * The two channels every push arrives on, each with Swifora's own sound
 * («توقيع سويفورا», the owner, 2026-12-23: long for a new order, short for
 * everything else) and high importance, so they pop up, also with the app
 * closed. The server names them (pushNotifications.js).
 *
 * A channel keeps the sound it was created with, for as long as the app is
 * installed. The first channels kept it by its `R.raw` number, which
 * changes from one build to the next: after an update the number was
 * another one, and new orders arrived with no sound at all (2026-12-22).
 * The sound is therefore named, never numbered ([soundUri]), and a different
 * sound needs new channel ids, here and on the server.
 */
object NotificationChannels {
    /** Everything but a new order; also the default in AndroidManifest.xml. */
    const val ORDER_CHANNEL_ID = "swifora_notify_v3"

    /** A new order, for a driver or a store. */
    const val NEW_ORDER_CHANNEL_ID = "swifora_new_order_v3"

    /** res/raw/swifora_order.wav and swifora_notice.wav, kept by keep.xml. */
    const val ORDER_SOUND = "swifora_order"
    const val NOTICE_SOUND = "swifora_notice"

    private val OLD_CHANNEL_IDS = listOf(
        "swifora_default",
        "swifora_notify",
        "swifora_new_order",
        "swifora_notify_v2",
        "swifora_new_order_v2",
    )

    /** A sound by its name, which stays the same in every build. */
    fun soundUri(context: Context, sound: String): Uri = Uri.parse(
        "${ContentResolver.SCHEME_ANDROID_RESOURCE}://${context.packageName}/raw/$sound",
    )

    /** Creating a channel that exists already changes nothing. */
    fun create(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        try {
            val manager = context.getSystemService(NotificationManager::class.java) ?: return
            manager.createNotificationChannel(
                channel(
                    context,
                    ORDER_CHANNEL_ID,
                    R.string.order_notifications_channel_name,
                    R.string.order_notifications_channel_description,
                    NOTICE_SOUND,
                ),
            )
            manager.createNotificationChannel(
                channel(
                    context,
                    NEW_ORDER_CHANNEL_ID,
                    R.string.new_order_notifications_channel_name,
                    R.string.new_order_notifications_channel_description,
                    ORDER_SOUND,
                ),
            )
            OLD_CHANNEL_IDS.forEach(manager::deleteNotificationChannel)
        } catch (error: Exception) {
            // Never a reason for the app not to start.
            Log.w("Swifora", "Notification channels not created", error)
        }
    }

    private fun channel(
        context: Context,
        id: String,
        name: Int,
        description: Int,
        sound: String,
    ): NotificationChannel = NotificationChannel(
        id,
        context.getString(name),
        NotificationManager.IMPORTANCE_HIGH,
    ).apply {
        this.description = context.getString(description)
        enableVibration(true)
        setSound(
            soundUri(context, sound),
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build(),
        )
    }
}
