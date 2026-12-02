import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The phone reads the system's 24/12-hour switch natively (interface plan O2,
 * src/platform/deviceClock.ts). Neither Java nor Swift compiles on every
 * machine that runs this suite, so the wiring is checked against the files:
 * a plugin that is not registered, or registered under another name, answers
 * nothing — and the formatter would silently keep the WebView's guess.
 */
const here = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(here, "..", "..", "..");
const read = (rel: string) => readFileSync(resolve(repositoryRoot, rel), "utf8");

describe("device clock plugin", () => {
  const ts = read("apps/mobile/src/platform/deviceClock.ts");

  it("is registered on Android under the name the TypeScript side asks for, and reads the system switch", () => {
    const java = read("apps/mobile/android/app/src/main/java/com/plainva/app/DeviceClockPlugin.java");
    const main = read("apps/mobile/android/app/src/main/java/com/plainva/app/MainActivity.java");
    const jsName = /@CapacitorPlugin\(name = "([^"]+)"\)/.exec(java)?.[1];
    expect(jsName).toBe("DeviceClock");
    expect(ts).toContain(`registerPlugin<DeviceClockNative>("${jsName}")`);
    expect(main).toContain("registerPlugin(DeviceClockPlugin.class)");
    expect(java).toContain("DateFormat.is24HourFormat(getContext())");
    expect(java).toMatch(/@PluginMethod\s+public void read\(/);
  });

  it("is registered on iOS, built into the app target, and lists its method", () => {
    const swift = read("apps/mobile/ios/App/App/DeviceClockPlugin.swift");
    const controller = read("apps/mobile/ios/App/App/MainViewController.swift");
    const project = read("apps/mobile/ios/App/App.xcodeproj/project.pbxproj");
    expect(/public let jsName = "([^"]+)"/.exec(swift)?.[1]).toBe("DeviceClock");
    expect(swift).toContain('CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise)');
    expect(swift).toContain('DateFormatter.dateFormat(fromTemplate: "j", options: 0, locale: Locale.current)');
    expect(controller).toContain("bridge?.registerPluginInstance(DeviceClockPlugin())");
    // File reference, build file, group entry and sources phase: six mentions, as every plugin of the target.
    expect(project.match(/DeviceClockPlugin\.swift/g)).toHaveLength(6);
  });
});
