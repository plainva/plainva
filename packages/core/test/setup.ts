// Vitest-only setup (vitest.config.ts): `vi.waitFor` waits ten seconds unless
// a test says otherwise, as in the desktop's and the phone's suites
// (helpers/patientWaitFor.ts, Sammelplan 3.160 Nr. 3).
import { beforeEach, vi } from "vitest";
import { resetRateBrakesForTests } from "../src/sync/rateBrake.js";
import { makeWaitForPatient } from "./helpers/patientWaitFor.js";

makeWaitForPatient(vi);

// A throttle's hold lives as long as the module (src/sync/rateBrake.ts): no test inherits one.
beforeEach(() => resetRateBrakesForTests());
