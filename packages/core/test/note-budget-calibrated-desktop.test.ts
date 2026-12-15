import { describe, expect } from "vitest";
import { checkCalibratedForms } from "./helpers/calibratedForms.ts";
import { sweep } from "./sweep.ts";

const SECONDS = 1000;

describe("the note's budget on the desktop (L14)", () => {
  sweep("reads every calibrated form of the desktop formatted up to no more than main reads under its heap, and no earlier than calibrated", () => {
    expect.hasAssertions();
    checkCalibratedForms("desktop");
  }, 1_500 * SECONDS);
});
