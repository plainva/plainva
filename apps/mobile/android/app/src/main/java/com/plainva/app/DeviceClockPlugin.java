package com.plainva.app;

import android.text.format.DateFormat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The system's "Use 24-hour format" switch, for the date/time formatter
 * (interface plan O2, src/platform/deviceClock.ts). The WebView's Intl derives
 * the hour cycle from the language region and does not see the switch.
 * Read-only: no permission, nothing stored.
 */
@CapacitorPlugin(name = "DeviceClock")
public class DeviceClockPlugin extends Plugin {

    @PluginMethod
    public void read(PluginCall call) {
        JSObject result = new JSObject();
        result.put("hourCycle", DateFormat.is24HourFormat(getContext()) ? "h23" : "h12");
        call.resolve(result);
    }
}
