import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { localNameRefusal } from "../../../packages/core/src/sync/localNameRefusal";

/**
 * On Windows the desktop refuses a path with a colon for every command (`stream_segment` in `atomic_write.rs`), and
 * the sync takes that refusal as a name this device does not store, so it skips the one file instead of failing the
 * pull (`localNameRefusal`). The two are coupled through the refusal's words: this test reads them from the Rust
 * source, fills in a name as Rust's `{segment:?}` does, and hands the error to the sync's rule.
 */
const source = readFileSync(join(__dirname, "../src-tauri/src/atomic_write.rs"), "utf8");

describe("the desktop's refusal of a colon, as the sync reads it", () => {
  it("is a name this device does not store", async () => {
    expect.hasAssertions();
    const written = /return Err\(format!\("(invalid name: \{segment:\?\}[^"]*)"\)\);/.exec(source)?.[1];
    expect(written, "the refusal in stream_segment's caller").toBeDefined();
    const error = new Error(written!.replace("{segment:?}", JSON.stringify("ab:c.md")));
    const never = async () => { throw new Error("must not ask"); };
    expect(await localNameRefusal("ab:c.md", error, never)).toMatch(/refused the name/);
  });
});
