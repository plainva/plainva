import { expect, type Locator } from "./clockedTest";

/**
 * Waits until the conversation's run is over, not only its answer on screen: the answer stands before the run has kept
 * its record, and a step taken in between is refused as "still answering" (a new conversation) or loses its menu to
 * the card drawn again (measured 2026-12-30 in WebKit with a profile on disk: about 1.5 s after the answer).
 */
export async function runOver(conversation: Locator): Promise<void> {
  await expect(conversation.getByTestId("ai-stop")).toHaveCount(0, { timeout: 20_000 });
  await expect(conversation.getByTestId("ai-send")).toBeVisible();
}
