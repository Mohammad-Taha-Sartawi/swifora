package com.swifora.app

import android.app.Application

/**
 * Creates the notification channels as soon as the app's process starts:
 * also when a push starts it with the app closed, so the first notification
 * after an update already rings, before the app is opened.
 */
class SwiforaApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        NotificationChannels.create(this)
    }
}
