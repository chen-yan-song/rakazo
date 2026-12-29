import { describe, expect, it } from "vitest";
import {
  buildGitDiffProbeCommand,
  commandMightModifyFiles,
  extractBotAllowedProjects,
  extractGitRepoCandidates,
  filterRepoCandidatesByAllowlist,
  isIgnoredDiffPath,
  parseGitDiffToFileChanges,
} from "./git-diff-capture.js";

const SAMPLE_GIT_DIFF = [
  "diff --git a/src/views/displayNode.vue b/src/views/displayNode.vue",
  "index 1111111..2222222 100644",
  "--- a/src/views/displayNode.vue",
  "+++ b/src/views/displayNode.vue",
  "@@ -10,4 +10,3 @@",
  " <script>",
  "-import { ua2EntryVisible } from './ua2Entry';",
  " export default {",
  "-  computed: { show() { return ua2EntryVisible(this.item); } }",
  "+  computed: { show() { return this.showUa2Report(this.item); } }",
  " }",
  "diff --git a/src/views/ua2Entry.js b/src/views/ua2Entry.js",
  "deleted file mode 100644",
  "index 3333333..0000000",
  "--- a/src/views/ua2Entry.js",
  "+++ /dev/null",
  "@@ -1,3 +0,0 @@",
  "-export function ua2EntryVisible(item) {",
  "-  return Boolean(item);",
  "-}",
].join("\n");

describe("git-diff-capture", () => {
  it("parses modified and deleted files from git diff output", () => {
    const files = parseGitDiffToFileChanges(SAMPLE_GIT_DIFF);
    expect(files).toHaveLength(2);
    expect(files[0]).toMatchObject({
      path: "src/views/displayNode.vue",
      additions: 1,
      deletions: 2,
    });
    expect(files[1]).toMatchObject({
      path: "src/views/ua2Entry.js",
      additions: 0,
      deletions: 3,
    });
  });

  it("extracts repo candidates from cd and git -C commands", () => {
    const candidates = extractGitRepoCandidates(
      'cd "/Users/me/hobbit-manager-intl" && rm src/ua2Entry.js && git -C /Users/me/other status',
      "/Users/me",
    );
    expect(candidates).toEqual([
      "/Users/me/other",
      "/Users/me/hobbit-manager-intl",
      "/Users/me",
    ]);
  });

  it("skips clearly read-only commands and catches modifying commands", () => {
    expect(commandMightModifyFiles("df -h")).toBe(false);
    expect(commandMightModifyFiles("ls -la src")).toBe(false);
    expect(commandMightModifyFiles("rm src/views/ua2Entry.js")).toBe(true);
    expect(commandMightModifyFiles("node fix.mjs")).toBe(true);
  });

  it("builds safe shell-escaped git diff probe commands", () => {
    expect(buildGitDiffProbeCommand("/tmp/my repo")).toContain("git -C '/tmp/my repo' diff --no-color HEAD");
  });

  it("ignores non-code workspace directories such as shared/ and bots/", () => {
    expect(isIgnoredDiffPath("shared/需求资料/3965-中东_UA-AI-Analysis报告/前端review.md")).toBe(true);
    expect(isIgnoredDiffPath("bots/abc/notes.md")).toBe(true);
    expect(isIgnoredDiffPath("src/pages/ua2-ai-report.vue")).toBe(false);

    const diffWithShared = [
      SAMPLE_GIT_DIFF,
      "diff --git a/shared/需求资料/3965/review.md b/shared/需求资料/3965/review.md",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/shared/需求资料/3965/review.md",
      "@@ -0,0 +1,2 @@",
      "+# Review",
      "+content",
    ].join("\n");
    const files = parseGitDiffToFileChanges(diffWithShared);
    expect(files.map((f) => f.path)).toEqual([
      "src/views/displayNode.vue",
      "src/views/ua2Entry.js",
    ]);
  });

  it("enforces bot project allowlist when filtering git repo candidates", () => {
    const allowed = extractBotAllowedProjects({
      name: "#3965 中东UA AI报告",
      description: "涉及仓库 hobbit-omnicenter 与 /Users/chenyan/Documents/pro/manager/hobbit-manager-intl",
      instructions: "",
    });
    expect(allowed).toEqual([
      "/Users/chenyan/Documents/pro/manager/hobbit-manager-intl",
      "hobbit-omnicenter",
      "hobbit-manager-intl",
    ]);

    const candidates = [
      "/Users/chenyan/Documents/pro/manager/hobbit-manager-intl",
      "/Users/chenyan/Documents/pro/jetski/hobbit-jetski-web",
      "/home/rakazo/shared/需求资料/3965",
    ];
    expect(filterRepoCandidatesByAllowlist(candidates, allowed)).toEqual([
      "/Users/chenyan/Documents/pro/manager/hobbit-manager-intl",
    ]);
    // 未涉及任何代码项目的 Bot，白名单为空时应直接跳过所有仓库采集
    expect(filterRepoCandidatesByAllowlist(candidates, [])).toEqual([]);
  });
});
