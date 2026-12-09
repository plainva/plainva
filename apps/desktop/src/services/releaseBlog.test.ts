import { describe, expect, it } from "vitest";
import { getWhatsNewBlogUrl, getLatestWhatsNew, getWhatsNewReleaseNotesUrl, WHATS_NEW_CATALOG } from "@plainva/ui";

describe("release blog destinations", () => {
  // Every release but a hotfix has a blog post in ten languages (since 0.9.2,
  // 2026-12-08; 0.9.1 was the one weekly release that went without).
  it("gives every release from 0.9.2 on a blog post in ten languages, a hotfix none", () => {
    const fromOn = (version: string) => {
      const [a, b, c] = version.split(".").map(Number);
      return a > 0 || b > 9 || (b === 9 && c >= 2);
    };
    const releases = WHATS_NEW_CATALOG.filter((r) => /^\d+\.\d+\.\d+$/.test(r.version) && fromOn(r.version));
    for (const release of releases) {
      if (release.hotfix) {
        expect(release.blogUrl, `${release.version} is a hotfix`).toBeUndefined();
        continue;
      }
      expect(release.blogUrl, `${release.version} has no blog post`).toBe(`https://plainva.com/blog/plainva-${release.version.replace(/\./g, "-")}`);
      expect([...(release.blogLanguages ?? [])].sort()).toEqual(["de", "en", "es", "fr", "it", "ja", "nl", "pl", "pt-BR", "zh-CN"]);
    }
    expect(fromOn("0.9.1")).toBe(false);
    expect(fromOn("0.9.2")).toBe(true);
    expect(fromOn("0.9.10")).toBe(true);
  });

  it("uses each translation declared by the current release", () => {
    const release = getLatestWhatsNew();
    // A release without a blog post (0.9.1, or a hotfix) links none.
    if (!release.blogUrl) {
      expect(getWhatsNewBlogUrl(release, "de")).toBeUndefined();
      return;
    }
    for (const language of release.blogLanguages ?? []) {
      const path = language === "en" ? "/blog/" : `/${language}/blog/`;
      expect(new URL(getWhatsNewBlogUrl(release, language)!).pathname).toContain(path);
    }
  });

  it("normalizes regional languages without creating unpublished routes", () => {
    const release = { blogUrl:"https://plainva.com/blog/plainva-0-8-2", blogLanguages:["en","de","pt-BR","zh-CN"] };
    expect(getWhatsNewBlogUrl(release, "de-AT")).toContain("/de/blog/");
    expect(getWhatsNewBlogUrl(release, "pt_BR")).toContain("/pt-BR/blog/");
    expect(getWhatsNewBlogUrl(release, "zh-Hans")).toContain("/zh-CN/blog/");
    expect(getWhatsNewBlogUrl(release, "fr")).toBe(release.blogUrl);
  });

  it("keeps historical posts on their existing translations and omits absent blogs", () => {
    const release = { blogUrl:"https://plainva.com/blog/plainva-0-8-1" };
    expect(getWhatsNewBlogUrl(release, "de")).toContain("/de/blog/");
    expect(getWhatsNewBlogUrl(release, "fr")).toBe(release.blogUrl);
    expect(getWhatsNewBlogUrl({}, "de")).toBeUndefined();
  });
});

// Finding X10 (review 2026-11-10): "What's new" sends people to the release
// notes for the details and linked only the blog post.
describe("release notes link", () => {
  it("points every catalog entry at the GitHub release of its version", () => {
    for (const release of WHATS_NEW_CATALOG) {
      expect(getWhatsNewReleaseNotesUrl(release)).toBe(`https://github.com/plainva/plainva/releases/tag/v${release.version}`);
    }
  });
  it("offers none for a version that is not a release", () => {
    expect(getWhatsNewReleaseNotesUrl({ version: "9.9.9-dev" })).toBeUndefined();
    expect(getWhatsNewReleaseNotesUrl({})).toBeUndefined();
  });
});
