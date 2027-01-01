package com.plainva.app;

import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.PopupMenu;
import android.widget.ScrollView;
import android.widget.TextView;
import androidx.annotation.DrawableRes;
import androidx.coordinatorlayout.widget.CoordinatorLayout;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.material.badge.BadgeDrawable;
import com.google.android.material.bottomnavigation.BottomNavigationView;
import com.google.android.material.bottomsheet.BottomSheetDialog;
import com.google.android.material.floatingactionbutton.FloatingActionButton;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

/**
 * Native Material 3 BottomNavigationView + FloatingActionButton overlay.
 *
 * Floats inside the Activity's root layout over the WebView's reserved bottom
 * strip so scroll containers never resize.
 */
@CapacitorPlugin(name = "NativeTabBar")
public class NativeTabBarPlugin extends Plugin {
    private static final String AREAS_TAB_ID = "__areas__";

    private BottomNavigationView bottomNav;
    private FloatingActionButton fab;
    private final List<String> tabIds = new ArrayList<>();
    private final List<String> fabActionIds = new ArrayList<>();
    private final List<String> fabActionLabels = new ArrayList<>();
    private final List<String> fabActionGroups = new ArrayList<>();
    private String lastTabSignature = "";
    private String lastThemeSignature = "";
    private boolean lastIsDark = false;
    private String lastAccentHex = "#5b8def";
    private String lastSurfaceHex = "#1e222b";
    private String lastTextHex = "#eef2ff";
    private String lastMutedHex = "#94a3b8";
    private int lastBottomInset = 0;
    private boolean isBarVisible = false;
    private boolean isFabVisible = false;
    private boolean isUpdatingSelection = false;
    private boolean hasSingleFabAction = false;
    private BottomSheetDialog editorDialog;
    private BottomSheetDialog areasDialog;

    @PluginMethod
    public void setState(PluginCall call) {
        final boolean barVisible = Boolean.TRUE.equals(call.getBoolean("barVisible", false));
        final boolean autoHidden = Boolean.TRUE.equals(call.getBoolean("autoHidden", false));
        final JSArray tabsRaw = call.getArray("tabs", new JSArray());
        final String activeTab = call.getString("activeTab");
        final boolean areasActive = Boolean.TRUE.equals(call.getBoolean("areasActive", false));
        final String areasLabel = call.getString("areasLabel", "Areas");
        final boolean fabVisible = Boolean.TRUE.equals(call.getBoolean("fabVisible", false));
        final boolean fabStandalone = Boolean.TRUE.equals(call.getBoolean("fabStandalone", false));
        final String fabLabel = call.getString("fabLabel", "New");
        final String fabIcon = call.getString("fabIcon", "plus");
        final JSArray fabItemsRaw = call.getArray("fabItems", new JSArray());
        final boolean isDark = Boolean.TRUE.equals(call.getBoolean("isDark", false));
        final String accentHex = call.getString("accentColor", "#5b8def");
        final String surfaceHex = call.getString("surfaceColor", isDark ? "#1e222b" : "#f5f7fb");
        final String textHex = call.getString("textColor", isDark ? "#eef2ff" : "#111827");
        final String mutedHex = call.getString("mutedColor", isDark ? "#94a3b8" : "#64748b");

        getActivity().runOnUiThread(() -> {
            ensureViews();
            if (bottomNav == null || fab == null) {
                call.resolve();
                return;
            }
            lastIsDark = isDark;
            lastAccentHex = accentHex;
            lastSurfaceHex = surfaceHex;
            lastTextHex = textHex;
            lastMutedHex = mutedHex;
            applyTheme(isDark, accentHex, surfaceHex, mutedHex);
            updateTabs(tabsRaw, activeTab, areasActive, areasLabel);
            updateFab(fabLabel, fabIcon, fabItemsRaw);
            updateVisibility(barVisible && !autoHidden, fabVisible && (!autoHidden || fabStandalone), fabStandalone);
            call.resolve();
        });
    }

    @PluginMethod
    public void openNavBarEditor(PluginCall call) {
        final String title = call.getString("title", "Navigationsleiste");
        final String hint = call.getString("hint", "");
        final String countLabel = call.getString("countLabel", "Bereiche in der Leiste");
        final String inBarTitle = call.getString("inBarTitle", "In der Navigationsleiste");
        final String outsideTitle = call.getString("outsideTitle", "Nicht in der Leiste");
        final String doneLabel = call.getString("doneLabel", "Fertig");
        final JSArray rawItems = call.getArray("items", new JSArray());
        final int initialCount = call.getInt("visibleCount", 4);
        final int minVisible = call.getInt("minVisible", 1);
        final int maxVisible = call.getInt("maxVisible", 5);

        getActivity().runOnUiThread(() -> {
            if (editorDialog != null) {
                editorDialog.dismiss();
                editorDialog = null;
            }
            final List<EditorItem> items = new ArrayList<>();
            try {
                for (JSONObject raw : rawItems.toList()) {
                    String id = raw.optString("id");
                    if (id.isEmpty()) continue;
                    items.add(new EditorItem(
                        id,
                        raw.optString("label", id),
                        raw.optString("icon", id),
                        raw.optBoolean("pinned", false)
                    ));
                }
            } catch (Exception ignored) {
                // empty
            }

            final int[] visibleCount = new int[] {
                Math.max(minVisible, Math.min(Math.min(maxVisible, Math.max(1, items.size())), initialCount))
            };
            final boolean[] closed = new boolean[] { false };

            final int bg = parseColor(lastSurfaceHex, lastIsDark ? Color.parseColor("#1e222b") : Color.parseColor("#f5f7fb"));
            final int fg = parseColor(lastTextHex, lastIsDark ? Color.parseColor("#eef2ff") : Color.parseColor("#111827"));
            final int muted = parseColor(lastMutedHex, lastIsDark ? Color.parseColor("#94a3b8") : Color.parseColor("#64748b"));
            final int accent = parseColor(lastAccentHex, Color.parseColor("#5b8def"));

            final BottomSheetDialog dialog = new BottomSheetDialog(getContext());
            final LinearLayout root = new LinearLayout(getContext());
            root.setOrientation(LinearLayout.VERTICAL);
            root.setBackgroundColor(bg);
            root.setPadding(dp(16), dp(12), dp(16), dp(24));

            // Header
            LinearLayout header = new LinearLayout(getContext());
            header.setOrientation(LinearLayout.HORIZONTAL);
            header.setGravity(Gravity.CENTER_VERTICAL);
            TextView titleView = new TextView(getContext());
            titleView.setText(title);
            titleView.setTextColor(fg);
            titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
            titleView.setTypeface(Typeface.DEFAULT_BOLD);
            LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            header.addView(titleView, tp);
            Button doneBtn = new Button(getContext());
            doneBtn.setText(doneLabel);
            doneBtn.setTextColor(accent);
            doneBtn.setBackgroundColor(Color.TRANSPARENT);
            doneBtn.setOnClickListener(v -> {
                if (!closed[0]) {
                    closed[0] = true;
                    editorDialog = null;
                    dialog.dismiss();
                    notifyListeners("navBarEditorClosed", new JSObject());
                }
            });
            header.addView(doneBtn);
            root.addView(header);

            if (!hint.isEmpty()) {
                TextView hintView = new TextView(getContext());
                hintView.setText(hint);
                hintView.setTextColor(muted);
                hintView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
                hintView.setPadding(0, dp(4), 0, dp(8));
                root.addView(hintView);
            }

            // Stepper row
            LinearLayout stepperRow = new LinearLayout(getContext());
            stepperRow.setOrientation(LinearLayout.HORIZONTAL);
            stepperRow.setGravity(Gravity.CENTER_VERTICAL);
            stepperRow.setPadding(dp(8), dp(8), dp(8), dp(8));
            TextView cLabel = new TextView(getContext());
            cLabel.setText(countLabel);
            cLabel.setTextColor(fg);
            cLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
            stepperRow.addView(cLabel, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

            final TextView countVal = new TextView(getContext());
            countVal.setText(String.valueOf(visibleCount[0]));
            countVal.setTextColor(accent);
            countVal.setTypeface(Typeface.DEFAULT_BOLD);
            countVal.setPadding(dp(12), 0, dp(12), 0);

            Button minusBtn = new Button(getContext());
            minusBtn.setText("−");
            minusBtn.setTextColor(fg);
            Button plusBtn = new Button(getContext());
            plusBtn.setText("+");
            plusBtn.setTextColor(fg);

            final LinearLayout listContainer = new LinearLayout(getContext());
            listContainer.setOrientation(LinearLayout.VERTICAL);

            final Runnable emitChange = () -> {
                JSArray arr = new JSArray();
                for (EditorItem it : items) arr.put(it.id);
                JSObject payload = new JSObject();
                payload.put("order", arr);
                payload.put("visibleCount", visibleCount[0]);
                notifyListeners("navBarChanged", payload);
            };

            final Runnable[] rebuildRef = new Runnable[1];
            rebuildRef[0] = () -> {
                countVal.setText(String.valueOf(visibleCount[0]));
                minusBtn.setEnabled(visibleCount[0] > minVisible);
                plusBtn.setEnabled(visibleCount[0] < Math.min(maxVisible, items.size()));
                listContainer.removeAllViews();

                listContainer.addView(makeSectionHeader(inBarTitle, muted));
                for (int i = 0; i < items.size(); i++) {
                    if (i == visibleCount[0]) {
                        listContainer.addView(makeSectionHeader(outsideTitle, muted));
                    }
                    final int idx = i;
                    final EditorItem item = items.get(i);
                    final boolean inBar = i < visibleCount[0];

                    LinearLayout row = new LinearLayout(getContext());
                    row.setOrientation(LinearLayout.HORIZONTAL);
                    row.setGravity(Gravity.CENTER_VERTICAL);
                    row.setPadding(dp(8), dp(10), dp(4), dp(10));

                    ImageView iv = new ImageView(getContext());
                    iv.setImageResource(drawableFor(item.icon));
                    iv.setColorFilter(inBar ? accent : muted);
                    LinearLayout.LayoutParams ip = new LinearLayout.LayoutParams(dp(22), dp(22));
                    ip.setMarginEnd(dp(12));
                    row.addView(iv, ip);

                    TextView tv = new TextView(getContext());
                    tv.setText(item.label);
                    tv.setTextColor(inBar ? fg : muted);
                    tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
                    row.addView(tv, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

                    if (!item.pinned) {
                        row.setOnClickListener(v -> {
                            v.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
                            if (inBar && visibleCount[0] > minVisible) {
                                items.remove(idx);
                                items.add(Math.max(0, Math.min(items.size(), visibleCount[0] - 1)), item);
                                visibleCount[0]--;
                            } else if (!inBar && visibleCount[0] < Math.min(maxVisible, items.size())) {
                                items.remove(idx);
                                items.add(visibleCount[0], item);
                                visibleCount[0]++;
                            }
                            emitChange.run();
                            rebuildRef[0].run();
                        });

                        if (idx > 0 && !items.get(idx - 1).pinned) {
                            ImageButton upBtn = new ImageButton(getContext());
                            upBtn.setImageResource(android.R.drawable.arrow_up_float);
                            upBtn.setBackgroundColor(Color.TRANSPARENT);
                            upBtn.setColorFilter(muted);
                            upBtn.setOnClickListener(v -> {
                                EditorItem prev = items.get(idx - 1);
                                items.set(idx - 1, item);
                                items.set(idx, prev);
                                emitChange.run();
                                rebuildRef[0].run();
                            });
                            row.addView(upBtn);
                        }
                        if (idx < items.size() - 1) {
                            ImageButton downBtn = new ImageButton(getContext());
                            downBtn.setImageResource(android.R.drawable.arrow_down_float);
                            downBtn.setBackgroundColor(Color.TRANSPARENT);
                            downBtn.setColorFilter(muted);
                            downBtn.setOnClickListener(v -> {
                                EditorItem next = items.get(idx + 1);
                                items.set(idx + 1, item);
                                items.set(idx, next);
                                emitChange.run();
                                rebuildRef[0].run();
                            });
                            row.addView(downBtn);
                        }
                    }
                    listContainer.addView(row);
                }
            };

            minusBtn.setOnClickListener(v -> {
                if (visibleCount[0] > minVisible) {
                    visibleCount[0]--;
                    emitChange.run();
                    rebuildRef[0].run();
                }
            });
            plusBtn.setOnClickListener(v -> {
                if (visibleCount[0] < Math.min(maxVisible, items.size())) {
                    visibleCount[0]++;
                    emitChange.run();
                    rebuildRef[0].run();
                }
            });

            stepperRow.addView(minusBtn);
            stepperRow.addView(countVal);
            stepperRow.addView(plusBtn);
            root.addView(stepperRow);

            ScrollView scroll = new ScrollView(getContext());
            scroll.addView(listContainer);
            root.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(420)));

            rebuildRef[0].run();

            dialog.setOnDismissListener(d -> {
                if (!closed[0]) {
                    closed[0] = true;
                    editorDialog = null;
                    notifyListeners("navBarEditorClosed", new JSObject());
                }
            });
            dialog.setContentView(root);
            editorDialog = dialog;
            dialog.show();
            call.resolve();
        });
    }

    @PluginMethod
    public void closeNavBarEditor(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (editorDialog != null) {
                BottomSheetDialog d = editorDialog;
                editorDialog = null;
                d.dismiss();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void openAreasSheet(PluginCall call) {
        final String title = call.getString("title", "Bereiche");
        final String outsideTitle = call.getString("outsideTitle", "Außerhalb der Leiste");
        final String arrangeLabel = call.getString("arrangeLabel", "Navigationsleiste anpassen…");
        final JSArray inBarRaw = call.getArray("inBar", new JSArray());
        final JSArray outsideRaw = call.getArray("outside", new JSArray());

        getActivity().runOnUiThread(() -> {
            if (areasDialog != null) {
                areasDialog.dismiss();
                areasDialog = null;
            }
            final boolean[] finished = new boolean[] { false };
            final int bg = parseColor(lastSurfaceHex, lastIsDark ? Color.parseColor("#1e222b") : Color.parseColor("#f5f7fb"));
            final int fg = parseColor(lastTextHex, lastIsDark ? Color.parseColor("#eef2ff") : Color.parseColor("#111827"));
            final int muted = parseColor(lastMutedHex, lastIsDark ? Color.parseColor("#94a3b8") : Color.parseColor("#64748b"));
            final int accent = parseColor(lastAccentHex, Color.parseColor("#5b8def"));

            final BottomSheetDialog dialog = new BottomSheetDialog(getContext());
            final LinearLayout root = new LinearLayout(getContext());
            root.setOrientation(LinearLayout.VERTICAL);
            root.setBackgroundColor(bg);
            root.setPadding(dp(16), dp(16), dp(16), dp(24));

            TextView titleView = new TextView(getContext());
            titleView.setText(title);
            titleView.setTextColor(fg);
            titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
            titleView.setTypeface(Typeface.DEFAULT_BOLD);
            titleView.setPadding(dp(8), 0, dp(8), dp(8));
            root.addView(titleView);

            ScrollView scroll = new ScrollView(getContext());
            LinearLayout list = new LinearLayout(getContext());
            list.setOrientation(LinearLayout.VERTICAL);

            try {
                for (JSONObject raw : inBarRaw.toList()) {
                    list.addView(makeAreaRow(dialog, finished, raw, fg, muted, accent, true));
                }
                List<JSONObject> outside = outsideRaw.toList();
                if (!outside.isEmpty()) {
                    list.addView(makeSectionHeader(outsideTitle, muted));
                    for (JSONObject raw : outside) {
                        list.addView(makeAreaRow(dialog, finished, raw, fg, muted, accent, false));
                    }
                }
            } catch (Exception ignored) {
                // ignore
            }

            // Arrange action row
            LinearLayout arrangeRow = new LinearLayout(getContext());
            arrangeRow.setOrientation(LinearLayout.HORIZONTAL);
            arrangeRow.setGravity(Gravity.CENTER_VERTICAL);
            arrangeRow.setPadding(dp(8), dp(14), dp(8), dp(10));
            ImageView gear = new ImageView(getContext());
            gear.setImageResource(R.drawable.ic_nav_areas);
            gear.setColorFilter(accent);
            LinearLayout.LayoutParams gp = new LinearLayout.LayoutParams(dp(20), dp(20));
            gp.setMarginEnd(dp(12));
            arrangeRow.addView(gear, gp);
            TextView atv = new TextView(getContext());
            atv.setText(arrangeLabel);
            atv.setTextColor(accent);
            atv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
            arrangeRow.addView(atv);
            arrangeRow.setOnClickListener(v -> {
                if (!finished[0]) {
                    finished[0] = true;
                    areasDialog = null;
                    dialog.dismiss();
                    notifyListeners("areasArrange", new JSObject());
                }
            });
            list.addView(arrangeRow);

            scroll.addView(list);
            root.addView(scroll);

            dialog.setOnDismissListener(d -> {
                if (!finished[0]) {
                    finished[0] = true;
                    areasDialog = null;
                    notifyListeners("areasClosed", new JSObject());
                }
            });
            dialog.setContentView(root);
            areasDialog = dialog;
            dialog.show();
            call.resolve();
        });
    }

    @PluginMethod
    public void closeAreasSheet(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (areasDialog != null) {
                BottomSheetDialog d = areasDialog;
                areasDialog = null;
                d.dismiss();
            }
            call.resolve();
        });
    }

    private View makeSectionHeader(String text, int color) {
        TextView tv = new TextView(getContext());
        tv.setText(text.toUpperCase());
        tv.setTextColor(color);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        tv.setTypeface(Typeface.DEFAULT_BOLD);
        tv.setPadding(dp(8), dp(14), dp(8), dp(4));
        return tv;
    }

    private View makeAreaRow(
        BottomSheetDialog dialog,
        boolean[] finished,
        JSONObject raw,
        int fg,
        int muted,
        int accent,
        boolean inBar
    ) {
        String id = raw.optString("id");
        String label = raw.optString("label", id);
        String icon = raw.optString("icon", id);
        boolean active = raw.optBoolean("active", false);
        String badgeText = raw.optString("badgeText", "");

        LinearLayout row = new LinearLayout(getContext());
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(dp(8), dp(12), dp(8), dp(12));

        ImageView iv = new ImageView(getContext());
        iv.setImageResource(drawableFor(icon));
        iv.setColorFilter(active ? accent : (inBar ? fg : muted));
        LinearLayout.LayoutParams ip = new LinearLayout.LayoutParams(dp(22), dp(22));
        ip.setMarginEnd(dp(12));
        row.addView(iv, ip);

        TextView tv = new TextView(getContext());
        tv.setText(label);
        tv.setTextColor(active ? accent : fg);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        if (active) tv.setTypeface(Typeface.DEFAULT_BOLD);
        row.addView(tv, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        if (!badgeText.isEmpty()) {
            TextView bv = new TextView(getContext());
            bv.setText(badgeText);
            bv.setTextColor(muted);
            bv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            bv.setPadding(dp(8), 0, dp(8), 0);
            row.addView(bv);
        }
        if (active) {
            TextView check = new TextView(getContext());
            check.setText("✓");
            check.setTextColor(accent);
            check.setTypeface(Typeface.DEFAULT_BOLD);
            row.addView(check);
        }

        row.setOnClickListener(v -> {
            if (!finished[0]) {
                finished[0] = true;
                areasDialog = null;
                dialog.dismiss();
                JSObject data = new JSObject();
                data.put("id", id);
                notifyListeners("areasPicked", data);
            }
        });
        return row;
    }

    private static final class EditorItem {
        final String id;
        final String label;
        final String icon;
        final boolean pinned;

        EditorItem(String id, String label, String icon, boolean pinned) {
            this.id = id;
            this.label = label;
            this.icon = icon;
            this.pinned = pinned;
        }
    }

    private void ensureViews() {
        if (bottomNav != null) return;
        ViewGroup root = getActivity().findViewById(android.R.id.content);
        if (root == null) return;

        bottomNav = new BottomNavigationView(getContext());
        bottomNav.setVisibility(View.GONE);
        bottomNav.setAlpha(0f);
        bottomNav.setLabelVisibilityMode(BottomNavigationView.LABEL_VISIBILITY_LABELED);

        FrameLayout.LayoutParams navParams = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM
        );
        bottomNav.setLayoutParams(navParams);

        bottomNav.setOnItemSelectedListener(item -> {
            if (isUpdatingSelection) return true;
            int idx = item.getItemId();
            if (idx >= 0 && idx < tabIds.size()) {
                bottomNav.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
                JSObject data = new JSObject();
                data.put("id", tabIds.get(idx));
                notifyListeners("tabSelected", data);
            }
            return true;
        });

        bottomNav.setOnLongClickListener(v -> {
            v.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
            notifyListeners("areasLongPressed", new JSObject());
            return true;
        });

        fab = new FloatingActionButton(getContext());
        fab.setVisibility(View.GONE);
        fab.setAlpha(0f);
        FrameLayout.LayoutParams fabParams = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM | Gravity.END
        );
        int margin = dp(16);
        int fabBottom = dp(92);
        fabParams.setMargins(margin, margin, margin, fabBottom);
        fab.setLayoutParams(fabParams);

        fab.setOnClickListener(v -> {
            v.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
            if (hasSingleFabAction) {
                notifyListeners("fabPressed", new JSObject());
            } else {
                showFabMenu(v);
            }
        });

        // Respect Android system navigation bar insets (edge-to-edge).
        ViewCompat.setOnApplyWindowInsetsListener(bottomNav, (v, insets) -> {
            int bottomInset = insets.getInsets(WindowInsetsCompat.Type.systemBars()).bottom;
            lastBottomInset = bottomInset;
            v.setPadding(0, 0, 0, bottomInset);
            updateFabBottomMargin(!isBarVisible && isFabVisible);
            return insets;
        });

        // Attach to CoordinatorLayout if present, otherwise FrameLayout android.R.id.content.
        if (root.getChildCount() > 0 && root.getChildAt(0) instanceof CoordinatorLayout) {
            CoordinatorLayout coord = (CoordinatorLayout) root.getChildAt(0);
            CoordinatorLayout.LayoutParams cNavParams = new CoordinatorLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            );
            cNavParams.gravity = Gravity.BOTTOM;
            bottomNav.setLayoutParams(cNavParams);
            CoordinatorLayout.LayoutParams cFabParams = new CoordinatorLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            );
            cFabParams.gravity = Gravity.BOTTOM | Gravity.END;
            cFabParams.setMargins(margin, margin, margin, fabBottom);
            fab.setLayoutParams(cFabParams);
            coord.addView(bottomNav);
            coord.addView(fab);
        } else {
            root.addView(bottomNav);
            root.addView(fab);
        }
    }

    private void applyTheme(boolean isDark, String accentHex, String surfaceHex, String mutedHex) {
        String sig = isDark + "|" + accentHex + "|" + surfaceHex + "|" + mutedHex;
        if (sig.equals(lastThemeSignature)) return;
        lastThemeSignature = sig;

        int accent = parseColor(accentHex, Color.parseColor("#5b8def"));
        int surface = parseColor(surfaceHex, isDark ? Color.parseColor("#1e222b") : Color.parseColor("#f5f7fb"));
        int muted = parseColor(mutedHex, isDark ? Color.parseColor("#94a3b8") : Color.parseColor("#64748b"));

        int[][] states = new int[][] {
            new int[] { android.R.attr.state_checked },
            new int[] {}
        };
        ColorStateList iconColors = new ColorStateList(states, new int[] { accent, muted });

        bottomNav.setBackgroundColor(surface);
        bottomNav.setItemIconTintList(iconColors);
        bottomNav.setItemTextColor(iconColors);
        bottomNav.setElevation(dp(8));

        fab.setBackgroundTintList(ColorStateList.valueOf(accent));
        fab.setImageTintList(ColorStateList.valueOf(Color.WHITE));
    }

    private void updateTabs(JSArray tabsRaw, String activeTab, boolean areasActive, String areasLabel) {
        StringBuilder sig = new StringBuilder();
        try {
            List<JSONObject> list = tabsRaw.toList();
            for (JSONObject raw : list) {
                sig.append(raw.optString("id")).append(":")
                    .append(raw.optString("label")).append(":")
                    .append(raw.optInt("badgeCount", 0)).append(":")
                    .append(raw.optBoolean("badgeDot", false) ? 1 : 0).append("|");
            }
            sig.append(AREAS_TAB_ID).append(":").append(areasLabel);

            if (!sig.toString().equals(lastTabSignature)) {
                lastTabSignature = sig.toString();
                tabIds.clear();
                Menu menu = bottomNav.getMenu();
                menu.clear();

                int idx = 0;
                for (JSONObject raw : list) {
                    String id = raw.optString("id");
                    if (id.isEmpty()) continue;
                    String label = raw.optString("label", id);
                    String iconKey = raw.optString("icon", id);
                    int badgeCount = raw.optInt("badgeCount", 0);
                    boolean badgeDot = raw.optBoolean("badgeDot", false);

                    MenuItem mi = menu.add(Menu.NONE, idx, idx, label);
                    mi.setIcon(drawableFor(iconKey));
                    tabIds.add(id);

                    if (badgeCount > 0) {
                        BadgeDrawable badge = bottomNav.getOrCreateBadge(idx);
                        badge.setVisible(true);
                        badge.setNumber(badgeCount);
                    } else if (badgeDot) {
                        BadgeDrawable badge = bottomNav.getOrCreateBadge(idx);
                        badge.setVisible(true);
                        badge.clearNumber();
                    } else {
                        bottomNav.removeBadge(idx);
                    }
                    idx++;
                }

                MenuItem areasItem = menu.add(Menu.NONE, idx, idx, areasLabel);
                areasItem.setIcon(drawableFor("areas"));
                tabIds.add(AREAS_TAB_ID);
            }
        } catch (Exception ignored) {
            return;
        }

        String target = areasActive ? AREAS_TAB_ID : activeTab;
        if (target != null) {
            int idx = tabIds.indexOf(target);
            if (idx >= 0) {
                isUpdatingSelection = true;
                bottomNav.setSelectedItemId(idx);
                isUpdatingSelection = false;
            }
        }
    }

    private void updateFab(String label, String iconKey, JSArray itemsRaw) {
        fab.setContentDescription(label);
        fab.setImageResource(drawableFor(iconKey));
        fabActionIds.clear();
        fabActionLabels.clear();
        fabActionGroups.clear();

        try {
            List<JSONObject> items = itemsRaw.toList();
            for (JSONObject raw : items) {
                String id = raw.optString("id");
                if (id.isEmpty()) continue;
                fabActionIds.add(id);
                fabActionLabels.add(raw.optString("label", id));
                fabActionGroups.add(raw.optString("group", "default"));
            }
        } catch (Exception ignored) {
            // Fall through to empty menu
        }

        hasSingleFabAction = fabActionIds.isEmpty();
    }

    private void showFabMenu(View anchor) {
        PopupMenu popup = new PopupMenu(getContext(), anchor);
        Menu menu = popup.getMenu();
        int groupIdx = 0;
        String prevGroup = null;
        for (int i = 0; i < fabActionIds.size(); i++) {
            String grp = fabActionGroups.get(i);
            if (prevGroup != null && !prevGroup.equals(grp)) groupIdx++;
            prevGroup = grp;
            menu.add(groupIdx, i, i, fabActionLabels.get(i));
        }
        popup.setOnMenuItemClickListener(item -> {
            int idx = item.getItemId();
            if (idx >= 0 && idx < fabActionIds.size()) {
                JSObject data = new JSObject();
                data.put("id", fabActionIds.get(idx));
                notifyListeners("fabAction", data);
            }
            return true;
        });
        popup.show();
    }

    private void updateFabBottomMargin(boolean standalone) {
        if (fab == null) return;
        ViewGroup.LayoutParams raw = fab.getLayoutParams();
        if (raw instanceof ViewGroup.MarginLayoutParams) {
            ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) raw;
            lp.bottomMargin = (standalone ? dp(16) : dp(92)) + lastBottomInset;
            fab.setLayoutParams(lp);
        }
    }

    private void updateVisibility(boolean showBar, boolean showFab, boolean fabStandalone) {
        updateFabBottomMargin(fabStandalone && !showBar);
        if (isBarVisible != showBar) {
            isBarVisible = showBar;
            if (showBar) {
                bottomNav.setVisibility(View.VISIBLE);
                bottomNav.animate().alpha(1f).translationY(0f).setDuration(200).start();
            } else {
                bottomNav.animate().alpha(0f).translationY(dp(96)).setDuration(180)
                    .withEndAction(() -> {
                        if (!isBarVisible) bottomNav.setVisibility(View.GONE);
                    }).start();
            }
        }
        if (isFabVisible != showFab) {
            isFabVisible = showFab;
            if (showFab) {
                fab.setVisibility(View.VISIBLE);
                fab.animate().alpha(1f).translationY(0f).setDuration(200).start();
            } else {
                fab.animate().alpha(0f).translationY(dp(96)).setDuration(180)
                    .withEndAction(() -> {
                        if (!isFabVisible) fab.setVisibility(View.GONE);
                    }).start();
            }
        }
    }

    @DrawableRes
    private int drawableFor(String key) {
        switch (key) {
            case "notes": return R.drawable.ic_nav_home;
            case "today": return R.drawable.ic_nav_today;
            case "tasks": return R.drawable.ic_stat_task;
            case "calendar": return R.drawable.ic_stat_event;
            case "graph": return R.drawable.ic_nav_areas;
            case "comments": return R.drawable.ic_nav_mail;
            case "journal": return R.drawable.widget_pen;
            case "mail": return R.drawable.ic_nav_mail;
            case "mail-compose":
            case "pencil": return R.drawable.widget_pen;
            case "ai": return R.drawable.ic_nav_ai;
            case "areas": return R.drawable.ic_nav_areas;
            case "plus":
            default: return R.drawable.widget_plus;
        }
    }

    private int parseColor(String raw, int fallback) {
        try {
            if (raw != null && raw.startsWith("#")) {
                return Color.parseColor(raw.trim());
            }
        } catch (IllegalArgumentException ignored) {
            // fallback
        }
        return fallback;
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            getContext().getResources().getDisplayMetrics()
        ));
    }
}
