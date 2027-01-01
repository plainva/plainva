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
        long id = WidgetStore.enqueue(dir, 0, AT, AT + 10);
        assertTrue("a tick on the drawn snapshot is recorded", id > 0);
        assertEquals("the same row tapped twice is one order", id, WidgetStore.enqueue(dir, 0, AT, AT + 20));
        JSONArray actions = WidgetStore.pendingActions(dir);
        assertEquals(1, actions.length());
        assertEquals("the order names the snapshot that was drawn", AT, actions.getJSONObject(0).getLong("snapshotAt"));
    }

    @Test
    public void refusesATapOnASnapshotTheAppHasReplaced() throws Exception {
        File dir = folder.newFolder("widget");
        snapshot(dir, AT + 1000);
        // The launcher still draws the snapshot of AT; index 0 there is another task.
        assertEquals("a tap on a row of the replaced snapshot records nothing", 0L, WidgetStore.enqueue(dir, 0, AT, AT + 1100));
        assertEquals("a tap that names no snapshot records nothing", 0L, WidgetStore.enqueue(dir, 0, 0L, AT + 1100));
        assertEquals("...and the queue stays empty", 0, WidgetStore.pendingActions(dir).length());
    }

    @Test
    public void refusesATapWhileThereIsNoSnapshot() throws Exception {
        File dir = folder.newFolder("widget");
        assertEquals(0L, WidgetStore.enqueue(dir, 0, AT, AT + 10));
        assertEquals(0L, WidgetStore.snapshotWrittenAt(dir));
    }
}
