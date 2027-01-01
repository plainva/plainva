package com.plainva.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

/**
 * What a tap on a row's box comes to (review widget-action-stamp-1, F2):
 * WidgetTapReceiver.tick, the decision the receiver hands every tick to.
 *
 * Recorded only while the device is unlocked, as iOS asks for authentication
 * before TickTaskIntent runs; refused while it is locked behind a credential
 * and when there is no keyguard to ask. And the stamp the order is checked
 * against is the one the row was drawn with, never the one on disk.
 */
public class WidgetTapReceiverTest {

    @Rule
    public TemporaryFolder folder = new TemporaryFolder();

    private static final long AT = 1_758_400_000_000L;
    private static final WidgetTapReceiver.DeviceLock UNLOCKED = () -> false;
    private static final WidgetTapReceiver.DeviceLock LOCKED = () -> true;

    private File widgetWithSnapshot(long writtenAt) throws Exception {
        File dir = folder.newFolder("widget");
        String json = "{\"version\":1,\"writtenAt\":" + writtenAt + ",\"vaultName\":\"Notizen\",\"locked\":false,\"overdue\":0,"
                + "\"rows\":[{\"index\":0,\"kind\":\"task\",\"title\":\"Eine\",\"day\":\"2026-09-23\",\"minutes\":null,\"priority\":0}],"
                + "\"labels\":{}}";
        FileOutputStream out = new FileOutputStream(new File(dir, "snapshot.json"));
        try {
            out.write(json.getBytes(StandardCharsets.UTF_8));
        } finally {
            out.close();
        }
        return dir;
    }

    @Test
    public void recordsATickWhileTheDeviceIsUnlocked() throws Exception {
        File dir = widgetWithSnapshot(AT);
        long id = WidgetTapReceiver.tick(dir, UNLOCKED, 0, AT, "", AT + 10);
        assertTrue("a tick on the unlocked home screen is recorded", id > 0);
        assertEquals(1, WidgetStore.pendingActions(dir).length());
        assertEquals("the order names the snapshot that was drawn", AT, WidgetStore.pendingActions(dir).getJSONObject(0).getLong("snapshotAt"));
    }

    @Test
    public void recordsNothingWhileTheDeviceIsLocked() throws Exception {
        File dir = widgetWithSnapshot(AT);
        assertEquals("a tick on a locked device records nothing", 0L, WidgetTapReceiver.tick(dir, LOCKED, 0, AT, "", AT + 10));
        assertEquals("...and the queue stays empty", 0, WidgetStore.pendingActions(dir).length());
    }

    @Test
    public void recordsNothingWithoutAKeyguardToAsk() throws Exception {
        File dir = widgetWithSnapshot(AT);
        assertEquals("no keyguard to ask: refuse rather than guess", 0L, WidgetTapReceiver.tick(dir, null, 0, AT, "", AT + 10));
        assertEquals(0, WidgetStore.pendingActions(dir).length());
    }

    @Test
    public void checksTheDrawnStampNotTheOneOnDisk() throws Exception {
        // The app has written the snapshot of AT + 1000; the launcher still shows the rows of AT.
        File dir = widgetWithSnapshot(AT + 1000);
        assertEquals("a tap on a row of the replaced snapshot records nothing", 0L, WidgetTapReceiver.tick(dir, UNLOCKED, 0, AT, "", AT + 1100));
        assertEquals("a row drawn before the stamp travelled records nothing", 0L, WidgetTapReceiver.tick(dir, UNLOCKED, 0, 0L, "", AT + 1100));
        assertEquals(0, WidgetStore.pendingActions(dir).length());
        assertTrue("a tap on the snapshot drawn now is recorded", WidgetTapReceiver.tick(dir, UNLOCKED, 0, AT + 1000, "", AT + 1200) > 0);
    }

    @Test
    public void carriesTheRowsKeyToTheStoreAndIntoTheLink() throws Exception {
        File dir = widgetWithSnapshot(AT + 1000);
        // Drawn from AT; the key lets the app find the row in what it holds now.
        assertTrue("a tick with the row's key on a replaced snapshot is recorded", WidgetTapReceiver.tick(dir, UNLOCKED, 0, AT, "0123456789abcdef", AT + 1100) > 0);
        assertEquals("...but still not on a locked device", 0L, WidgetTapReceiver.tick(dir, LOCKED, 1, AT, "fedcba9876543210", AT + 1100));
        assertEquals("com.plainva.app://widget/open/3?at=" + AT + "&k=0123456789abcdef", WidgetTapReceiver.openLink("com.plainva.app", 3, AT, "0123456789abcdef"));
        assertEquals("no key, no k", "com.plainva.app://widget/open/3?at=" + AT, WidgetTapReceiver.openLink("com.plainva.app", 3, AT, null));
        assertEquals("a damaged key is left out", "com.plainva.app://widget/open/3?at=" + AT, WidgetTapReceiver.openLink("com.plainva.app", 3, AT, "x&k=0123456789abcdef"));
    }
}
