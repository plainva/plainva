import Foundation
import Capacitor

/**
 * The system's "24-Hour Time" switch, for the date/time formatter (interface
 * plan O2, src/platform/deviceClock.ts). The skeleton "j" asks for the hour as
 * the person's settings want it; the hour field of the answer says which clock:
 * `h` or `K` is 12 hours, `H` or `k` is 24 (a day period may be "a" or "B",
 * Taiwan's flexible "Bh", so the hour, not the period, decides). Quoted text in
 * the pattern is no field. `Locale.current` carries the switch, the WebView's
 * `Intl` reads only the region. Read-only: no permission, nothing stored.
 */
@objc(DeviceClockPlugin)
public class DeviceClockPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DeviceClockPlugin"
    public let jsName = "DeviceClock"
    // A method missing from this list is invisible to the platform.
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise)
    ]

    /// "h23" or "h12" from the first hour field of a date pattern; nil where it has none.
    static func hourCycle(of pattern: String) -> String? {
        var quoted = false
        for character in pattern {
            if character == "'" {
                quoted.toggle()
                continue
            }
            if quoted { continue }
            switch character {
            case "h", "K": return "h12"
            case "H", "k": return "h23"
            default: continue
            }
        }
        return nil
    }

    @objc func read(_ call: CAPPluginCall) {
        guard let pattern = DateFormatter.dateFormat(fromTemplate: "j", options: 0, locale: Locale.current),
              let cycle = DeviceClockPlugin.hourCycle(of: pattern) else {
            call.resolve([:])
            return
        }
        call.resolve(["hourCycle": cycle])
    }
}
