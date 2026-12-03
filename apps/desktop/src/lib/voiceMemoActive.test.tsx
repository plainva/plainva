// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { VoiceMemoButton, type VoiceMemoPorts } from "@plainva/ui";

/**
 * A take running keeps a folding host open (c5 review, round 2, rule 8): `VoiceMemoButton` tells its host when a take
 * starts and when it ends — kept or discarded. The recorder is the platform's, so the test hands in fake ports.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k, i18n: { language: "en" } }) }));

class FakeRecorder {
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  state = "inactive";
  constructor(readonly stream: MediaStream, readonly mimeType: string) {}
  start() { this.state = "recording"; }
  pause() { this.state = "paused"; }
  resume() { this.state = "recording"; }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3])], { type: this.mimeType }) });
    this.onstop?.();
  }
}
const ports: VoiceMemoPorts = {
  getStream: async () => ({ getTracks: () => [{ stop: () => undefined }] }) as unknown as MediaStream,
  isTypeSupported: (mime) => mime === "audio/webm;codecs=opus",
  createRecorder: (s, mime) => new FakeRecorder(s, mime) as unknown as MediaRecorder,
};
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });

describe("a voice memo tells its host while a take runs", () => {
  it("is active from the start of a take until it is attached, and again until it is discarded", async () => {
    const onActiveChange = vi.fn();
    const onRecorded = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => root.render(<VoiceMemoButton ports={ports} onRecorded={onRecorded} onActiveChange={onActiveChange} />));
    expect(onActiveChange).toHaveBeenLastCalledWith(false);
    await act(async () => { host.querySelector<HTMLElement>('[data-testid="voice-memo-start"]')!.click(); });
    await settle();
    expect(onActiveChange).toHaveBeenLastCalledWith(true);
    await act(async () => { host.querySelector<HTMLElement>('[data-testid="voice-memo-attach"]')!.click(); });
    await settle();
    expect(onRecorded).toHaveBeenCalledTimes(1);
    expect(onActiveChange).toHaveBeenLastCalledWith(false);
    await act(async () => { host.querySelector<HTMLElement>('[data-testid="voice-memo-start"]')!.click(); });
    await settle();
    expect(onActiveChange).toHaveBeenLastCalledWith(true);
    await act(async () => { host.querySelector<HTMLElement>('[data-testid="voice-memo-discard"]')!.click(); });
    await settle();
    expect(onActiveChange).toHaveBeenLastCalledWith(false);
    await act(async () => root.unmount());
    host.remove();
  });
});
