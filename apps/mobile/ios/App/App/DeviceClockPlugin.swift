import Foundation
import Capacitor

/**
 * The system's "24-Hour Time" switch, for the date/time formatter (interface
 * plan O2, src/platform/deviceClock.ts). The skeleton "j" asks for the hour as
 * the person's settings want it; a day period ("a") in the answer means 12
 * hours. `Locale.current` carries the switch, the WebView's `Intl` reads only
 * the region. Read-only: no permission, nothing stored.
 */
@objc(DeviceClockPlugin)
public class DeviceClockPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DeviceClockPlugin"
    public let jsName = "DeviceClock"
    // A method missing from this list is invisible to the platform.
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise)
    ]

    @objc func read(_ call: CAPPluginCall) {
        guard let pattern = DateFormatter.dateFormat(fromTemplate: "j", options: 0, locale: Locale.current) else {
            call.resolve([:])
            return
        }
        call.resolve(["hourCycle": pattern.contains("a") ? "h12" : "h23"])
    }
}
