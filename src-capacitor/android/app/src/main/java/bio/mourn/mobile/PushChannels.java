package bio.mourn.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.os.Build;

/**
 * Creates the stable ordinary-notification channel before Firebase can display
 * a background notification. The id and settings mirror ANDROID_CHANNEL_ID and
 * PushNotifications.createChannel in src/services/mobilePush.ts; an existing
 * channel is never recreated or overwritten, so user-tuned OS preferences
 * survive upgrades and no channel migration is required.
 */
public final class PushChannels {
    public static final String DEFAULT_CHANNEL_ID = "mourn_default";

    private PushChannels() {}

    public static void ensure(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || manager.getNotificationChannel(DEFAULT_CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
            DEFAULT_CHANNEL_ID,
            "Mourn",
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Messages, security alerts and account activity");
        // Match the JS-created channel defaults: private lock-screen content and
        // no forced vibration/lights (the OS default notification sound remains).
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        channel.enableVibration(false);
        channel.enableLights(false);
        manager.createNotificationChannel(channel);
    }
}
