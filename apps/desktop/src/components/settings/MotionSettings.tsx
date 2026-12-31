import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { DEFAULT_MOTION_PREF, MOTION_PREF_LABEL, MOTION_PREFS, Segmented, SettingRow, type MotionPref } from "@plainva/ui";
import { getStoredMotionPref, setStoredMotionPref } from "../../services/motion";

/**
 * Appearance -> Display -> Motion (issue 245): the phone's three choices on
 * the desktop, as the same segmented control. Device-local (lib/motion.ts).
 */
export const MotionSettingRow: React.FC = () => {
  const { t } = useTranslation();
  const [pref, setPref] = useState<MotionPref>(DEFAULT_MOTION_PREF);
  useEffect(() => {
    let alive = true;
    void getStoredMotionPref().then((stored) => {
      if (alive) setPref(stored);
    });
    return () => { alive = false; };
  }, []);
  const choose = (next: MotionPref) => {
    setPref(next);
    void setStoredMotionPref(next);
  };
  return (
    <SettingRow label={t("settings.motion")} info={t("settings.motionDesc")}>
      <Segmented
        ariaLabel={t("settings.motion")}
        options={MOTION_PREFS.map((id) => ({ value: id, label: t(MOTION_PREF_LABEL[id]), testId: `motion-${id}` }))}
        value={pref}
        onChange={choose}
      />
    </SettingRow>
  );
};
