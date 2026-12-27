import { describe, expect, it, beforeEach } from "vitest";
import { MockDatabaseAdapter } from "./mocks/MockDatabaseAdapter.ts";
import { VaultQueryService } from "../src/vault/VaultQueryService.ts";

describe("VaultQueryService", () => {
  let db: MockDatabaseAdapter;
  let queryService: VaultQueryService;

  beforeEach(async () => {
    db = new MockDatabaseAdapter();
    await db.initialize();
    queryService = new VaultQueryService(db);
  });

  it("searches full text with a quoted prefix MATCH (search-as-you-type)", async () => {
    db.mockedResults.push([{ path: "hello.md", snippet: "snippet" }]);
    const results = await queryService.searchFullText("importan");
    expect(results.length).toBe(1);
    expect(results[0].path).toBe("hello.md");
    expect(db.queries[0].query).toContain("MATCH ?");
    // The raw input never reaches MATCH — it is quoted and prefix-starred.
    expect((db.queries[0].params as any[])[0]).toBe('"importan"*');
    // Title hits outrank body hits; snippet/highlight use char(1)/char(2).
    expect(db.queries[0].query).toContain("bm25(fts_notes, 1.0, 4.0, 0.0, 1.0, 4.0)");
    expect(db.queries[0].query).toContain("snippet(fts_notes, 0, char(1), char(2)");
    expect(db.queries[0].query).toContain("highlight(fts_notes, 1, char(1), char(2)) AS titleHighlighted");
    // Default limit is a bound parameter.
    expect((db.queries[0].params as any[])[1]).toBe(50);
  });

  it("counts notes and attachments from the mode column, unknown modes as notes", async () => {
    db.mockedResults.push([
      { mode: "note", n: 12 },
      { mode: "attachment", n: 3 },
      // A mode nobody has taught this function about must not fall out of both
      // sums — the vault would silently report fewer files than it holds.
      { mode: "canvas", n: 2 },
    ]);
    expect(await queryService.getVaultStats()).toEqual({ notes: 14, attachments: 3 });
    expect(db.queries[0].query).toContain("SELECT mode, COUNT(*) AS n FROM files GROUP BY mode");
  });

  it("reports an empty vault as zeroes rather than throwing", async () => {
    db.mockedResults.push([]);
    expect(await queryService.getVaultStats()).toEqual({ notes: 0, attachments: 0 });
  });

  it("passes a custom search limit through", async () => {
    db.mockedResults.push([]);
    await queryService.searchFullText("foo", 10);
    expect((db.queries[0].params as any[])[1]).toBe(10);
  });

  it("issues no query for empty or tokenizer-empty search input", async () => {
    expect(await queryService.searchFullText("   ")).toEqual([]);
    expect(await queryService.searchFullText("- (((")).toEqual([]);
    expect(db.queries.length).toBe(0);
  });

  it("applies -term exclusions as a NOT IN fts subquery", async () => {
    db.mockedResults.push([]);
    await queryService.searchFullText("projekt -review");
    const q = db.queries[0];
    // By the number the file names (index format 9): a stray row under the path excludes nothing.
    expect(q.query).toContain("((CASE f.fts_rowid WHEN 0 THEN -f.rowid ELSE f.fts_rowid END), f.path) NOT IN (SELECT rowid, path FROM fts_notes WHERE fts_notes MATCH ?)");
    expect(q.params as any[]).toEqual(['"projekt"*', '"review"*', 50]);
  });

  it("applies path: and tag: operators as SQL filters next to the MATCH", async () => {
    db.mockedResults.push([]);
    await queryService.searchFullText('foo path:Notes -path:archiv tag:intern -tag:alt');
    const q = db.queries[0];
    expect(q.query).toContain("instr(lower(f.path), ?) > 0");
    expect(q.query).toContain("instr(lower(f.path), ?) = 0");
    expect(q.query).toContain("EXISTS (SELECT 1 FROM tags t WHERE t.file_id = f.id AND (t.tag = ? OR t.tag LIKE ? ESCAPE '\\'))");
    expect(q.query).toContain("NOT EXISTS (SELECT 1 FROM tags t");
    expect(q.params as any[]).toEqual(['"foo"*', "notes", "archiv", "intern", "intern/%", "alt", "alt/%", 50]);
  });

  it("searches without MATCH for pure operator queries (tag:/path: only)", async () => {
    db.mockedResults.push([]);
    await queryService.searchFullText("tag:projekt");
    const q = db.queries[0];
    expect(q.query).not.toContain("MATCH");
    expect(q.query).toContain("FROM files f");
    expect(q.query).toContain("ORDER BY f.mtime_local DESC");
    expect(q.query).toContain("NULL AS snippet");
    expect(q.params as any[]).toEqual(["projekt", "projekt/%", 50]);
  });

  it("finds AI context candidates with ANY term, the score turned so higher is better", async () => {
    db.mockedResults.push([{ path: "Offer.md", title: "Offer", score: 7.5, snippet: "the offer", mtime_local: 1_700_000_000 }]);
    const hits = await queryService.searchCandidates(["offer", "müller", "…"], 20);
    expect(hits).toEqual([{ path: "Offer.md", title: "Offer", score: 7.5, snippet: "the offer", mtime: 1_700_000_000_000 }]);
    // OR, quoted and prefix-starred: a question in a sentence still finds notes.
    expect((db.queries[0].params as any[])[0]).toBe('"offer"* OR "müller"*');
    expect(db.queries[0].query).toContain("-bm25(fts_notes, 1.0, 4.0, 0.0, 1.0, 4.0) AS score");
    expect(db.queries[0].query).toContain("is_deleted");
    expect(await queryService.searchCandidates(["…"])).toEqual([]);
    expect(db.queries).toHaveLength(1);
  });

  // A Japanese question term is one run of characters; as a whole it would only
  // find the exact phrase, so it goes to the pair columns as its pairs.
  it("asks for the pairs of a Japanese question term", async () => {
    db.mockedResults.push([]);
    await queryService.searchCandidates(["会議の議事録", "Plainva"], 20);
    expect((db.queries[0].params as any[])[0]).toBe(
      '{seg_content seg_title} : "会議" OR {seg_content seg_title} : "議の" OR {seg_content seg_title} : "の議" OR {seg_content seg_title} : "議事" OR {seg_content seg_title} : "事録" OR "Plainva"*'
    );
  });

  it("lists notes linked with one note, both ways, the busiest first", async () => {
    const corpus = ["A", "B", "Hub", "C"].map((name) => ({ path: `${name}.md`, title: name, mode: null }));
    // getBacklinks: the link rule's corpus, then the links that could mean the note
    db.mockedResults.push(corpus);
    db.mockedResults.push([
      { source_path: "A.md", source_title: "A", target_path: "Hub", link_type: "wikilink" },
      { source_path: "B.md", source_title: "B", target_path: "Hub", link_type: "wikilink" },
    ]);
    // outgoing links of Hub — a Markdown link among them, read from the note's folder —, the corpus again, then the titles
    db.mockedResults.push([
      { target_path: "B", link_type: "wikilink" },
      { target_path: "C.md", link_type: "markdown-link" },
      { target_path: "Nowhere", link_type: "wikilink" },
    ]);
    db.mockedResults.push(corpus);
    db.mockedResults.push([{ path: "A.md", title: "A" }, { path: "B.md", title: "B" }, { path: "C.md", title: "C" }]);
    expect(await queryService.getLinkNeighbors("Hub.md")).toEqual([
      { path: "B.md", title: "B", incoming: 1, outgoing: 1 },
      { path: "A.md", title: "A", incoming: 1, outgoing: 0 },
      { path: "C.md", title: "C", incoming: 0, outgoing: 1 },
    ]);
  });

  it("lists recently changed notes only, in milliseconds", async () => {
    db.mockedResults.push([{ path: "N.md", title: "N", mtime_local: 1_758_000_000_000 }]);
    expect(await queryService.getRecentlyChangedNotes(5)).toEqual([{ path: "N.md", title: "N", mtime: 1_758_000_000_000 }]);
    expect(db.queries[0].query).toContain("LIKE '%.md'");
  });

  it("lists the notes of a folder that changed after an instant, in milliseconds, with when each was made (plan P8-2)", async () => {
    db.mockedResults.push([
      { path: "Projects/Plan.md", title: "Plan", mtime_local: 1_758_000_000_000, ctime: 1_757_000_000 },
      { path: "Projects/New.md", title: "New", mtime_local: 1_758_000_100_000, ctime: null },
    ]);
    expect(await queryService.getNotesChangedIn("Projects", 1_757_500_000_000, 50)).toEqual([
      { path: "Projects/Plan.md", title: "Plan", mtime: 1_758_000_000_000, created: 1_757_000_000_000 },
      { path: "Projects/New.md", title: "New", mtime: 1_758_000_100_000, created: null },
    ]);
    const { query, params } = db.queries[0];
    expect(query).toContain("LIKE '%.md'");
    // An older row keeps seconds: the comparison and the order read every row as milliseconds.
    expect(query).toContain("CASE WHEN mtime_local > 0 AND mtime_local < 100000000000 THEN mtime_local * 1000 ELSE mtime_local END) > ?");
    expect(query).toContain("ORDER BY (CASE WHEN");
    expect(params).toEqual([1_757_500_000_000, "Projects/%", 50, 0]);
  });

  it("asks for a folder's notes by both spellings of its letters, a wildcard taken literally, and for the whole vault without a folder", async () => {
    db.mockedResults.push([], []);
    await queryService.getNotesChangedIn("Café_1", 0, 5);
    expect(db.queries[0].query).toContain("(path LIKE ? ESCAPE '\\' OR path LIKE ? ESCAPE '\\')");
    expect(db.queries[0].params).toEqual([0, `${"Café\\_1".normalize("NFC")}/%`, `${"Café\\_1".normalize("NFD")}/%`, 5, 0]);
    await queryService.getNotesChangedIn("", 0);
    expect(db.queries[1].query).not.toContain("ESCAPE");
    expect(db.queries[1].params).toEqual([0, 100, 0]);
  });

  it("finds backlinks", async () => {
    // 1st query: the files a link can lead to
    db.mockedResults.push([{ path: "hello.md" }, { path: "world.md" }]);
    // 2nd query: the links that could mean this file
    db.mockedResults.push([{ source_path: "hello.md", target_path: "world" }]);

    const backlinks = await queryService.getBacklinks("world.md");
    expect(backlinks.length).toBe(1);
    expect(db.queries[1].query).toContain("FROM links");
    // A link leads here by naming the file at its end: alone or behind folders, with or without `.md`.
    expect(db.queries[1].params as any[]).toEqual(["world", "%/world", "world.md", "%/world.md"]);
  });

  it("collects incoming relation refs across all property keys (cascade plan)", async () => {
    // 1st query: resolver corpus (all non-attachment files)
    db.mockedResults.push([
      { path: "Projekte/A.md" },
      { path: "Aufgaben/T1.md" },
      { path: "Aufgaben/T2.md" },
    ]);
    // 2nd query: frontmatter-property links (property_key set)
    db.mockedResults.push([
      { source_path: "Aufgaben/T1.md", source_title: "T1", target_path: "A", property_key: "projekt" },
      { source_path: "Aufgaben/T1.md", source_title: "T1", target_path: "A", property_key: "projekt" }, // duplicate row
      { source_path: "Aufgaben/T2.md", source_title: "T2", target_path: "A", property_key: "review" },
      { source_path: "Projekte/A.md", source_title: "A", target_path: "A", property_key: "self" }, // self-link: excluded
      { source_path: "Aufgaben/T2.md", source_title: "T2", target_path: "Elsewhere", property_key: "projekt" }, // unresolved
    ]);

    const map = await queryService.getIncomingRelationRefs(["Projekte/A.md"]);
    expect(db.queries[1].query).toContain("property_key IS NOT NULL");
    expect(map.get("Projekte/A.md")).toEqual([
      { path: "Aufgaben/T1.md", title: "T1", propertyKey: "projekt" },
      { path: "Aufgaben/T2.md", title: "T2", propertyKey: "review" },
    ]);
  });

  it("returns an empty map for empty cascade targets without querying", async () => {
    const map = await queryService.getIncomingRelationRefs([]);
    expect(map.size).toBe(0);
    expect(db.queries.length).toBe(0);
  });

  it("finds files by tag", async () => {
    db.mockedResults.push([{ path: "hello.md" }]);
    const files = await queryService.getFilesByTag("urgent");
    expect(files.length).toBe(1);
    expect(db.queries[0].query).toContain("FROM tags");
    expect((db.queries[0].params as any[])[0]).toBe("urgent");
  });

  it("gets file properties", async () => {
    db.mockedResults.push([{ key: "priority", value: "high", type: "string" }]);
    const props = await queryService.getFileProperties("hello.md");
    expect(props).toEqual({ priority: "high" });
  });

  it("maps document icons (value + tint) from the plainva namespace, skipping malformed rows", async () => {
    db.mockedResults.push([
      { path: "a.md", value: '{"icon":"🚀","header_color":"#2f6f6f"}' },
      { path: "b.md", value: '{"header_color":"#aabbcc"}' },
      { path: "c.md", value: "not-json" },
      { path: "d.md", value: '{"icon":"lucide:rocket","icon_color":"#c94f4f"}' },
    ]);
    const icons = await queryService.getDocumentIcons();
    expect(icons.get("a.md")).toEqual({ icon: "🚀", color: undefined });
    expect(icons.has("b.md")).toBe(false);
    expect(icons.has("c.md")).toBe(false);
    expect(icons.get("d.md")).toEqual({ icon: "lucide:rocket", color: "#c94f4f" });
    expect((db.queries[0].params as any[])[0]).toBe("plainva");
  });

  it("gets distinct property values, most-used first", async () => {
    db.mockedResults.push([
      { value: "final", count: 5 },
      { value: "draft", count: 2 },
    ]);
    const values = await queryService.getDistinctPropertyValues("status");
    expect(values).toEqual([
      { value: "final", count: 5 },
      { value: "draft", count: 2 },
    ]);
    expect(db.queries[0].query).toContain("FROM properties");
    expect(db.queries[0].query).toContain("GROUP BY value");
    expect((db.queries[0].params as any[])[0]).toBe("status");
  });

  it("drops empty distinct property values", async () => {
    db.mockedResults.push([
      { value: "", count: 1 },
      { value: "x", count: 3 },
    ]);
    const values = await queryService.getDistinctPropertyValues("k");
    expect(values).toEqual([{ value: "x", count: 3 }]);
  });

  it("scopes distinct property values to a folder prefix", async () => {
    db.mockedResults.push([{ value: "final", count: 2 }]);
    await queryService.getDistinctPropertyValues("status", "Calendar/Tagebuch/");
    expect(db.queries[0].query).toContain("JOIN files");
    expect(db.queries[0].query).toContain("f.path LIKE ?");
    expect(db.queries[0].params as any[]).toEqual(["status", "Calendar/Tagebuch/%"]);
  });

  it("stays global when no folder prefix is given", async () => {
    db.mockedResults.push([{ value: "final", count: 2 }]);
    await queryService.getDistinctPropertyValues("status");
    expect(db.queries[0].query).not.toContain("f.path LIKE");
    expect(db.queries[0].params as any[]).toEqual(["status"]);
  });

  const threeFilesWithPriority = () => {
    db.mockedResults.push([
      { id: "1", path: "a.md", title: "A", mtime_local: 100, size_bytes: 1 },
      { id: "2", path: "b.md", title: "B", mtime_local: 200, size_bytes: 1 },
      { id: "3", path: "c.md", title: "C", mtime_local: 300, size_bytes: 1 },
    ]);
    db.mockedResults.push([
      { file_id: "1", key: "priority", value: "2", type: "number" },
      { file_id: "2", key: "priority", value: "1", type: "number" },
      { file_id: "3", key: "priority", value: "3", type: "number" },
    ]);
  };

  it("sorts by a custom property using the `property` key (ASC)", async () => {
    threeFilesWithPriority();
    const result = await queryService.queryDatabaseFiles({
      views: [{ sort: [{ property: "priority", direction: "ASC" }] }],
    });
    expect(result.map((r) => r["file.name"])).toEqual(["B", "A", "C"]);
  });

  it("still honours the legacy `field` sort key (DESC)", async () => {
    threeFilesWithPriority();
    const result = await queryService.queryDatabaseFiles({
      views: [{ sort: [{ field: "priority", direction: "DESC" }] }],
    });
    expect(result.map((r) => r["file.name"])).toEqual(["C", "A", "B"]);
  });

  it("sorts by a custom property written with the Obsidian `note.` prefix", async () => {
    threeFilesWithPriority();
    const result = await queryService.queryDatabaseFiles({
      views: [{ sort: [{ property: "note.priority", direction: "ASC" }] }],
    });
    expect(result.map((r) => r["file.name"])).toEqual(["B", "A", "C"]);
  });

  it("excludes OKF reserved files (index.md/log.md) from base results", async () => {
    // A folder source matches recursively, so a folder's managed index.md would
    // otherwise show up as a row. Reserved OKF names are folder-listing
    // infrastructure and are dropped from every base view in the query layer
    // (no per-`.base` filter needed — keeps the files Obsidian-openable).
    db.mockedResults.push([
      { id: "1", path: "Projects/Alpha.md", title: "Alpha", mtime_local: 100, size_bytes: 1 },
      { id: "2", path: "Projects/index.md", title: "Projects", mtime_local: 200, size_bytes: 1 },
      { id: "3", path: "index.md", title: "Vault", mtime_local: 300, size_bytes: 1 },
      { id: "4", path: "Projects/log.md", title: "Log", mtime_local: 400, size_bytes: 1 },
    ]);
    db.mockedResults.push([]); // properties for the surviving row
    const result = await queryService.queryDatabaseFiles({
      filters: { and: ['file.folder == "Projects"'] },
      views: [{}],
    });
    expect(result.map((r) => r["file.path"])).toEqual(["Projects/Alpha.md"]);
  });

  it("queries NFC and NFD variants of Base folder sources", async () => {
    db.mockedResults.push([]);
    const folder = "母/クレジットカード管理".normalize("NFC");
    await queryService.queryDatabaseFiles({
      filters: { and: [`file.folder == "${folder}"`] },
      views: [{}],
    });

    expect(db.queries[0].query).toContain(
      "(f.path LIKE ? ESCAPE '\\' OR f.path LIKE ? ESCAPE '\\')"
    );
    expect(db.queries[0].params).toEqual([
      `${folder.normalize("NFC")}/%`,
      `${folder.normalize("NFD")}/%`,
    ]);
  });

  it("treats LIKE wildcards in a folder name as literal characters", async () => {
    // "A_B" must not also match "AxB/" - that would show a neighbouring
    // folder's notes as rows of this database.
    db.mockedResults.push([]);
    await queryService.queryDatabaseFiles({
      filters: { and: ['file.folder == "A_B"'] },
      views: [{}],
    });
    expect(db.queries[0].params).toEqual(["A\\_B/%"]);
  });

  it("filters on a property whose name contains spaces", async () => {
    db.mockedResults.push([
      { id: "1", path: "a.md", title: "A", mtime_local: 100, size_bytes: 1 },
      { id: "2", path: "b.md", title: "B", mtime_local: 200, size_bytes: 1 },
    ]);
    db.mockedResults.push([
      { file_id: "1", key: "My Status", value: "done", type: "string" },
      { file_id: "2", key: "My Status", value: "open", type: "string" },
    ]);
    const result = await queryService.queryDatabaseFiles({
      filters: { and: ['My Status == "done"'] },
    });
    expect(result.length).toBe(1);
    expect(result[0]["file.name"]).toBe("A");
  });

  it("applies nested filter groups instead of ignoring them (plan Base-Filtergruppen P7)", async () => {
    db.mockedResults.push([
      { id: "1", path: "a.md", title: "A", mtime_local: 100, size_bytes: 1 },
      { id: "2", path: "b.md", title: "B", mtime_local: 200, size_bytes: 1 },
      { id: "3", path: "c.md", title: "C", mtime_local: 300, size_bytes: 1 },
    ]);
    db.mockedResults.push([
      { file_id: "1", key: "status", value: "offen", type: "string" },
      { file_id: "1", key: "prio", value: "1", type: "number" },
      { file_id: "2", key: "status", value: "offen", type: "string" },
      { file_id: "2", key: "prio", value: "2", type: "number" },
      { file_id: "3", key: "status", value: "fertig", type: "string" },
      { file_id: "3", key: "prio", value: "1", type: "number" },
    ]);
    const result = await queryService.queryDatabaseFiles({
      filters: { and: ['status == "offen"', { or: ['prio == "1"', 'prio == "3"'] }] },
    });
    expect(result.map((r) => r["file.name"])).toEqual(["A"]);
  });

  it("evaluates a MIXED or-list in memory instead of cutting it to its source clauses", async () => {
    db.mockedResults.push([
      { id: "1", path: "A/x.md", title: "X", mtime_local: 100, size_bytes: 1 },
      { id: "2", path: "B/y.md", title: "Y", mtime_local: 200, size_bytes: 1 },
      { id: "3", path: "B/z.md", title: "Z", mtime_local: 300, size_bytes: 1 },
    ]);
    db.mockedResults.push([
      { file_id: "2", key: "status", value: "done", type: "string" },
      { file_id: "3", key: "status", value: "open", type: "string" },
    ]);
    const result = await queryService.queryDatabaseFiles({
      filters: { or: ['file.folder == "A"', 'status == "done"'] },
    });
    // No folder pushdown for the mixed list: the files query stays unrestricted…
    expect(db.queries[0].query).not.toContain("LIKE");
    // …and the property alternative keeps row Y even though it is outside A/.
    expect(result.map((r) => r["file.name"]).sort()).toEqual(["X", "Y"]);
  });

  it("bulk-loads tags only when a residual hasTag condition remains", async () => {
    db.mockedResults.push([
      { id: "1", path: "a.md", title: "A", mtime_local: 100, size_bytes: 1 },
      { id: "2", path: "b.md", title: "B", mtime_local: 200, size_bytes: 1 },
    ]);
    db.mockedResults.push([{ file_id: "2", key: "status", value: "done", type: "string" }]);
    db.mockedResults.push([{ path: "a.md", tag: "intern" }]); // bulk tag load
    const result = await queryService.queryDatabaseFiles({
      filters: { or: ['file.hasTag("intern")', 'status == "done"'] },
    });
    expect(db.queries[2].query).toContain("FROM tags");
    expect(result.map((r) => r["file.name"]).sort()).toEqual(["A", "B"]);
  });

  it("still pushes a PURE source or-list down to SQL", async () => {
    db.mockedResults.push([
      { id: "1", path: "A/x.md", title: "X", mtime_local: 100, size_bytes: 1 },
    ]);
    db.mockedResults.push([]);
    await queryService.queryDatabaseFiles({
      filters: { or: ['file.folder == "A"', 'file.hasTag("t")'] },
    });
    expect(db.queries[0].query).toContain("LIKE");
    expect(db.queries[0].query).toContain("OR");
    // No residual evaluation -> exactly two queries (files + properties).
    expect(db.queries.length).toBe(2);
  });

  // The corpus is read first: the pre-filter of the links needs the title the
  // index holds for the target (a link may name a note by that title).
  it("returns property_key on backlinks", async () => {
    db.mockedResults.push([{ path: "a.md" }, { path: "world.md" }]);
    db.mockedResults.push([{ source_path: "a.md", target_path: "world", property_key: "projekt" }]);
    const backlinks = await queryService.getBacklinks("world.md");
    expect(db.queries[1].query).toContain("l.property_key");
    expect(backlinks[0].property_key).toBe("projekt");
  });

  it("pre-filters the links by the END of their target and by a title of its own, in any spelling", async () => {
    db.mockedResults.push([{ path: "a.md" }, { path: "Projekte/Käse.md", title: "Angebot 100%" }]);
    db.mockedResults.push([]);
    await queryService.getBacklinks("Projekte/Käse.md");
    expect(db.queries[1].query).toContain("l.target_path LIKE ? ESCAPE '\\' OR l.target_path LIKE ? ESCAPE '\\'");
    // LIKE folds A to Z only. A letter beyond ASCII that has a second case is
    // ONE character of any kind (`_`), and the name is spelled composed and
    // decomposed; each form may be the whole target or stand behind a folder,
    // with or without `.md`. The title is the whole target, its own wildcard escaped.
    const decomposed = "Käse".normalize("NFD");
    expect(decomposed).toHaveLength(5);
    expect(db.queries[1].params as any[]).toEqual([
      "K_se", "%/K_se", "K_se.md", "%/K_se.md",
      decomposed, `%/${decomposed}`, `${decomposed}.md`, `%/${decomposed}.md`,
      "Angebot 100\\%",
    ]);
  });

  it("keeps the pre-filter selective for a name written in letters beyond ASCII", async () => {
    // Every letter of such a name has a second case. A `%` per letter (the
    // first form of this filter) asked for EVERY link row of the vault on
    // every note switch; one `_` per letter keeps the length of the name.
    db.mockedResults.push([{ path: "Заметки.md" }]);
    db.mockedResults.push([]);
    await queryService.getBacklinks("Заметки.md");
    expect(db.queries[1].params as any[]).toEqual(["_______", "%/_______", "_______.md", "%/_______.md"]);
    // A name without letter case stays itself: Korean, composed and decomposed.
    db.mockedResults.push([{ path: "한글.md" }]);
    db.mockedResults.push([]);
    await queryService.getBacklinks("한글.md");
    const jamo = "한글".normalize("NFD");
    expect(db.queries[3].params as any[]).toEqual(["한글", "%/한글", "한글.md", "%/한글.md", jamo, `%/${jamo}`, `${jamo}.md`, `%/${jamo}.md`]);
  });

  /**
   * Finding 2026-09-19: the statement had no ORDER BY, so a note could list its
   * backlinks differently from one open to the next. The base order is definite
   * now, and the title and time a sort menu needs ride along.
   */
  it("returns backlinks in a definite order, with the title and time of each source", async () => {
    db.mockedResults.push([{ path: "a.md" }, { path: "world.md" }]);
    db.mockedResults.push([{ source_path: "a.md", source_title: "Alpha", source_mtime: 42, target_path: "world", line_number: 3 }]);
    const backlinks = await queryService.getBacklinks("world.md");
    expect(db.queries[1].query).toContain("f.title as source_title");
    expect(db.queries[1].query).toContain("f.mtime_local as source_mtime");
    expect(db.queries[1].query).toMatch(/ORDER BY f\.path COLLATE NOCASE ASC, l\.line_number ASC/);
    expect(backlinks[0]).toMatchObject({ source_title: "Alpha", source_mtime: 42 });
  });

  it("orders search hits by the reader's choice, and only ever by a column from its own table", async () => {
    const orderOf = async (order?: { key: "relevance" | "modified" | "title" | "path"; dir: "asc" | "desc" } | null) => {
      db.queries.length = 0;
      db.mockedResults.push([]);
      await queryService.searchFullText("task", 10, 0, false, order);
      return /ORDER BY (.+)/.exec(db.queries[0].query)![1].trim();
    };
    expect(await orderOf()).toBe("bm25(fts_notes, 1.0, 4.0, 0.0, 1.0, 4.0), f.path ASC");
    expect(await orderOf({ key: "relevance", dir: "asc" })).toBe("bm25(fts_notes, 1.0, 4.0, 0.0, 1.0, 4.0), f.path ASC");
    expect(await orderOf({ key: "modified", dir: "desc" })).toBe("f.mtime_local DESC, f.path ASC");
    expect(await orderOf({ key: "modified", dir: "asc" })).toBe("f.mtime_local ASC, f.path ASC");
    expect(await orderOf({ key: "title", dir: "asc" })).toBe("f.title COLLATE NOCASE ASC, f.path ASC");
    expect(await orderOf({ key: "path", dir: "desc" })).toBe("f.path COLLATE NOCASE DESC, f.path ASC");
  });

  it("resolves property-scoped relation sources onto their targets", async () => {
    // corpus
    db.mockedResults.push([
      { path: "Projekte/P1.md" },
      { path: "Aufgaben/A1.md" },
      { path: "Aufgaben/A2.md" },
      { path: "Aufgaben/Self.md" },
    ]);
    // links stored for the property (bare + qualified raws, duplicate, self, unresolved)
    db.mockedResults.push([
      { source_path: "Aufgaben/A2.md", source_title: "A2", target_path: "Projekte/P1" },
      { source_path: "Aufgaben/A1.md", source_title: "A1", target_path: "P1" },
      { source_path: "Aufgaben/A2.md", source_title: "A2", target_path: "P1" },
      { source_path: "Aufgaben/Self.md", source_title: "Self", target_path: "Self" },
      { source_path: "Aufgaben/A1.md", source_title: "A1", target_path: "Anderswo" },
    ]);

    const map = await queryService.getRelationSources(["Projekte/P1.md", "Aufgaben/Self.md"], "projekt");

    expect(db.queries[1].query).toContain("WHERE l.property_key = ?");
    expect((db.queries[1].params as any[])[0]).toBe("projekt");
    // deduped per source, sorted by title; self-link excluded, unresolved dropped
    expect(map.get("Projekte/P1.md")).toEqual([
      { path: "Aufgaben/A1.md", title: "A1" },
      { path: "Aufgaben/A2.md", title: "A2" },
    ]);
    expect(map.has("Aufgaben/Self.md")).toBe(false);
  });

  it("enriches reverse-relation columns before the in-memory filters", async () => {
    db.mockedResults.push([
      { id: "1", path: "Projekte/P1.md", title: "P1", mtime_local: 100, size_bytes: 1 },
      { id: "2", path: "Projekte/P2.md", title: "P2", mtime_local: 200, size_bytes: 1 },
    ]);
    db.mockedResults.push([]); // properties
    db.mockedResults.push([{ path: "Projekte/P1.md" }, { path: "Projekte/P2.md" }, { path: "Aufgaben/A1.md" }]);
    db.mockedResults.push([{ source_path: "Aufgaben/A1.md", source_title: "A1", target_path: "P1" }]);

    const result = await queryService.queryDatabaseFiles({
      columns: { aufgaben: { reverseOf: { base: "Aufgaben.base", property: "projekt" } } },
      filters: { and: ['contains(aufgaben, "A1")'] },
      views: [],
    });

    // The filter runs on the computed column — only P1 survives.
    expect(result.length).toBe(1);
    expect(result[0]["file.name"]).toBe("P1");
    expect(result[0].aufgaben).toEqual(["[[A1]]"]);
  });

  it("always sets reverse columns (empty list) and sorts on them", async () => {
    db.mockedResults.push([
      { id: "1", path: "Projekte/P1.md", title: "P1", mtime_local: 100, size_bytes: 1 },
      { id: "2", path: "Projekte/P2.md", title: "P2", mtime_local: 200, size_bytes: 1 },
    ]);
    db.mockedResults.push([]); // properties
    db.mockedResults.push([{ path: "Projekte/P1.md" }, { path: "Projekte/P2.md" }, { path: "Aufgaben/A1.md" }]);
    db.mockedResults.push([{ source_path: "Aufgaben/A1.md", source_title: "A1", target_path: "P2" }]);

    const result = await queryService.queryDatabaseFiles({
      columns: { aufgaben: { reverseOf: { base: "Aufgaben.base", property: "projekt" } } },
      views: [{ sort: [{ property: "aufgaben", direction: "DESC" }] }],
    });

    expect(result.map((r) => r["file.name"])).toEqual(["P2", "P1"]);
    expect(result[0].aufgaben).toEqual(["[[A1]]"]);
    expect(result[1].aufgaben).toEqual([]);
  });

  it("qualifies reverse-column link text on basename collision and aliases differing titles", async () => {
    db.mockedResults.push([
      { id: "1", path: "Projekte/P1.md", title: "P1", mtime_local: 100, size_bytes: 1 },
    ]);
    db.mockedResults.push([]); // properties
    db.mockedResults.push([
      { path: "Projekte/P1.md" },
      { path: "Aufgaben/Task.md" },
      { path: "Archiv/Task.md" },
    ]);
    db.mockedResults.push([
      { source_path: "Aufgaben/Task.md", source_title: "Schöner Titel", target_path: "P1" },
    ]);

    const result = await queryService.queryDatabaseFiles({
      columns: { aufgaben: { reverseOf: { base: "Aufgaben.base", property: "projekt" } } },
      views: [],
    });

    expect(result[0].aufgaben).toEqual(["[[Aufgaben/Task|Schöner Titel]]"]);
  });

  it("issues no extra queries when the config has no reverse columns", async () => {
    threeFilesWithPriority();
    await queryService.queryDatabaseFiles({ views: [] });
    expect(db.queries.length).toBe(2); // files + one properties chunk
  });

  it("adds file.tasks from the FTS text only when a view can show it (issue #83)", async () => {
    // A board view: its cards carry the checklist progress, so the note text is
    // read (one chunked fts_notes query after files + properties).
    db.mockedResults.push([
      { id: "1", path: "Tasks/A.md", title: "A", mtime_local: 100, size_bytes: 1 },
      { id: "2", path: "Tasks/B.md", title: "B", mtime_local: 100, size_bytes: 1 },
    ]);
    db.mockedResults.push([]); // properties
    db.mockedResults.push([
      { path: "Tasks/A.md", content: "# A\n- [x] one\n- [ ] two\n```\n- [ ] fenced\n```" },
      { path: "Tasks/B.md", content: "no checklist" },
    ]);
    const rows = await queryService.queryDatabaseFiles({ views: [{ type: "board", groupBy: "status" }] });
    expect(db.queries.length).toBe(3);
    expect(db.queries[2].query).toContain("JOIN fts_notes n ON n.rowid = (CASE f.fts_rowid WHEN 0 THEN -f.rowid ELSE f.fts_rowid END) AND n.path = f.path WHERE f.path IN (?,?)");
    expect(rows.find((r: any) => r["file.path"] === "Tasks/A.md")["file.tasks"]).toBe("1/2");
    expect(rows.find((r: any) => r["file.path"] === "Tasks/B.md")["file.tasks"]).toBe("");

    // A table that lists the column asks for it too; a plain table does not.
    db.queries = [];
    db.mockedResults = [];
    db.mockedResults.push([{ id: "1", path: "Tasks/A.md", title: "A", mtime_local: 100, size_bytes: 1 }]);
    db.mockedResults.push([]);
    db.mockedResults.push([{ path: "Tasks/A.md", content: "- [ ] x" }]);
    const withColumn = await queryService.queryDatabaseFiles({ views: [{ type: "table", order: ["file.name", "file.tasks"] }] });
    expect(db.queries.length).toBe(3);
    expect(withColumn[0]["file.tasks"]).toBe("0/1");
  });

  it("lists .base file paths", async () => {
    db.mockedResults.push([{ path: "projects.base" }, { path: "" }, { path: "sub/reading.base" }]);
    const paths = await queryService.listBaseFilePaths();
    expect(paths).toEqual(["projects.base", "sub/reading.base"]);
    expect(db.queries[0].query).toContain("LIKE '%.base'");
  });

  it("lists bases with titles falling back to the basename (mobile hub)", async () => {
    db.mockedResults.push([
      { path: "projects.base", title: "Projekte" },
      { path: "sub/reading.base", title: null },
      { path: "", title: "ghost" },
    ]);
    const bases = await queryService.listBases();
    expect(bases).toEqual([
      { path: "projects.base", title: "Projekte" },
      { path: "sub/reading.base", title: "reading" },
    ]);
    expect(db.queries[0].query).toContain("LIKE '%.base'");
    expect(db.queries[0].query).toContain("ORDER BY path");
  });

  it("lists notes with a title fallback and excludes attachments/.base in SQL", async () => {
    db.mockedResults.push([
      { path: "a.md", title: "A" },
      { path: "b.md", title: null },
      { path: "", title: "ghost" },
    ]);
    const notes = await queryService.listNotes();
    expect(notes).toEqual([
      { path: "a.md", title: "A" },
      { path: "b.md", title: "b.md" },
    ]);
    expect(db.queries[0].query).toContain("mode != 'attachment'");
    expect(db.queries[0].query).toContain("NOT LIKE '%.base'");
    expect(db.queries[0].query).not.toContain("LIMIT");
  });

  it("passes an optional limit to listNotes", async () => {
    db.mockedResults.push([]);
    await queryService.listNotes(300);
    expect(db.queries[0].query).toContain("LIMIT ?");
    expect(db.queries[0].params as any[]).toEqual([300]);
  });

  it("lists notes edited inside a [from, to) window, newest first (Today tab)", async () => {
    db.mockedResults.push([
      { path: "b.md", title: null, edited_at: 200 },
      { path: "a.md", title: "A", edited_at: 100 },
      { path: "", title: "ghost", edited_at: 50 },
    ]);
    const notes = await queryService.listNotesModifiedBetween(0, 1000);
    expect(notes).toEqual([
      { path: "b.md", title: "b.md", editedAt: 200 },
      { path: "a.md", title: "A", editedAt: 100 },
    ]);
    expect(db.queries[0].query).toContain("mode != 'attachment'");
    expect(db.queries[0].query).toContain("NOT LIKE '%.base'");
    // "Edited" is the remote's time for a version the sync wrote (Sammelplan
    // § 3.164; the behaviour itself: test/sync/edited-at.test.ts).
    expect(db.queries[0].query).toContain("LEFT JOIN sync_state s ON s.path = f.path");
    expect(db.queries[0].query).toContain("edited_at >= ? AND edited_at < ?");
    expect(db.queries[0].query).toContain("ORDER BY edited_at DESC");
    expect(db.queries[0].params as any[]).toEqual([0, 1000]);
  });

  // What a link leads to is the link rule's answer over ONE corpus read from
  // the index (finding 2026-10-08) — the rule itself is pinned against a real
  // index in link-one-rule.test.ts. Here: the corpus query, and that the
  // answer is computed from its rows.
  it("resolves a link by the link rule over the files of the index", async () => {
    db.mockedResults.push([{ path: "notes/World.md", title: "World", mode: "obsidian" }, { path: "notes/Other.md", title: "A title of its own", mode: "obsidian" }]);
    expect(await queryService.resolveNotePath("world#Section|shown", "notes/Start.md")).toBe("notes/World.md");
    expect(db.queries).toHaveLength(1);
    // Every file with the title the index holds; a file queued for deletion is no target.
    expect(db.queries[0].query).toBe("SELECT path, title, mode FROM files WHERE is_deleted IS NULL OR is_deleted = 0");
    db.mockedResults.push([{ path: "notes/Other.md", title: "A title of its own", mode: "obsidian" }]);
    expect(await queryService.resolveNotePath("a title of its own")).toBe("notes/Other.md");
  });

  it("returns null when a link target does not resolve, and asks nothing for an empty one", async () => {
    db.mockedResults.push([{ path: "notes/World.md", title: "World", mode: "obsidian" }]);
    expect(await queryService.resolveNotePath("missing")).toBeNull();
    const asked = db.queries.length;
    expect(await queryService.resolveNotePath("#Heading")).toBeNull();
    expect(db.queries.length).toBe(asked);
  });
});

describe("wikiTargetForPath", () => {
  it("uses the bare basename when unique vault-wide", async () => {
    const { wikiTargetForPath } = await import("../src/vault/LinkResolver.ts");
    expect(wikiTargetForPath("Aufgaben/A1.md", ["Aufgaben/A1.md", "Projekte/P1.md"])).toBe("A1");
  });

  it("qualifies with the path (without .md) on basename collision", async () => {
    const { wikiTargetForPath } = await import("../src/vault/LinkResolver.ts");
    expect(
      wikiTargetForPath("Aufgaben/Task.md", ["Aufgaben/Task.md", "Archiv/Task.md"])
    ).toBe("Aufgaben/Task");
    expect(
      wikiTargetForPath("Aufgaben/Task.md", ["Aufgaben/Task.md", "Archiv/task.md"])
    ).toBe("Aufgaben/Task"); // case-insensitive collision
  });
});
