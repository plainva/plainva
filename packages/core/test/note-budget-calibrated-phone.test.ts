import { describe, expect } from "vitest";
import { checkCalibratedForms } from "./helpers/calibratedForms.ts";
import { sweep } from "./sweep.ts";

const SECONDS = 1000;

describe("the note's budget on the phone (L14)", () => {
  sweep("reads every calibrated form of the phone formatted up to no more than main reads under its heap, and no earlier than calibrated", () => {
    expect.hasAssertions();
    checkCalibratedForms("phone");
  }, 1_500 * SECONDS);
});
