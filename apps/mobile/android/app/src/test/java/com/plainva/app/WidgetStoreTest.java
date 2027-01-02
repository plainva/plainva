package com.plainva.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

/**
 * Which taps the widget records as an order (review widget-abhaken-1, F1).
 *
 * A row travels as an index, and an index only means a row within one
 * snapshot. Between the app writing a new snapshot and the launcher redrawing,
 * the widget still shows the old rows; a tap there used to be stamped with the
 * file on disk and ticked off whatever task now sits at the same index. The
 * tap now carries the stamp of the snapshot it was drawn from, and the store
 * records it only while that is the one on disk.
 *
 * Driven on a plain directory, the same code the Context methods run.
 */
public class WidgetStoreTest {

    @Rule
    public TemporaryFolder folder = new TemporaryFolder();

    private static final long AT = 1_758_400_000_000L;

    private static void snapshot(File dir, long writtenAt) throws Exception {
        String json = "{\"version\":1,\"writtenAt\":" + writtenAt + ",\"vaultName\":\"Notizen\",\"locked\":false,\"overdue\":0,"
                + "\"rows\":[{\"index\":0,\"kind\":\"task\",\"title\":\"Eine\",\"day\":\"2026-09-23\",\"minutes\":null,\"priority\":0}],"
                + "\"labels\":{}}";
        FileOutputStream out = new FileOutputStream(new File(dir, "snapshot.json"));
        try {
            out.write(json.getBytes(StandardCharsets.UTF_8));
        } finally {
            out.close();
        }
    }

    @Test
    public void recordsATapOnTheSnapshotOnDisk() throws Exception {
        File dir = folder.newFolder("widget");
        snapshot(dir, AT);
        long id = WidgetStore.enqueue(dir, 0, AT, "", AT + 10);
        assertTrue("a tick on the drawn snapshot is recorded", id > 0);
        assertEquals("the same row tapped twice is one order", id, WidgetStore.enqueue(dir, 0, AT, "", AT + 20));
        JSONArray actions = WidgetStore.pendingActions(dir);
        assertEquals(1, actions.length());
        assertEquals("the order names the snapshot that was drawn", AT, actions.getJSONObject(0).getLong("snapshotAt"));
    }

    @Test
    public void refusesATapOnASnapshotTheAppHasReplaced() throws Exception {
        File dir = folder.newFolder("widget");
        snapshot(dir, AT + 1000);
        // The launcher still draws the snapshot of AT; index 0 there is another task.
        assertEquals("a tap on a row of the replaced snapshot records nothing", 0L, WidgetStore.enqueue(dir, 0, AT, "", AT + 1100));
        assertEquals("a tap that names no snapshot records nothing", 0L, WidgetStore.enqueue(dir, 0, 0L, "", AT + 1100));
        assertEquals("...and the queue stays empty", 0, WidgetStore.pendingActions(dir).length());
    }

    private static final String KEY_A = "0123456789abcdef";
    private static final String KEY_B = "fedcba9876543210";

    @Test
    public void takesATapOnAReplacedSnapshotWhenItCarriesTheRowsKey() throws Exception {
        File dir = folder.newFolder("widget");
        snapshot(dir, AT + 1000);
        // The launcher still draws the snapshot of AT. With the row's key the
        // app finds the row in whatever it holds then; the order still names
        // the snapshot and index it was DRAWN from, never the disk's.
        long id = WidgetStore.enqueue(dir, 0, AT, KEY_A, AT + 1100);
        assertTrue("a tap with the row's key is recorded", id > 0);
        JSONArray actions = WidgetStore.pendingActions(dir);
        assertEquals(AT, actions.getJSONObject(0).getLong("snapshotAt"));
        assertEquals(0, actions.getJSONObject(0).getInt("index"));
        assertEquals(KEY_A, actions.getJSONObject(0).getString("key"));
        assertEquals("the same key tapped again is the same order", id, WidgetStore.enqueue(dir, 3, AT + 1000, KEY_A, AT + 1200));
        assertEquals("a key of another shape is no key", 0L, WidgetStore.enqueue(dir, 0, AT, "0123456789ABCDEF", AT + 1300));
        assertEquals("a key names no snapshot by itself", 0L, WidgetStore.enqueue(dir, 0, 0L, KEY_B, AT + 1300));
        assertEquals(1, WidgetStore.pendingActions(dir).length());
    }

    @Test
    public void marksTheRowsOfTheDrawnSnapshotOnly() throws Exception {
        File dir = folder.newFolder("widget");
        snapshot(dir, AT);
        WidgetStore.enqueue(dir, 0, AT, "", AT + 10);
        Map<Integer, String> drawnKeys = new HashMap<Integer, String>();
        drawnKeys.put(Integer.valueOf(1), KEY_A);
        assertEquals("an order of the drawn snapshot marks its row", Collections.singleton(Integer.valueOf(0)), WidgetStore.pendingIndexes(dir, AT, drawnKeys));
        // The app writes a newer snapshot. The order of AT names a row of AT,
        // not row 0 of the new one (F6 of the stamp round).
        snapshot(dir, AT + 1000);
        assertTrue("no row of the new snapshot by an old index", WidgetStore.pendingIndexes(dir, AT + 1000, drawnKeys).isEmpty());
        WidgetStore.enqueue(dir, 4, AT, KEY_A, AT + 1100);
        assertEquals("the row that carries the order's key, wherever it stands now",
                Collections.singleton(Integer.valueOf(1)), WidgetStore.pendingIndexes(dir, AT + 1000, drawnKeys));
        assertTrue("a drawing of no snapshot marks nothing", WidgetStore.pendingIndexes(dir, 0L, drawnKeys).isEmpty());
    }

    @Test
    public void refusesATapWhileThereIsNoSnapshot() throws Exception {
        File dir = folder.newFolder("widget");
        assertEquals(0L, WidgetStore.enqueue(dir, 0, AT, "", AT + 10));
        assertEquals("not even with a key", 0L, WidgetStore.enqueue(dir, 0, AT, KEY_A, AT + 10));
        assertEquals(0L, WidgetStore.snapshotWrittenAt(dir));
    }
}
