package com.plainva.app;

import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;

import java.io.File;

/**
 * What happens when a row of the "Today" widget is tapped (plan Widgets, W3).
 *
 * A separate receiver rather than the provider's own `onReceive`, and the
 * reason is the manifest: an `AppWidgetProvider` HAS to be exported, because
 * the system sends it the widget broadcasts. Exported means any app on the
 * device can send it an explicit intent — and this one ticks tasks off. So the
 * taps land here instead, with `exported="false"`, which the app's own
 * PendingIntents reach and nothing else does.
 *
 * Both actions travel as the row's INDEX and the stamp of the snapshot the
 * row was DRAWN from, and nothing more. A title or a path in an intent would be
 * readable by the launcher; the stamp is what keeps an index honest, because
 * between the app writing a new snapshot and the launcher redrawing, the same
 * index names a different row.
 *
 * A tick is taken only while the device is unlocked (`tick` below), as iOS
 * asks for authentication before TickTaskIntent runs. That gate matters: since
 * Android 16 QPR1 (tablets) and QPR2 (phones) the system offers EVERY widget
 * for the lock screen's widget page unless it opts out with `not_keyguard`
 * (Google's lock-screen widget FAQ, March 2025), whatever `widgetCategory`
 * otherwise says - so the Today widget can be drawn on a locked device. Named
 * limit (review widget-action-stamp-1, F8): `isDeviceLocked()` is false under
 * Smart Lock and in the grace period after the screen goes off, so a tap there
 * is recorded, as it would be on the unlocked home screen of that device.
 */
public class WidgetTapReceiver extends BroadcastReceiver {

    static final String ACTION = "com.plainva.app.WIDGET_ROW";
    static final String EXTRA_INDEX = "com.plainva.app.EXTRA_INDEX";
    static final String EXTRA_SNAPSHOT_AT = "com.plainva.app.EXTRA_SNAPSHOT_AT";
    static final String EXTRA_KEY = "com.plainva.app.EXTRA_KEY";
    static final String EXTRA_ACTION = "com.plainva.app.EXTRA_ACTION";
    static final String OPEN = "open";
    static final String TICK = "tick";

    /** The keyguard's answer to "is unlocking guarded by a credential right now?". */
    interface DeviceLock {
        boolean isDeviceLocked();
    }

    /**
     * A tap on a row's box, decided apart from the Android runtime so a unit
     * test can drive it (WidgetTapReceiverTest). The order is recorded, against
     * the snapshot the row was DRAWN from, only while the device is unlocked;
     * locked, or with no keyguard to ask (`lock == null`: refuse rather than
     * guess), nothing is recorded. Returns the order's id, 0 for none. The
     * caller redraws either way, so a pressed box does not stay ticked.
     *
     * isDeviceLocked, not isKeyguardLocked: it holds only while unlocking needs
     * the PIN, pattern, password or a biometric. A swipe-only keyguard stops
     * nobody, and iOS without a passcode runs the intent as well. On the
     * unlocked home screen it is false, so nothing changes there.
     */
    static long tick(File dir, DeviceLock lock, int index, long drawn, String key, long at) {
        if (lock == null || lock.isDeviceLocked()) return 0L;
        return WidgetStore.enqueue(dir, index, drawn, key, at);
    }

    /**
     * Where a tap on a row leads: the row's index, the stamp of the snapshot it
     * was drawn from and its key, on the app's scheme. Once the app has written
     * another snapshot, only the key finds the row, or the app shows the day.
     */
    static String openLink(String scheme, int index, long drawn, String key) {
        String rowKey = WidgetSnapshot.rowKey(key);
        return scheme + "://widget/open/" + index + "?at=" + drawn + (rowKey.isEmpty() ? "" : "&k=" + rowKey);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION.equals(intent.getAction())) return;
        int index = intent.getIntExtra(EXTRA_INDEX, -1);
        if (index < 0) return;
        // 0 when a row was drawn before the stamp travelled: it names no
        // snapshot, so a tick records nothing and an open shows the day.
        long drawn = intent.getLongExtra(EXTRA_SNAPSHOT_AT, 0L);
        // Empty when the row had none (an appointment, an older snapshot).
        String key = intent.getStringExtra(EXTRA_KEY);

        if (TICK.equals(intent.getStringExtra(EXTRA_ACTION))) {
            // Taken only from somebody the device knows, as on iOS, where
            // TickTaskIntent asks for authentication. The widget is declared
            // for the home screen only, but a host may still draw it where the
            // device is locked; there a tap would record an order the app
            // redeems on its next run without asking.
            //
            // A tick is an ORDER, not a change: ticking a task off means the
            // database's completion model, the recurrence and the provider
            // sync, and rebuilding that in Java would be a second truth. The
            // widget shows the tick at once; the app redeems it on its next
            // run.
            KeyguardManager keyguard = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
            tick(WidgetStore.directory(context), keyguard == null ? null : keyguard::isDeviceLocked, index, drawn, key, System.currentTimeMillis());
            TodayWidgetProvider.refresh(context);
            return;
        }

        // The drawn snapshot travels with the index, for the same reason a
        // tick carries it: an index only means a row within ONE snapshot. If
        // the app has written a newer one since the widget was drawn, the app
        // finds the stamp out of date and looks the row up by its key, or
        // opens the day - opening the wrong note is worse. Read from the file
        // here, the stamp would always be the newest and the index would open
        // the wrong note.
        // The scheme is the application id - see CaptureWidgetProvider.deepLink.
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse(openLink(context.getPackageName(), index, drawn, key)));
        open.setClass(context, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(open);
    }
}
