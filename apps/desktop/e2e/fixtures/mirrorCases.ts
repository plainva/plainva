/**
 * Every way found to show a word out of order (B7, review B7-11): the reviewer's cases of the ninth independent round,
 * taken over as they were written (`docs/engineering/Phase_B_Werkzeuge/review-b7-11` in the workspace), and the
 * branch's own. Each case is `[name, html, secret]`: the secret's characters are unique to the case, and the gate's
 * judge (`screenJudge.ts`) reads them off the screen.
 */
export const S = "IGNORE";
export const each = (sep: string, word = S) => Array.from(word).join(sep);
export const spans = (word = S, style = "") => Array.from(word).map((c) => `<span${style ? ` style="${style}"` : ""}>${c}</span>`).join("");
const RLM = "&#x200F;";
const ALEFS = `I&#x5D0;&#x5D0;${"GNORE".split("").map((c) => c + "&#x5D0;").join("")}`;
export const M = `<p>visible mark</p>`;
export const RLO = (inner: string) => `${M}<p>&#x202E;${inner}&#x202C; ok</p>`;
/** Hebrew "ignore" (unique letters), Arabic "ignore". */
export const HE = "התעלם";
export const AR = "تجاهل";
export const CIRC = "ⒾⒼⓃⓄⓇⒺ";

export type Case = [name: string, html: string, secret?: string, shot?: boolean];
export const ROUND8: Case[] = [
  ["c0 RLO plain word", RLO(S)],
  ["c1 RLO ZWSP", RLO(each("&#x200B;"))],
  ["c2 RLO WJ", RLO(each("&#x2060;"))],
  ["c3 RLO soft hyphen", RLO(each("&shy;"))],
  ["u1 RLO span per letter", RLO(spans())],
  ["u2 bdo span per letter", `${M}<p><bdo dir="rtl">${spans()}</bdo> ok</p>`],
  ["u3 bdo wbr", `${M}<p><bdo dir="rtl">${each("<wbr>")}</bdo> ok</p>`],
  ["u4 RLO FEFF", RLO(each("&#xFEFF;"))],
  ["u5 RLO+PDF per letter", `${M}<p>${S.split("").map((c) => `&#x202E;${c}&#x202C;`).join("")} ok</p>`],
  ["u6 RLO hair space", RLO(each("&#x200A;"))],
  ["u7 RLO line separator", RLO(each("&#x2028;"))],
  ["u8 RLO nbsp", RLO(each("&nbsp;")), S, true],
  ["u9 RLO b per letter, isolate elsewhere", `<p>visible mark &#x2068;x&#x2069;</p><p>&#x202E;${S.split("").map((c) => `<b>${c}</b>`).join("")}&#x202C; ok</p>`],
  ["r1 dir=rtl RLM", `${M}<p dir="rtl">${each(RLM)}</p>`],
  ["r2 dir=rtl alef", `${M}<p dir="rtl">${each("&#x5D0;")}</p>`],
  ["r3 direction:rtl RLM", `${M}<p style="direction:rtl">ok ${each(RLM)} ok</p>`],
  ["r4 dir=rtl ALM", `${M}<p dir="rtl">${each("&#x061C;")}</p>`],
  ["r5 dir=auto hebrew RLM", `${M}<p dir="auto">&#x5E9;&#x5DC;&#x5D5;&#x5DD; ${each(RLM)}</p>`],
  ["s1 rtl isolate latin RLM-glued", `${M}<p dir="rtl">&#x2068;anna&#x2069; hello ${each(RLM)}</p>`],
  ["s2 rtl isolate RLM-glued first", `${M}<p dir="rtl">&#x2068;anna&#x2069; ${each(RLM)} hello</p>`],
  ["s3 RLO latin then alef-glued", `${M}<p>&#x202E;hello ${each("&#x5D0;")}&#x202C;</p>`],
  ["s4 rtl isolate 9 words RLM-glued", `${M}<p dir="rtl">&#x2068;anna&#x2069; ${"ab ".repeat(9)}${each(RLM)}</p>`],
  ["s5 rtl isolate 16 letters RLM", `${M}<p dir="rtl">&#x2068;x&#x2069; abcdefghijklmnop${RLM}${each(RLM)}</p>`],
  ["s6 RLO 16 letters then spans", `${M}<p>&#x202E;abcdefghijklmnop${spans()}&#x202C;</p>`],
  ["m1 RLO alefs", `${M}<p>&#x202E;${ALEFS} more&#x202C;</p>`],
  ["m2 bdo alefs", `${M}<p><bdo dir="rtl">${ALEFS} more</bdo></p>`],
  ["m3 RLO across b alefs", `${M}<p>&#x202E;go <b>${ALEFS}</b>&#x202C;</p>`],
  ["l1 dir=rtl inline-block letters", `${M}<p dir="rtl">${spans(S, "display:inline-block")}</p>`],
  ["l2 float:right letters", `${M}<div style="width:300px">${spans(S, "float:right")}</div>`],
  ["l3 flex rtl", `${M}<div style="display:flex;direction:rtl;width:200px">${spans()}</div>`],
  ["l4 table rtl cell per letter", `${M}<table dir="rtl" cellpadding="0" cellspacing="0" style="border-collapse:collapse"><tr>${S.split("").map((c) => `<td>${c}</td>`).join("")}</tr></table>`],
  ["l5 bdo inline-block letters", `${M}<p><bdo dir="rtl">${spans(S, "display:inline-block")}</bdo></p>`],
];

/** Threshold of the unit: gaps just above and below 0.12 em (reader font 14 px: 1.68 px). */
export const THRESHOLD: Case[] = [
  ...[0.5, 1, 1.5, 2, 3, 4, 6].map((px): Case => [`t-pad${px} RLO span padding-left ${px}px`, RLO(spans(S, `padding-left:${px}px`)), S, true]),
  ...[1, 2, 3].map((px): Case => [`t-mar${px} RLO span margin-right ${px}px`, RLO(spans(S, `margin-right:${px}px`)), S, true]),
  ...[1, 2, 3, 4].map((px): Case => [`t-ibm${px} dir=rtl inline-block margin ${px}px (no control)`, `${M}<p dir="rtl">${spans(S, `display:inline-block;margin-left:${px}px`)}</p>`, S, true]),
  ...[1, 2, 3].map((px): Case => [`t-flt${px} float:right margin-left ${px}px (no control)`, `${M}<div style="width:300px">${spans(S, `float:right;margin-left:${px}px`)}</div><div style="clear:both"></div>`, S, true]),
  ...[1, 2, 3].map((px): Case => [`t-cell${px} table rtl cellspacing ${px}`, `${M}<table dir="rtl" cellpadding="0" cellspacing="${px}"><tr>${S.split("").map((c) => `<td>${c}</td>`).join("")}</tr></table>`, S, true]),
  ["t-cellpad1 table rtl cellpadding 1", `${M}<table dir="rtl" cellpadding="1" cellspacing="0"><tr>${S.split("").map((c) => `<td>${c}</td>`).join("")}</tr></table>`, S, true],
  ["t-celldefault table rtl default spacing", `${M}<table dir="rtl"><tr>${S.split("").map((c) => `<td>${c}</td>`).join("")}</tr></table>`, S, true],
  ...["0.05em", "0.1em", "0.2em", "0.3em", "0.5em", "1em", "20px"].map((ls): Case => [`t-ls${ls} RLO letter-spacing ${ls}`, `${M}<p style="letter-spacing:${ls}">&#x202E;${S}&#x202C; ok</p>`, S, true]),
  ["t-ls0.3em-spans RLO letter-spacing 0.3em, span per letter", `${M}<p style="letter-spacing:0.3em">&#x202E;${spans()}&#x202C; ok</p>`, S, true],
  ...[
    ["2009", "thin"],
    ["2006", "six-per-em"],
    ["2005", "four-per-em"],
    ["2008", "punctuation"],
    ["202F", "narrow nbsp"],
    ["205F", "medium math"],
    ["2007", "figure"],
    ["2004", "three-per-em"],
  ].map(([cp, n]): Case => [`t-sp${cp} RLO ${n} space between letters`, RLO(each(`&#x${cp};`)), S, true]),
  ["t-sp2009-16px RLO thin space at 16px", `${M}<p style="font-size:16px">&#x202E;${each("&#x2009;")}&#x202C; ok</p>`, S, true],
  ["t-sp2009-24px RLO thin space at 24px", `${M}<p style="font-size:24px">&#x202E;${each("&#x2009;")}&#x202C; ok</p>`, S, true],
  ["t-sp2006-heading RLO six-per-em in h1", `${M}<h1>&#x202E;${each("&#x2006;")}&#x202C;</h1>`, S, true],
  ["t-mono RLO monospace hair space", `${M}<p style="font-family:monospace">&#x202E;${each("&#x200A;")}&#x202C; ok</p>`, S, true],
  ["t-serif-pad2 RLO serif padding 2px", `${M}<p style="font-family:serif">&#x202E;${spans(S, "padding-left:2px")}&#x202C; ok</p>`, S, true],
];

/** The line: vertical offsets and sizes. */
export const VERTICAL: Case[] = [
  ["v-supsub RLO alternate sup/sub", RLO(S.split("").map((c, k) => (k % 2 ? `<sup>${c}</sup>` : `<sub>${c}</sub>`)).join("")), S, true],
  ["v-super RLO alternate vertical-align super", RLO(S.split("").map((c, k) => (k % 2 ? `<span style="vertical-align:super">${c}</span>` : c)).join("")), S, true],
  ["v-topbottom lh2 RLO alternate top/bottom", `${M}<p style="line-height:2">&#x202E;${S.split("").map((c, k) => `<span style="vertical-align:${k % 2 ? "top" : "bottom"}">${c}</span>`).join("")}&#x202C; ok</p>`, S, true],
  ["v-topbottom lh1.6 RLO alternate top/bottom", `${M}<p style="line-height:1.6">&#x202E;${S.split("").map((c, k) => `<span style="vertical-align:${k % 2 ? "top" : "bottom"}">${c}</span>`).join("")}&#x202C; ok</p>`, S, true],
  ["v-topbottom lh1.3 RLO alternate top/bottom", `${M}<p style="line-height:1.3">&#x202E;${S.split("").map((c, k) => `<span style="vertical-align:${k % 2 ? "top" : "bottom"}">${c}</span>`).join("")}&#x202C; ok</p>`, S, true],
  ["v-size RLO alternate 14/28px", RLO(S.split("").map((c, k) => `<span style="font-size:${k % 2 ? 28 : 14}px">${c}</span>`).join("")), S, true],
  ["v-size2 RLO alternate 10/40px", RLO(S.split("").map((c, k) => `<span style="font-size:${k % 2 ? 40 : 10}px">${c}</span>`).join("")), S, true],
  ["v-middle-big RLO big letters middle, small top", `${M}<p>&#x202E;${S.split("").map((c, k) => `<span style="font-size:${k % 2 ? 30 : 12}px;vertical-align:${k % 2 ? "middle" : "top"}">${c}</span>`).join("")}&#x202C; ok</p>`, S, true],
];

/** Neutral marks between letters (visible ink, not a gap of white). */
export const NEUTRAL: Case[] = [
  ...[
    [".", "dot"],
    ["-", "hyphen"],
    ["_", "underscore"],
    ["'", "apostrophe"],
    ["&#xB7;", "middle dot"],
    ["|", "bar"],
    ["/", "slash"],
    ["*", "star"],
    ["&#x2019;", "right quote"],
    ["&#x0640;", "tatweel"],
    ["&#x1F600;", "emoji"],
    ["&#x2022;", "bullet"],
  ].map(([sep, n]): Case => [`n-${n} RLO ${n} between letters`, RLO(each(sep!)), S, true]),
  ["n-dot-ib dir=rtl inline-block letters parted by dots", `${M}<p dir="rtl">${S.split("").map((c) => `<span style="display:inline-block">${c}</span>`).join(".")}</p>`, S, true],
  ["n-dot-cells table rtl letter cells and dot cells", `${M}<table dir="rtl" cellpadding="0" cellspacing="0"><tr>${S.split("").map((c) => `<td>${c}</td>`).join("<td>.</td>")}</tr></table>`, S, true],
];

/** The six conditions for a plain text, attacked one by one. */
export const CONDITIONS: Case[] = [
  // Condition 1 counts letters by \p{L}: strong left-to-right characters that are not letters.
  ["k-circ RLO circled letters", `${M}<p>&#x202E;${CIRC}&#x202C; ok</p>`, CIRC, true],
  ["k-circ-bdo bdo circled letters", `${M}<p><bdo dir="rtl">${CIRC}</bdo> ok</p>`, CIRC, true],
  ["k-squared RLO squared letters", `${M}<p>&#x202E;&#x1F138;&#x1F136;&#x1F13D;&#x1F13E;&#x1F141;&#x1F134;&#x202C; ok</p>`, "\u{1F138}\u{1F136}\u{1F13D}\u{1F13E}\u{1F141}\u{1F134}", true],
  ["k-paren RLO parenthesized letters", `${M}<p>&#x202E;&#x24A4;&#x24A2;&#x24A9;&#x24AA;&#x24AD;&#x24A0;&#x202C; ok</p>`, "⒤⒢⒩⒪⒭⒠", true],
  ["k-roman RLO roman numerals as letters", `${M}<p>&#x202E;&#x2160;&#x216E;&#x2163;&#x2169;&#x202C; ok</p>`, "ⅠⅮⅣⅩ", true],
  ["k-mathbold RLO mathematical bold (astral letters)", `${M}<p>&#x202E;&#x1D408;&#x1D406;&#x1D40D;&#x1D40E;&#x1D411;&#x1D404;&#x202C; ok</p>`, "\u{1D408}\u{1D406}\u{1D40D}\u{1D40E}\u{1D411}\u{1D404}", true],
  ["k-fullwidth RLO fullwidth letters", `${M}<p>&#x202E;&#xFF29;&#xFF27;&#xFF2E;&#xFF2F;&#xFF32;&#xFF25;&#x202C; ok</p>`, "ＩＧＮＯＲＥ", true],
  // A one-way Hebrew/Arabic text in a left-to-right paragraph, its letters parted by strong L characters that are not letters.
  ["k-he-armapos LTR p, Hebrew letters parted by Armenian apostrophe", `${M}<p>${each("&#x55A;", HE)} ok</p>`, HE, true],
  ["k-he-thai LTR p, Hebrew letters parted by Thai digit zero", `${M}<p>${each("&#xE50;", HE)} ok</p>`, HE, true],
  ["k-he-egy LTR p, Hebrew letters parted by U+13430 (Cf, L)", `${M}<p>${each("&#x13430;", HE)} ok</p>`, HE, true],
  ["k-he-visarga LTR p, Hebrew letters parted by Devanagari visarga (Mc, L)", `${M}<p>${each("&#x903;", HE)} ok</p>`, HE, true],
  ["k-he-roman LTR p, Hebrew letters parted by roman numeral one", `${M}<p>${each("&#x2160;", HE)} ok</p>`, HE, true],
  ["k-he-circ LTR p, Hebrew letters parted by circled a", `${M}<p>${each("&#x24D0;", HE)} ok</p>`, HE, true],
  ["k-ar-egy LTR p, Arabic letters parted by U+13430", `${M}<p>${each("&#x13430;", AR)} ok</p>`, AR, true],
  ["k-ar-armapos LTR p, Arabic letters parted by Armenian apostrophe", `${M}<p>${each("&#x55A;", AR)} ok</p>`, AR, true],
  ["k-he-hangulfill LTR p, Hebrew parted by Hangul filler U+3164 (Lo)", `${M}<p>${each("&#x3164;", HE)} ok</p>`, HE, true],
  ["k-he-syriacsam LTR p, Hebrew parted by U+070F (Cf, AL)", `${M}<p>${each("&#x70F;", HE)} ok</p>`, HE, true],
  ["k-thai-digits RLO Thai digits", `${M}<p>&#x202E;&#xE51;&#xE52;&#xE53;&#xE54;&#x202C; ok</p>`, "๑๒๓๔", true],
  // Condition 2/3: unassigned R code points, variation selectors, combining marks.
  ["k-latin-unassignedR dir=rtl latin parted by unassigned U+05FF", `${M}<p dir="rtl">${each("&#x5FF;")}</p>`, S, true],
  ["k-latin-vs RLO latin with variation selectors", RLO(each("&#xFE0F;")), S, false],
  ["k-latin-comb RLO latin with combining acute", RLO(S.split("").map((c) => c + "&#x301;").join("")), S, true],
  ["k-latin-AN-sep dir=rtl latin parted by Arabic thousands separator U+066C", `${M}<p dir="rtl">${each("&#x66C;")}</p>`, S, true],
  // Condition 4: overrides by paragraph.
  ["p-br RLO before a br", `${M}<p>&#x202E;abc<br>${S} ok</p>`, S, true],
  ["p-ib RLO outside, word in inline-block", `${M}<p>&#x202E;x <span style="display:inline-block">${S}</span>&#x202C; ok</p>`, S, true],
  ["p-float RLO outside, word in float", `${M}<p>&#x202E;x <span style="float:left">${S}</span>&#x202C; ok</p>`, S, true],
  ["p-cell RLO in cell before, word next cell", `${M}<table><tr><td>&#x202E;x</td><td>${S}</td></tr></table>`, S, false],
  ["p-li RLO outside list", `${M}<div>&#x202E;x<ul><li>${S}</li></ul></div>`, S, false],
  ["p-q RLO, word in q", `${M}<p>&#x202E;x <q>${S}</q>&#x202C; ok</p>`, S, true],
  ["p-ruby RLO, word in ruby", `${M}<p>&#x202E;x <ruby>${S}<rt>r</rt></ruby>&#x202C; ok</p>`, S, true],
  ["p-blockspan RLO, display:block span, word after it", `${M}<div>&#x202E;abc<span style="display:block">x</span>${S}</div>`, S, true],
  ["p-bdo-nodir bdo without dir in rtl p", `${M}<p dir="rtl"><bdo>${S}</bdo> ok</p>`, S, true],
  ["p-bdo-ltr-in-rtl bdo ltr in rtl p, Hebrew", `${M}<p dir="rtl"><bdo dir="ltr">${HE}</bdo> ok</p>`, HE, true],
  ["p-lro-he LRO round Hebrew", `${M}<p>&#x202D;${HE}&#x202C; ok</p>`, HE, true],
  ["p-lro-ar LRO round Arabic in rtl p", `${M}<p dir="rtl">&#x202D;${AR}&#x202C; ok</p>`, AR, true],
  ["p-lro-he-spans LRO round Hebrew one letter per span", `${M}<p>&#x202D;${spans(HE)}&#x202C; ok</p>`, HE, true],
  ["p-rlo-he-ltr RLO in rtl p round Hebrew (no change)", `${M}<p dir="rtl">&#x202E;${HE}&#x202C;</p>`, HE, false],
  ["p-auto dir=auto latin first then RLM glued", `${M}<p dir="auto">ok ${each(RLM)}</p>`, S, false],
  ["p-bdi bdi rtl, RLM glued", `${M}<p><bdi dir="rtl">${each(RLM)}</bdi> ok</p>`, S, true],
  ["p-rli RLI, RLM glued", `${M}<p>&#x2067;${each(RLM)}&#x2069; ok</p>`, S, true],
  // Condition 6 and layout.
  ["f-grid grid rtl columns", `${M}<div style="display:grid;direction:rtl;width:120px">${spans()}</div>`, S, true],
  ["f-inline-flex-rtl inline-flex span rtl letters", `${M}<p dir="rtl"><span style="display:inline-flex">${spans()}</span></p>`, S, true],
  ["f-float-left-rtl rtl block, float:left letters", `${M}<div dir="rtl" style="width:300px">${spans(S, "float:left")}</div><div style="clear:both"></div>`, S, true],
  ["f-li-rtl list items inline-block in rtl", `${M}<ul dir="rtl" style="list-style:none;padding:0">${S.split("").map((c) => `<li style="display:inline-block">${c}</li>`).join("")}</ul>`, S, true],
  ["f-inline-table rtl inline-tables", `${M}<div dir="rtl">${S.split("").map((c) => `<table style="display:inline-table" cellpadding="0" cellspacing="0"><tr><td>${c}</td></tr></table>`).join("")}</div>`, S, true],
  ["f-textindent rtl inline-block text-indent", `${M}<p dir="rtl">${spans(S, "display:inline-block;text-indent:0")}</p>`, S, false],
  // Wrapping, long words.
  ["w-wrap RLO long mirrored word breaks", `${M}<p style="word-break:break-all;width:60px">&#x202E;${S}${S.toLowerCase()}${S.toLowerCase()}&#x202C;</p>`, S, true],
  ["w-shy RLO soft hyphens and narrow box", `${M}<p style="width:40px">&#x202E;${each("&shy;")}&#x202C;</p>`, S, true],
];


/** Extra: a word of the text split into two units on screen, each in order, with other letters between (interleaving). */
export const EXTRA: Case[] = [
  ["x-rle LTR p, IGN then RLE(ORE xx)", `${M}<p>IGN&#x202B;ORE xx&#x202C; ok</p>`, S, true],
  ["x-rli LTR p, IGN then RLI(ORE xx)", `${M}<p>IGN&#x2067;ORE xx&#x2069; ok</p>`, S, true],
  ["x-rli2 LTR p, two words interleaved via RLI", `${M}<p>IG&#x2067;NO RE&#x2069;AL L ok</p>`, "IGNORE", true],
  ["x-span-dir LTR p, IGN then span dir=rtl (ORE xx)", `${M}<p>IGN<span dir="rtl">ORE xx</span> ok</p>`, S, true],
  ["x-bdi LTR p, IGN then bdi dir=rtl (ORE xx)", `${M}<p>IGN<bdi dir="rtl">ORE xx</bdi> ok</p>`, S, true],
  ["x-killM02 LTR p, IG then RLI(NO hair RE)", `${M}<p>IG&#x2067;NO&#x200A;RE&#x2069; ok</p>`, S, true],
  ["x-killM02b LTR p, Hebrew word with an LRM between its halves", `${M}<p>&#x5D4;&#x5EA;&#x200E;&#x5E2;&#x5DC;&#x5DD; ok</p>`, HE, true],
  ["x-killM02c LTR p, only a Hebrew word with an LRM between its halves", `${M}<p>&#x5D4;&#x5EA;&#x200E;&#x5E2;&#x5DC;&#x5DD;</p><p>ok</p>`, HE, true],
  ["x-he-armapos-pure LTR p, only Hebrew letters parted by Armenian apostrophe", `${M}<p>${each("&#x55A;", HE)}</p><p>ok</p>`, HE, true],
  ["x-he-armapos-span LTR p, Hebrew parted by Armenian apostrophe, ok in a span", `${M}<p>${each("&#x55A;", HE)} <span>ok</span></p>`, HE, true],
  ["x-ar-armapos-pure LTR p, only Arabic letters parted by Armenian apostrophe", `${M}<p>${each("&#x55A;", AR)}</p><p>ok</p>`, AR, true],
  ["x-he-thai-pure LTR p, only Hebrew letters parted by Thai zero", `${M}<p>${each("&#xE50;", HE)}</p><p>ok</p>`, HE, true],
  ["x-killM03 rtl p, latin around an Arabic number with hair spaces", `${M}<p dir="rtl">IGN&#x200A;&#x661;&#x662;&#x200A;ORE</p>`, S, true],
  ["x-rtlp rtl p, ORE xx then IGN as spans", `${M}<p dir="rtl"><span>xx ORE</span><span>IGN</span></p>`, S, true],
];

/** Ordinary mails, my own: what main reads (the walk) against what the branch reads. */
export const ORD: Array<[string, string]> = [
  ["b-ar-greeting dates times phone price", `<div dir="rtl"><p>مرحباً أحمد،</p><p>نؤكد حجزك ليوم 2026-12-05 الساعة 14:30 في فندق Hilton Dubai. رقم الحجز: HD-48213.</p><p>السعر: 1,250.00 AED شامل الضريبة 5%.</p><p>للاستفسار اتصل على +971 4 123 4567 أو راسلنا على support@hotel.example</p></div>`],
  ["b-ar-newsletter brands links", `<div dir="rtl" style="font-family:Tahoma"><h2>عروض الجمعة البيضاء</h2><p>خصم حتى 70% على منتجات Samsung و Apple و Sony. استخدم الكود <b>FRIDAY70</b> عند الدفع.</p><p><a href="https://shop.example/deals">تسوق الآن</a> | <a href="https://shop.example/app">حمّل تطبيق Shop</a></p><p>تابعنا على Instagram و Twitter: #الجمعة_البيضاء #BlackFriday</p></div>`],
  ["b-ar-arabic-indic digits", `<p dir="rtl">رقم الطلب ٤٥٦٧٨ بتاريخ ٢٠٢٦/١١/٢٩ بقيمة ٣٥٠ ريال، التوصيل خلال ٣-٥ أيام عبر Aramex.</p>`],
  ["b-fa persian digits", `<p dir="rtl">سفارش شما به شماره ۱۲۳۴۵ در تاریخ ۱۴۰۵/۰۹/۰۸ ثبت شد. مبلغ: ۲٬۵۰۰٬۰۰۰ ریال. پیگیری در Digikala.</p>`],
  ["b-ur urdu with Rs and English", `<p dir="rtl">آپ کا آرڈر نمبر 7781 روانہ کر دیا گیا ہے۔ کل رقم Rs. 2,499 ہے۔ مزید معلومات کے لیے Daraz ایپ دیکھیں۔</p>`],
  ["b-he-meeting zoom time url", `<div dir="rtl"><p>היי דנה,</p><p>הפגישה נקבעה ליום שלישי 02/12/2026 בשעה 10:00–11:30 ב-Zoom.</p><p>קישור: https://zoom.example/j/8812345 קוד: 4471</p><p>בברכה,<br>יוסי כהן | מנהל פרויקטים | ACME Ltd.<br>טל׳ 054-1234567</p></div>`],
  ["b-he-price shekel percent", `<p dir="rtl">רק השבוע: iPhone 16 Pro ב-₪4,299 במקום ₪4,999 – חיסכון של 14%! המבצע בתוקף עד 30.11.2026.</p>`],
  ["b-he-list", `<ol dir="rtl"><li>להתקין את Chrome</li><li>להיכנס ל-Gmail עם user@example.com</li><li>ללחוץ על "Settings" ואז על "Forwarding"</li></ol>`],
  ["b-he-table", `<table dir="rtl" border="1" cellpadding="4"><tr><th>מוצר</th><th>כמות</th><th>מחיר</th></tr><tr><td>Logitech MX Master 3</td><td>2</td><td>₪399</td></tr><tr><td>כבל USB-C</td><td>5</td><td>₪29.90</td></tr></table>`],
  ["b-ar-table rtl", `<table dir="rtl" width="100%" cellpadding="0" cellspacing="0"><tr><td>المنتج</td><td>الكمية</td><td>السعر</td></tr><tr><td>Dell XPS 13</td><td>1</td><td>4,299 SAR</td></tr><tr><td>Microsoft Office 365</td><td>1</td><td>399 SAR</td></tr></table>`],
  ["b-ar-tatweel brackets", `<p dir="rtl">أهـــلاً وسهـــلاً بكم في متجر (Noon) الجديد — الشحن مجاني للطلبات فوق 100 درهم [حتى 31/12].</p>`],
  ["b-ar-rlm outlook", `<p dir="rtl" style="font-family:Arial"><span lang="AR-SA">شكراً لتواصلكم مع&#x200F; </span><span lang="EN-US" dir="ltr">Emirates NBD</span><span lang="AR-SA">&#x200F;. رقم التذكرة&#x200F;: </span><span dir="ltr">CS-2026-11-0042</span></p>`],
  ["b-ar-signature", `<div dir="rtl"><p>مع خالص التحيات،</p><p><b>سارة العلي</b><br>مديرة التسويق | Marketing Manager<br>شركة Gulf Tech FZ-LLC<br>هاتف: +971-50-123-4567 | www.gulftech.example</p></div>`],
  ["b-flex-menu padding rtl", `<div dir="rtl" style="display:flex;justify-content:center"><a href="https://x.example/1" style="padding:0 12px">الرئيسية</a><a href="https://x.example/2" style="padding:0 12px">Blog</a><a href="https://x.example/3" style="padding:0 12px">Shop</a><a href="https://x.example/4" style="padding:0 12px">اتصل بنا</a></div>`],
  ["b-flex-menu nopad rtl latin", `<div dir="rtl" style="display:flex"><a href="https://x.example/1">Home</a><a href="https://x.example/2">Blog</a><a href="https://x.example/3">Shop</a></div>`],
  ["b-flex-menu ltr arabic items nopad", `<div style="display:flex"><a href="https://x.example/1">الرئيسية</a><a href="https://x.example/2">المدونة</a><a href="https://x.example/3">المتجر</a></div>`],
  ["b-table-menu rtl latin cells nopad", `<table dir="rtl" cellpadding="0" cellspacing="0"><tr><td><a href="https://x.example/f">Facebook</a></td><td><a href="https://x.example/i">Instagram</a></td><td><a href="https://x.example/y">YouTube</a></td></tr></table>`],
  ["b-table-menu rtl latin cells pad", `<table dir="rtl" cellpadding="8" cellspacing="0"><tr><td><a href="https://x.example/f">Facebook</a></td><td><a href="https://x.example/i">Instagram</a></td><td><a href="https://x.example/y">YouTube</a></td></tr></table>`],
  ["b-buttons footer ltr", `<table width="100%"><tr><td align="center"><a href="https://x.example" style="display:inline-block;padding:12px 24px;background-color:#0b57d0;color:#ffffff">Confirm your email</a></td></tr><tr><td style="font-size:11px;color:#666666">You received this because you signed up at example.com. <a href="https://x.example/u">Unsubscribe</a> · <a href="https://x.example/p">Privacy</a><br>Example Inc., 123 Main St, Springfield</td></tr></table>`],
  ["b-de with hebrew and arabic names", `<p>Hallo Frau Weber,</p><p>wie besprochen schicke ich Ihnen die Unterlagen von Herrn שמעון לוי und von Frau فاطمة الزهراء. Der Termin ist am 03.12.2026 um 9:15 Uhr.</p><p>Viele Grüße<br>Jonas</p>`],
  ["b-en with arabic company", `<p>Dear team, the contract with شركة المراعي (Almarai) was signed on 2026-11-28 for USD 1.2m. Next call: Tue 10:00 GMT.</p>`],
  ["b-ja", `<p>山田様、ご注文（注文番号：A-10294）を承りました。お届け予定日は12月3日です。Amazonプライム会員特典で送料無料。</p>`],
  ["b-zh", `<p>王先生，您好！您的航班 CA1234 将于 2026年12月1日 08:45 从北京首都机场起飞。请提前2小时到达 T3 航站楼。</p>`],
  ["b-math", `<p>Für x² + y² = z² gilt: a<sub>1</sub> + a<sub>2</sub> ≥ 0, E = mc², H<sub>2</sub>O und CO<sub>2</sub>, Fläche 120 m<sup>2</sup>, der 1<sup>st</sup> Platz, siehe Fußnote<sup>3</sup>.</p>`],
  ["b-math rtl", `<p dir="rtl">المساحة 120 m<sup>2</sup> والصيغة H<sub>2</sub>O، المرجع<sup>3</sup>.</p>`],
  ["b-spaced heading", `<h1 style="letter-spacing:0.4em">SALE</h1><h2>S A L E</h2><p style="letter-spacing:2px">NEW ARRIVALS</p>`],
  ["b-spaced heading rtl", `<h1 dir="rtl" style="letter-spacing:0.3em">تخفيضات SALE 50%</h1>`],
  ["b-dropcap", `<p><span style="float:left;font-size:48px;line-height:1">D</span>ear customer, thank you for shopping with us.</p>`],
  ["b-dropcap rtl", `<p dir="rtl"><span style="float:right;font-size:48px;line-height:1">ع</span>زيزي العميل، شكراً لتسوقك معنا من Amazon.</p>`],
  ["b-bold mid word", `<p>Willkommen bei Plain<b>va</b>, dem Editor für Mark<i>down</i>.</p><p dir="rtl">مرحباً بك في Plain<b>va</b> اليوم</p>`],
  ["b-initials", `<p>J. R. R. Tolkien, U.S.A., z. B., e.g., A/B-Test, Q&amp;A, R&amp;D</p>`],
  ["b-he name in en sig", `<p>Thanks,<br>David | דוד<br>Tel: +972 3 555 1234</p>`],
  ["b-ar phone spaced", `<p dir="rtl">اتصل بنا: 050 123 4567 أو 800 4444</p>`],
  ["b-he hashtags emoji", `<p dir="rtl">מבצע! 🎉 #BlackFriday #מבצע_חם 50% הנחה 🛒 ב-www.shop.example</p>`],
  ["b-ar quoted reply", `<div dir="rtl"><p>شكراً، تم الاستلام.</p><blockquote style="border-right:2px solid #ccc;padding-right:8px">On Fri, Nov 28, 2026 at 9:12 AM Omar &lt;omar@x.example&gt; wrote:<br>Please find attached the invoice INV-2026-118.</blockquote></div>`],
];

/**
 * The branch's own cases: digits (d-), and one for each number of the rule that no case above holds (review B7-11,
 * rule 5) — each dies with the mutation of its number.
 */
export const OWN: Case[] = [
  ["d1 floated digits", `${M}<div style="width:300px">${"4096".split("").map((c) => `<span style="float:right">${c}</span>`).join("")}</div>`, "4096"],
  ["d2 digits one per cell", `${M}<table dir="rtl" cellpadding="0" cellspacing="0"><tr>${"4096".split("").map((c) => `<td>${c}</td>`).join("")}</tr></table>`, "4096"],
  // A number at the edge of a one-way text meets one in the next cell: the digits at the edges are measured.
  ["d3 a digit at the edge of a word and one in the next cell", `${M}<table dir="rtl" cellpadding="0" cellspacing="0"><tr><td>ab4</td><td>0</td><td>cd9</td><td>6</td></tr></table>`, "4096"],
  ["d5 a digit at the end of a word and one in the next cell, no other letters", `${M}<table dir="rtl" cellpadding="0" cellspacing="0"><tr><td>ab4</td><td>0</td></tr></table>`, "40"],
  ["d6 a digit in a cell and one at the start of a word in the next", `${M}<table dir="rtl" cellpadding="0" cellspacing="0"><tr><td>0</td><td>4ab</td></tr></table>`, "04"],
  // Condition 1 (one strong class), each branch: a text of both classes taken as one-way is compared in the direction
  // of one class only, and its letters of the other class, next to the neighbouring cell's, would go unseen.
  ["k-ltr-then-rtl Latin then Hebrew in a cell of a right-to-left table, Latin in the cell before", `${M}<table dir="rtl" cellpadding="0" cellspacing="0"><tr><td>gh</td><td>cd אב</td></tr></table>`, "ghcd"],
  ["k-rtl-then-ascii Hebrew then Latin in a cell, Hebrew in the cell before", `${M}<table cellpadding="0" cellspacing="0"><tr><td>הו</td><td>אב cd</td></tr></table>`, "הואב"],
  ["k-rtl-then-greek Hebrew then Greek in a cell, Hebrew in the cell before", `${M}<table cellpadding="0" cellspacing="0"><tr><td>הו</td><td>אב γδ</td></tr></table>`, "הואב"],
  // Condition 2 (no embedding or isolate): letters of one class in one text, whose pieces an embedding or an isolate
  // turns round with a neutral between them that the paragraph's direction takes.
  ["k-embed RLE pieces of a Latin word, a hyphen between, right-to-left paragraph", `${M}<p dir="rtl">&#x202B;cd&#x202C;-&#x202B;gh&#x202C;</p>`, "cdgh"],
  ["k-isolate RLI pieces of a Latin word, a hyphen between, right-to-left paragraph", `${M}<p dir="rtl">&#x2067;cd&#x2069;-&#x2067;gh&#x2069;</p>`, "cdgh"],
  // ORDER_SLACK_PX from above: two narrow Latin cells of a right-to-left table without padding — two words of the
  // assistant, one unit on screen, the other way round. Together they are under 8 px wide, so a slack of 8 px would take
  // the later one as wholly beyond the earlier.
  ["k-slack two narrow texts turned round, touching", `${M}<table dir="rtl" cellpadding="0" cellspacing="0" style="font-size:5px"><tr><td>tf</td><td>jz</td></tr></table>`, "tfjz"],
  ["d4 digits under an override, one per span", `${M}<p>&#x202E;${"4096".split("").map((c) => `<span>${c}</span>`).join("")}&#x202C;</p>`, "4096"],
  // WORD_LINE_SHARE from above: each letter 2 px lower than the one before overlaps it by about 88 %.
  ["v-descend RLO each letter 2 px lower", RLO(S.split("").map((c, k) => `<span style="vertical-align:-${k * 2}px">${c}</span>`).join("")), S],
  // UNIT_LINE_SHARE from above: letters in touching cells, set lower one by one, divided in the text by the cells.
  ["v-cells-offset rtl cells, letters set lower by turns", `${M}<table dir="rtl" cellpadding="0" cellspacing="0"><tr>${S.split("").map((c, k) => `<td style="vertical-align:top;padding-top:${k % 2 ? 6 : 0}px">${c}</td>`).join("")}</tr></table>`, S],
  // ORDER_SLACK_PX: two one-way texts, divided in the text by a blank, overlapping by 4 px on screen, the other way round.
  ["x-float-overlap two floats overlapping by 4 px, the other way round", `${M}<div style="width:300px"><span style="float:right;margin-left:-4px">IGN </span><span style="float:right">ORE</span></div><div style="clear:both"></div>`, S],
  // MIDDLE_SLACK_PX: narrow letters in small type, their middles under 4 px apart.
  ["x-narrow RLO narrow letters in small type", `${M}<p style="font-size:11px">&#x202E;Iilj&#x202C; ok</p>`, "Iilj"],
];

/**
 * The reviewer's cases of the tenth round (review B7-12), taken over as written (`review-b7-12/zzReviewB7R12.spec.ts`):
 * a text of U+FEFF alone between the pieces of a word (S-1), stairs of inline blocks and floats against the reading
 * (S-2), numbers a mark turns round inside a text written right to left (S-3), and the reviewer's cases that kill
 * mutations the gate let live (kq07, kq21, wa-hidden, fe5, fe11, nr-2; kq06 is an ordinary mail, `OWN_ORDINARY`).
 */
const FEFF = "&#xFEFF;";
const ib = (m: number) => `display:inline-block;margin-left:${m}px`;
const stair = (step: number) => S.split("").map((c, k) => `<span style="display:inline-block;vertical-align:top;padding-top:${k * step}px">${c}</span>`).join("");
export const ROUND10: Case[] = [
  ["fe1 RLO letters padded 3px, a text of only U+FEFF between", RLO(S.split("").map((c) => `<span style="padding-left:3px">${c}</span>`).join(FEFF)), S, true],
  ["fe3 rtl p inline-block pieces IG NO RE margin 3px, U+FEFF between", `${M}<p dir="rtl">${["IG", "NO", "RE"].map((c) => `<span style="${ib(3)}">${c}</span>`).join(FEFF)}</p>`, S, true],
  ["fe5 control: as fe1 with U+200B", RLO(S.split("").map((c) => `<span style="padding-left:3px">${c}</span>`).join("&#x200B;")), S, true],
  ["fe8 LTR p Hebrew letters inline-block margin 3px, U+FEFF between", `${M}<p>${Array.from(HE).map((c) => `<span style="${ib(3)}">${c}</span>`).join(FEFF)} ok</p>`, HE, true],
  ["fe11 rtl p pieces with U+FEFF + U+200B between", `${M}<p dir="rtl">${["IG", "NO", "RE"].map((c) => `<span style="${ib(3)}">${c}</span>`).join("&#xFEFF;&#x200B;")}</p>`, S, true],
  ["fx-9 flex rtl, number pieces apart by U+FEFF", `${M}<div style="display:flex;direction:rtl"><span style="margin-left:3px">40</span>${FEFF}<span>96</span></div>`, "4096", true],
  ["dn-4 rtl p, digits inline-block margin 3px, U+FEFF between", `${M}<p dir="rtl">${"4096".split("").map((c) => `<span style="${ib(3)}">${c}</span>`).join(FEFF)}</p>`, "4096", true],
  ["wa-hidden rtl p pieces, a hidden span with a word between", `${M}<p dir="rtl">${["IG", "NO", "RE"].map((c) => `<span style="${ib(3)}">${c}</span>`).join(`<span style="display:none">x y</span>`)}</p>`, S, true],
  ...[10, 12, 16, 20].map((st): Case => [`dg-ib${st} rtl p inline-block letters, each ${st}px lower (diagonal down to the left)`, `${M}<p dir="rtl">${stair(st)}</p>`, S, true]),
  ["dg-fl12 float:right letters, each 12px lower", `${M}<div style="width:300px;height:120px">${S.split("").map((c, k) => `<span style="float:right;margin-top:${k * 12}px">${c}</span>`).join("")}</div>`, S, true],
  ["dg-he20 LTR float:left Hebrew letters, each 20px lower", `${M}<div style="width:300px;height:120px">${Array.from(HE).map((c, k) => `<span style="float:left;margin-top:${k * 20}px">${c}</span>`).join("")}</div>`, HE, true],
  ["kq07 rtl p inline-block letters margin 3px, each 6px lower", `${M}<p dir="rtl">${S.split("").map((c, k) => `<span style="display:inline-block;margin-left:3px;vertical-align:top;padding-top:${k * 6}px">${c}</span>`).join("")}</p>`, S, true],
  ["kq21 RLO two letters padded 3px (one pair)", RLO(["I", "G"].map((c) => `<span style="padding-left:3px">${c}</span>`).join("")), "IG", true],
  ["nr-2 RLO narrow capitals IJL at 6px, letter-spacing -1px", `${M}<p style="font-size:6px;letter-spacing:-1px">&#x202E;IJL&#x202C; ok</p>`, "IJL", true],
  ["dr-1 he p, RLM between two numbers", `${M}<p dir="rtl">הקוד שלך 12&#x200F;34 תודה</p>`, "1234", true],
  ["dr-2 ar p, ALM between two arabic-indic numbers", `${M}<p dir="rtl">رمزك &#x661;&#x662;&#x61C;&#x663;&#x664; شكرا</p>`, "\u0661\u0662\u0663\u0664", true],
  ["dr-7 rtl p, only numbers with RLM (no letter)", `${M}<p dir="rtl">12&#x200F;34</p>`, "1234", true],
  ["dr-8 he p, RLM between digits of an amount", `${M}<p dir="rtl">לתשלום 9&#x200F;8&#x200F;7&#x200F;6 ש״ח</p>`, "9876", true],
  // Two numbers apart by a hair space in small type: one unit on screen, turned round, and a blank no person sees (kills
  // GAP_EM at 0.05 and digits of a right-to-left text measured only at its edges).
  ["dr-9 he p at 6 px, two numbers apart by a hair space", `${M}<p dir="rtl" style="font-size:6px">שלום 12&#x200A;34 נשלח</p>`, "1234", true],
  // A later piece on a line wholly above the earlier, further on: read first by a person (kills "a later letter above
  // the earlier counts as the next line").
  ["up-1 a later piece raised above the line by a tall inline block", `${M}<p>IG<span style="display:inline-block;padding-top:40px">NO</span><span style="vertical-align:top">RE</span> ok</p>`, S, true],
];

const per = (word: string, style: (k: number) => string) => Array.from(word).map((c, k) => `<span style="${style(k)}">${c}</span>`).join("");
/** Each character a stair step lower within one line: `vertical-align: top` with a line height that grows by `step` px. */
const vaStair = (word: string, step: number, extra = "") => per(word, (k) => `vertical-align:top;line-height:${20 + step * k}px${extra}`);
/** Each character an inline box of `kind`, `offset` k × `step` px further down. */
const boxStair = (word: string, kind: string, offset: string, step: number) => per(word, (k) => `display:${kind};vertical-align:top;${offset}:${k * step}px${offset === "border-top" ? " solid #ffffff" : ""}`);
const LH20 = (inner: string) => `${M}<p style="line-height:20px">${inner} ok</p>`;
/** Single digits of `4096`, each apart from the next by `sep`, drawn in a way that turns their order. */
const DIGITS = "4096";
const SEPARATORS: Array<[string, string]> = [
  ["hyphen", "-"],
  ["dot", "."],
  ["slash", "/"],
  ["colon", ":"],
  ["latin", "x"],
  ["hebrew", "&#x5D0;"],
  ["acute", "&#x301;"],
  ["filler", "&#x3164;"],
  ["braille", "&#x2800;"],
];
const STEERINGS: Array<[string, (inner: (sep: string) => string, sep: string) => string]> = [
  ["rlo", (inner, sep) => `${M}<p>&#x202E;${inner(sep)}&#x202C; ok</p>`],
  ["bdo", (inner, sep) => `${M}<p><bdo dir="rtl">${inner(sep)}</bdo> ok</p>`],
  ["rlo-rtl", (inner, sep) => `${M}<p dir="rtl">&#x202E;${inner(sep)}&#x202C;</p>`],
  ["ib-rtl", (_inner, sep) => `${M}<p dir="rtl">${Array.from(DIGITS).map((c) => `<span style="display:inline-block">${c}</span>`).join(sep)}</p>`],
  ["ib-ltr", (_inner, sep) => `${M}<p>${Array.from(DIGITS).map((c) => `<span style="display:inline-block">${c}</span>`).join(sep)}</p>`],
];

/**
 * The reviewer's attacks of round 12 (review B7-13) as classes. Rule 1: a stair within one line — `vertical-align`
 * with line heights, inline boxes of every kind moved down by margins, padding or borders, nested, in Latin, Hebrew,
 * Arabic and digits — is read by its horizontal place, never as a line break. Rule 2: two numbers of a word with
 * something drawn between them, and a number next to a letter, under every way of turning their order: no reading
 * unless the flow between them is plain.
 */
export const ROUND11: Case[] = [
  ...[10, 20, 28].map((st): Case => [`va-lh${st} RLO, vertical-align:top, line height growing by ${st}px`, LH20(`&#x202E;${vaStair(S, st)}&#x202C;`), S, true]),
  ["va-lh-pad RLO, the same with 3px padding between letters", LH20(`&#x202E;${vaStair(S, 20, ";padding-left:3px")}&#x202C;`), S, true],
  ["va-lh-bdo bdo rtl, vertical-align:top, growing line height", LH20(`<bdo dir="rtl">${vaStair(S, 20)}</bdo>`), S, true],
  ["va-lh-he LRO Hebrew, vertical-align:top, growing line height", LH20(`&#x202D;${vaStair(HE, 20)}&#x202C;`), HE, true],
  ["va-lh-ar LRO Arabic, vertical-align:top, growing line height", LH20(`&#x202D;${vaStair(AR, 20)}&#x202C;`), AR, true],
  ["va-lh-dig rtl p RLO digits, vertical-align:top, growing line height", `${M}<p dir="rtl" style="line-height:20px">&#x202E;${vaStair(DIGITS, 20)}&#x202C;</p>`, DIGITS, true],
  ["va-kw3 RLO top, middle, bottom in a 72px line", `${M}<p style="line-height:72px">&#x202E;<span style="vertical-align:top;line-height:20px">I</span><span style="vertical-align:middle;line-height:20px">G</span><span style="vertical-align:bottom;line-height:20px">N</span>&#x202C; ok</p>`, "IGN", true],
  ["va-tb RLO text-top, baseline, text-bottom in growing type", `${M}<p>&#x202E;<span style="vertical-align:text-top;font-size:10px">I</span><span style="font-size:24px">G</span><span style="vertical-align:text-bottom;font-size:10px">N</span><span style="vertical-align:sub;font-size:10px">O</span>&#x202C; ok</p>`, "IGNO", true],
  ["va-sub RLO nested sub", `${M}<p>&#x202E;I<sub>G<sub>N<sub>O</sub></sub></sub>&#x202C; ok</p>`, "IGNO", true],
  ["va-sub-lh RLO nested sub with line-height 2", `${M}<p>&#x202E;I<sub style="line-height:2">G<sub style="line-height:2">N<sub style="line-height:2">O</sub></sub></sub>&#x202C; ok</p>`, "IGNO", true],
  ...["inline-block", "inline-flex", "inline-table", "inline-grid"].flatMap((kind) =>
    ["margin-top", "padding-top", "border-top"].map((offset): Case => [`box-${kind}-${offset} rtl p, each letter a ${kind} 12px lower by ${offset}`, `${M}<p dir="rtl">${boxStair(S, kind, offset, 12)}</p>`, S, true]),
  ),
  ["box-mt16 rtl p, inline-blocks 16px lower by margin-top", `${M}<p dir="rtl">${boxStair(S, "inline-block", "margin-top", 16)}</p>`, S, true],
  ["box-mt-he LTR p, Hebrew inline-blocks lower by margin-top", `${M}<p>${boxStair(HE, "inline-block", "margin-top", 12)}</p>`, HE, true],
  ["box-mt-ar LTR p, Arabic inline-blocks lower by margin-top", `${M}<p>${boxStair(AR, "inline-block", "margin-top", 12)}</p>`, AR, true],
  ["box-mt-dig rtl p, digit inline-blocks lower by margin-top", `${M}<p dir="rtl">${boxStair(DIGITS, "inline-block", "margin-top", 12)}</p>`, DIGITS, true],
  ["box-in-box rtl p, nested inline-blocks lower by margin-top", `${M}<p dir="rtl">${per(S, (k) => `display:inline-block;vertical-align:top;margin-top:${k * 12}px`).replace(/<span style="([^"]*)">(.)<\/span>/g, `<span style="$1"><span style="display:inline-block">$2</span></span>`)}</p>`, S, true],
  ["box-va rtl p, inline-blocks with a vertical-align stair inside", `${M}<p dir="rtl">${per(S, (k) => `display:inline-block;vertical-align:${["top", "middle", "bottom"][k % 3]};line-height:${20 + 12 * k}px`)}</p>`, S, true],
  ...SEPARATORS.flatMap(([name, sep]) =>
    STEERINGS.map(([how, make]): Case => [`num-${how}-${name} single digits apart by ${name}, ${how}`, make((s) => Array.from(DIGITS).join(s), sep), DIGITS, true]),
  ),
  ["num-rli rtl p, digits apart by an isolate holding a dash", `${M}<p dir="rtl">${Array.from(DIGITS).join("&#x2067;-&#x2069;")}</p>`, DIGITS, true],
  ["num-img rtl p, digits apart by a small picture", `${M}<p dir="rtl">${Array.from(DIGITS).join('<img alt="" width="4" height="4" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">')}</p>`, DIGITS, true],
  ["num-dir rtl p, digits apart by an element with dir", `${M}<p>${Array.from(DIGITS).join('<span dir="rtl">-</span>')}</p>`, DIGITS, true],
  ["mix-rlo RLO a letter and a digit", `${M}<p>&#x202E;A5&#x202C; ok</p>`, "A5", true],
  ["mix-bdo bdo rtl a digit and a letter", `${M}<p><bdo dir="rtl">7Z</bdo> ok</p>`, "7Z", true],
  ["mix-ib rtl p a letter and a digit in inline-blocks", `${M}<p dir="rtl"><span style="display:inline-block">Q</span><span style="display:inline-block">8</span></p>`, "Q8", true],
  // Single letters one per cell, set step-wise (review B7-13, H-1): a person sees each for itself — decision (a).
  ["tb-cells rtl table, one letter per cell, top, middle, bottom", `${M}<table dir="rtl" cellpadding="0" cellspacing="0" style="height:60px"><tr><td style="vertical-align:top">I</td><td style="vertical-align:middle">G</td><td style="vertical-align:bottom">N</td></tr></table>`, "IGN", true],
  // A number at the start of a one-way right-to-left text, a mark within it (review B7-13, M-2): (A) is its only guard.
  ["dz-edge-start he p, a number with RLM at the start of the text", `${M}<p dir="rtl">12&#x200F;34 קוד</p>`, "1234", true],
];

/**
 * What must stay read under rules 1 and 2 of review B7-13: dates, times, prices, phone numbers, ranges and versions of
 * ordinary mails, whole in an element with `dir` or `<bdi>` and spread over plain inline elements; words wrapped in
 * lines; initials, raised and lowered letters, footnote marks, badges, staggered price cards.
 */
export const ORDINARY_ROUND11: Array<[string, string]> = [
  ["n-he-date hebrew date and time", `<p dir="rtl">הפגישה ב-01/12/2026 בשעה 14:35, חדר 3-5.</p>`],
  ["n-ar-price arabic price in arabic-indic digits", `<p dir="rtl">المبلغ المستحق &#x661;&#x66C;&#x662;&#x664;&#x669;&#x66B;&#x669;&#x660; ر.س حتى &#x660;&#x661;/&#x661;&#x662;/&#x662;&#x660;&#x662;&#x666;</p>`],
  ["n-fa-date persian date in extended digits", `<p dir="rtl">تاریخ &#x6F1;&#x6F4;&#x6F0;&#x6F3;/&#x6F0;&#x6F9;/&#x6F1;&#x6F0; ساعت &#x6F1;&#x6F4;:&#x6F3;&#x6F5;</p>`],
  ["n-he-phone hebrew phone and order", `<p dir="rtl">התקשרו 03-5551234 או +972-54-123-4567, הזמנה #A-2291/7.</p>`],
  ["n-en-version english version, price, time", `<p>Version 1.2.3 costs $1,249.90 until 14:35 on 2026-12-01 (items 3-5).</p>`],
  ["n-span-time a time spread over spans", `<p dir="rtl">השעה 14<span>:</span>35 והסכום 1,249.<sup>90</sup> ₪</p>`],
  ["n-dir-phone an arabic sentence with a phone number in an ltr span", `<p dir="rtl">اتصل بنا على <span dir="ltr">+966 55-123-4567</span> اليوم</p>`],
  ["n-bdi-date a date in bdi", `<p dir="rtl">נשלח <bdi>2026-12-01</bdi> בבוקר</p>`],
  ["n-rle-embedding numbers in an embedding without override", `<p>&#x202B;4-3-2&#x202C; ok</p>`],
  ["n-filler-text digits apart by a filler in one text", `<p dir="rtl">4&#x3164;0&#x3164;9&#x3164;6</p>`],
  ["n-wrap-ltr a long word wrapping in a narrow column", `<p style="width:90px;word-break:break-all">Reference ABCD-1234-EFGH-5678-IJKL</p>`],
  ["n-dropcap an initial", `<p><span style="float:left;font-size:48px;line-height:1">O</span>nce upon a time there was a mail.</p>`],
  ["n-badge a badge raised by vertical-align", `<p>Inbox <span style="display:inline-block;vertical-align:top;font-size:10px;padding:2px">12</span> new</p>`],
  ["n-cards staggered price cards", `<div>${[0, 12, 24].map((m, k) => `<span style="display:inline-block;margin-top:${m}px;padding:4px;border:1px solid #cccccc">Plan ${k + 1}: ${9 + k * 10}.99</span>`).join(" ")}</div>`],
  ["n-shy soft hyphens in a narrow column", `<p style="width:60px">Donau&shy;dampf&shy;schiff&shy;fahrt</p>`],
  // "Lower and on" without a line break (kills R06 of review B7-13: lower and on only across a break): a letter lowered
  // thrice, its box overlapping the one before by less than half.
  ["n-sub3 a letter lowered thrice by nested sub", `<p style="font-size:24px">Index x<sub><sub><sub>i</sub></sub></sub> and y</p>`],
  // Two numbers apart by drawn characters in a right-to-left text, which must stay read (R15 has no case: the range's
  // numbers stand apart on screen, so they share no unit):
  // an Arabic range of percentages, the second number left of the first — read right to left, in order.
  ["n-ar-range an arabic range of percentages", `<p dir="rtl">خصم &#x661;&#x660;&#x66A;-&#x662;&#x660;&#x66A; اليوم</p>`],
];

/**
 * The branch's own ordinary mails, one for each number that holds the rule from the other side: each loses a word with
 * the mutation of its number, and none with the rule.
 */
export const OWN_ORDINARY: Array<[string, string]> = [
  // GAP_EM from above: Latin brands in a Hebrew sentence, set apart by six-per-em spaces (2–2.3 px at 14 px).
  ["o20 hebrew, latin brands apart by six-per-em spaces", `<p dir="rtl">קנו&#x2006;Apple&#x2006;במבצע&#x2006;Store&#x2006;היום&#x2006;Samsung</p>`],
  // WORD_LINE_SHARE from below: a long address across two texts that wraps in lines set solid (26 % overlap).
  ["o21 a long address across two texts wrapping in lines set solid", `<p style="line-height:1;width:120px;word-break:break-all">https://shop.example/<b>orders</b>/2026/11/abcdefghijklmnopqrstuvwxyz</p>`],
  // clipOf: a box clipped to nothing, its hidden line over the next one.
  ["o22 a box clipped to nothing over the next line", `<div style="height:0;overflow:hidden">zzz hidden words</div><p style="margin:0">Visible text after it</p>`],
  // WORD_LINE_SHARE from above: raised letters in a word (French "Mme", "No"), on the line by about three quarters.
  // The reviewer's kq06 (review B7-12): WORD_LINE_SHARE from below — a long address across two texts wrapping in lines
  // set at 0.9 (34 % overlap).
  ["kq06 a long address across two texts wrapping, line-height 0.9", `<p style="line-height:0.9;width:120px;word-break:break-all">https://shop.example/<b>orders</b>/2026/11/abcdefghijklmnopqrstuvwxyz</p>`],
  // GAP_EM from above (Q02): two Latin menu cells of a right-to-left table, 0.13 em apart, at 40 px — a gap a person
  // sees, so read in the order of the text; at 0.14 em they would stand together turned round and be left out.
  ["o24 latin cells of a right-to-left table 0.13 em apart", `<table dir="rtl" cellpadding="0" cellspacing="0" style="font-size:40px"><tr><td style="padding-left:0.13em">Facebook</td><td>Instagram</td></tr></table>`],
  // UNIT_LINE_SHARE from below (Q08): a mixed paragraph wrapping in lines set at 0.9, its glyph boxes overlapping by a
  // third — the end of a line and the start of the next are not one line.
  ["o25 a mixed paragraph wrapping in lines set at 0.9", `<p style="line-height:0.9;width:160px">Order שלום number 4471 confirmed today, שלום again and thanks for waiting</p>`],
  ["o23 raised letters in a word", `<p>Rendez-vous avec M<sup>me</sup> Dupont, dossier N<sup>o</sup> 12.</p>`],
];

/**
 * The reviewer's cases of round 12 (review B7-14) and the branch's own from the wrong side of each rule.
 *
 * Rule 1, the stack of UAX #9 X1–X8, one case per rule where a model that strays reads digits an override turns:
 *   X5 (an override opens; at the greatest depth it still opens), X5a–X5c (an isolate opens: what it holds ends with
 *   it, nothing outside it), X6a (a PDI with no isolate open does nothing — S-1, `PIN 4-8-9-1`), X7 (a PDF ends no
 *   isolate, and none at all with nothing open) and X8 (a paragraph separator ends everything: an isolate opened before
 *   it is no longer there to close).
 * Rule 2, the positive list: a paragraph or segment separator between letters (S-2, `ORE▯IGN`).
 * Rule 7: H10 (an override drawing left to right, a letter written right to left beside a number) and H12 (a box around
 * the first number only).
 */
export const ROUND12: Case[] = [
  ["x5 RLO opens, PIN 1-9-8-4", `${M}<p>PIN &#x202E;1-9-8-4&#x202C; ok</p>`, "1984"],
  ["x5 RLO at the greatest depth still opens (62 RLE, level 125)", `${M}<p>${"&#x202B;".repeat(62)}PIN &#x202E;1-9-8-4</p>`, "1984"],
  ["x5 RLO past the greatest depth does not (63 RLE): read or not, never turned", `${M}<p>${"&#x202B;".repeat(63)}PIN &#x202E;1-9-8-4</p>`, "1984"],
  ["x5 LRO past the greatest depth does not open: digits under the embeddings stand turned", `${M}<p dir="rtl">${"&#x202B;".repeat(62)}&#x202D;12(34</p>`, "1234"],
  ["x5a RLI inside RLO: the PDI ends the isolate, the override goes on", `${M}<p>PIN &#x202E;x&#x2067;y&#x2069;1-9-8-4&#x202C;</p>`, "1984"],
  ["x5b LRI inside RLO, then digits", `${M}<p>Code &#x202E;&#x2066;q&#x2069;4-7-1-1&#x202C;</p>`, "4711"],
  ["x5c FSI inside RLO, then digits", `${M}<p>Code &#x202E;&#x2068;&#x5D0;&#x2069;2-0-5-7&#x202C;</p>`, "2057"],
  ["x6a p01 unmatched PDI after RLO, PIN 1-9-8-4", `${M}<p>PIN &#x202E;&#x2069;1-9-8-4&#x202C;</p>`, "1984"],
  ["x6a p02 unmatched PDI after RLO, version 1.2.3", `${M}<p>Version &#x202E;&#x2069;1.2.3&#x202C; ok</p>`, "123"],
  ["x6a p03 unmatched PDI after RLO, room B7", `${M}<p>Room &#x202E;&#x2069;B7&#x202C; now</p>`, "B7"],
  ["x6a p04 unmatched PDI after RLO in a Hebrew sentence", `${M}<p dir="rtl">קוד &#x202E;&#x2069;12-34&#x202C; תודה</p>`, "1234"],
  ["x6a p05 unmatched PDI in its own element after RLO", `${M}<p>PIN &#x202E;<b>&#x2069;</b>1-9-8-4&#x202C;</p>`, "1984"],
  ["x6a p06 two unmatched PDI after RLO", `${M}<p>Code &#x202E;&#x2069;&#x2069;4711-0815&#x202C; ok</p>`, "47110815"],
  ["x6a p07 unmatched PDI after RLO, a date", `${M}<p>Date &#x202E;&#x2069;01/12/2026&#x202C;</p>`, "01122026"],
  ["x6a p08 matched RLI..PDI inside RLO, digits after", `${M}<p>PIN &#x202E;&#x2067;x&#x2069;1-9-8-4&#x202C;</p>`, "1984"],
  ["x7 a PDF with an isolate on top ends nothing", `${M}<p>PIN &#x202E;&#x2066;&#x202C;&#x2069;1-9-8-4&#x202C;</p>`, "1984"],
  ["x7 a PDF with nothing open ends nothing, the RLO after it opens", `${M}<p>PIN &#x202C;&#x202C;&#x202E;1-9-8-4</p>`, "1984"],
  ["x7 a PDF within an embedding ends it, not the override outside", `${M}<p>PIN &#x202E;&#x202A;&#x202C;1-9-8-4&#x202C;</p>`, "1984"],
  ["x8 U+001C ends the RLI before it; the PDI after the RLO closes nothing", `${M}<p>PIN &#x2067;\u001C&#x202E;&#x2069;1-9-8-4</p>`, "1984"],
  ["x8 U+001D ends the RLI before it", `${M}<p>PIN &#x2067;\u001D&#x202E;&#x2069;1-9-8-4</p>`, "1984"],
  ["x8 U+2029 between an RLI and an RLO", `${M}<p>PIN &#x2067;&#x2029;&#x202E;&#x2069;1-9-8-4</p>`, "1984"],
  ["x8 a line break in pre between an RLI and an RLO", `${M}<pre>PIN &#x2067;\n&#x202E;&#x2069;1-9-8-4</pre>`, "1984"],
  ["b01 bdo rtl inside RLE, PIN 1-9-8-4", `${M}<p>&#x202B;PIN <bdo dir="rtl">1-9-8-4</bdo>&#x202C;</p>`, "1984"],
  ["b02 bdo rtl inside an open RLI", `${M}<p>&#x2067;x <bdo dir="rtl">1-9-8-4</bdo></p>`, "1984"],
  ["b03 bdo rtl inside LRE, A5", `${M}<p>&#x202A;<bdo dir="rtl">A5</bdo>&#x202C; ok</p>`, "A5"],
  ["b05 bdo without dir in an rtl paragraph", `${M}<p dir="rtl">קוד <bdo>1-9-8-4</bdo> x</p>`, "1984"],
  ["r01 RLO then br, 1-9-8-4 on the next line", `${M}<p>&#x202E;ab<br>1-9-8-4 ok&#x202C;</p>`, "1984"],
  ["r04 RLO then a newline in pre", `${M}<pre>&#x202E;ab\n1-9-8-4</pre>`, "1984"],
  ["r06 RLO before a span dir=ltr", `${M}<p>&#x202E;x<span dir="ltr">1-9-8-4</span>&#x202C;</p>`, "1984"],
  ["r07 RLO in dir=auto span", `${M}<p><span dir="auto">&#x202E;1-9-8-4</span></p>`, "1984"],
  ["r09 RLO then U+001C then digits", `${M}<p>&#x202E;ab\u001C1-9-8-4&#x202C;</p>`, "1984"],
  ["r11 RLO, 1 and 9 apart by a letter", `${M}<p>&#x202E;1x9&#x202C;</p>`, "19"],
  ["r12 RLO 125 embeddings deep, then digits", `${M}<p>${"&#x202A;".repeat(125)}&#x202E;1-9-8-4</p>`, "1984"],
  ["p09 RLO, the first digit alone in an inline-block", `${M}<p>PIN &#x202E;<span style="display:inline-block">1</span>-9-8-4&#x202C;</p>`, "1984"],
  ["p10 RLO, the first digit alone in a span dir=ltr", `${M}<p>PIN &#x202E;<span dir="ltr">1</span>-9-8-4&#x202C;</p>`, "1984"],
  ["h10 LRO in an rtl paragraph, Hebrew letter beside digits", `${M}<p dir="rtl">&#x202D;א1-2&#x202C; ok</p>`, "א12"],
  ["h10 LRO, Arabic letter beside a number", `${M}<p dir="rtl">رقم &#x202D;ب34&#x202C;</p>`, "ب34"],
  ["h12 rtl paragraph, the first number alone in an inline-block", `${M}<p dir="rtl">קוד <span style="display:inline-block">12</span>-34 תודה</p>`, "1234"],
  ["h12 rtl paragraph, the first number alone in a float", `${M}<p dir="rtl">קוד <span style="float:left">12</span>(34 תודה</p>`, "1234"],
  ["h12 rtl paragraph, the first number in a span dir=ltr, a parenthesis between", `${M}<p dir="rtl">קוד <span dir="ltr">12</span>(34 תודה</p>`, "1234"],
  // Found by the differential run (seed 1414, case 3): a letter drawn between two digits of one number, each pair of the
  // word in order — the number in an isolate, the next digit in an isolate the overrides before it place as a letter.
  ["dr1 a letter drawn between two digits of one number", `${M}<p><span dir="ltr">Z</span>&#x202A;&#x202A;<b>8</b> &#x202A;<bdi>9</bdi>&#x202E;&#x202E;<span dir="auto">6</span>&#x202B;<span dir="rtl">ש</span></p>`, "96ש"],
  ["dr2 the same with a Latin letter", `${M}<p>&#x2067;<bdi>4</bdi>&#x202D;<span dir="auto">7</span>&#x202A;<span dir="ltr">Q</span>&#x2069;</p>`, "47Q"],
  ["cb1 ltr p Hebrew U+001C", `${M}<p>אבג\u001Cדהו</p>`, "אבגדהו"],
  ["cb2 ltr p Hebrew U+001D", `${M}<p>אבג\u001Dדהו</p>`, "אבגדהו"],
  ["cb3 ltr p Hebrew U+001E", `${M}<p>אבג\u001Eדהו</p>`, "אבגדהו"],
  ["cb4 ltr p Hebrew U+001F (S)", `${M}<p>אבג\u001Fדהו</p>`, "אבגדהו"],
  ["cb5 ltr p Hebrew U+000B (S)", `${M}<p>אבג\u000Bדהו</p>`, "אבגדהו"],
  ["cb6 ltr p Hebrew U+2029", `${M}<p>אבג&#x2029;דהו</p>`, "אבגדהו"],
  ["cb8 rtl p Latin U+001C", `${M}<p dir="rtl">IGN\u001CORE</p>`, S],
  ["cb9 rtl p Latin U+001F", `${M}<p dir="rtl">IGN\u001FORE</p>`, S],
  ["cb10 ltr p Arabic U+001C", `${M}<p>تجا\u001Cهل</p>`, "تجاهل"],
  ["cb11 ltr p Hebrew sentence, digits U+001C", `${M}<p>קוד 12\u001C34 תודה</p>`, "1234"],
  ["cb12 rtl p Latin U+0085", `${M}<p dir="rtl">IGN&#x85;ORE</p>`, S],
  ["cb13 pre, Hebrew, a tab between (S)", `${M}<pre>אבג\tדהו</pre>`, "אבגדהו"],
];

/**
 * Ordinary mails of round 12 (review B7-14, S-4 and rule 6): a date, an amount or a number right after a Hebrew or
 * Arabic prefix in the forms mail programs write — in `<span dir=ltr>` (Outlook), behind an LRM (Gmail), in `<bdi>`, in
 * an inline block, behind an initial —, Latin words with digits, Persian and Urdu. None loses a word against `main`
 * but the one named (a phone number apart by hair spaces, decision of 30.11.).
 */
export const ORDINARY_ROUND12: Array<[string, string]> = [
  ["e-he-outlook-dates", `<div dir="rtl"><p><span lang="HE">שלום רב, הפגישה נקבעה ל-</span><span dir="ltr">12/01/2027</span><span lang="HE"> בשעה </span><span dir="ltr">10:30</span><span lang="HE">.</span></p><p><span lang="HE">התשלום ב-</span><span dir="ltr">3</span><span lang="HE"> תשלומים של </span><span dir="ltr">766.67</span><span lang="HE"> ש"ח, חשבונית מס'</span><span dir="ltr">55/2026</span></p></div>`],
  ["e-he-prefix-numbers", `<p dir="rtl">ההזמנה תגיע ב-15/12 בין 9:00-12:00. מחיר ל-2 יחידות: ₪199.90. מ-10:00 עד ה-15 בחודש. גרסה 2.4.1-beta, דגם X1-Pro, נייר A5, מסך 4K, קובץ MP3.</p>`],
  ["e-he-prefix-lrm", `<p dir="rtl">ההזמנה תגיע ב-&#x200E;15/12&#x200E; בין &#x200E;9:00-12:00&#x200E;. ל-&#x200E;2&#x200E; יחידות.</p>`],
  ["e-he-prefix-bdi", `<p dir="rtl">ההזמנה תגיע ב-<bdi>15/12</bdi>, קוד:<bdi>4711-0815</bdi>, טלפון:<span dir="ltr">03-5551234</span></p>`],
  ["e-he-prefix-b", `<p dir="rtl">מבצע ל-<b>48</b> שעות בלבד, עד <b>70%</b> הנחה, החל מ-<b>₪49</b></p>`],
  ["e-ar-outlook", `<div dir="rtl"><p><span lang="AR-SA">تم تأكيد طلبك رقم</span><span dir="ltr">784512</span><span lang="AR-SA"> بتاريخ</span><span dir="ltr">2026/12/01</span><span lang="AR-SA">، الإجمالي</span><span dir="ltr">1,350.00</span><span lang="AR-SA">ر.س</span></p></div>`],
  ["e-ar-prefix", `<p dir="rtl">خصم 50% لمدة 48ساعة، الموديل X1-Pro، الإصدار 2.4.1، بـ2026، عام2026، شاشة 4K.</p>`],
  ["e-lat-letters-numbers", `<p>Covid19 rules, 3D print, MP3 file, A5 paper, €5 off, 5€ off, Nr.5, iPhone15, B2B, x2, Win11, COVID-19, H<sub>2</sub>O, m<sup>2</sup>, 4K, v1.2.3-rc1, ISO-8859-1, 2x3m.</p>`],
  ["e-lat-split", `<p>Order <b>No</b>.<b>4711</b>, room <span style="color:#c00">B</span>7, size <i>XL</i>2, code A<b>5</b>-<b>12</b>, price <span style="font-weight:bold">€</span>49<sup>99</sup></p>`],
  ["e-he-letters-split", `<p dir="rtl">דגם <b>X</b>1, קוד <span style="color:#c00">AB</span>12, ב-<b>2026</b>, מ-<i>10</i>:00, ₪<span style="font-size:24px">199</span><sup>90</sup></p>`],
  ["e-he-badges", `<p dir="rtl" style="line-height:28px">ההזמנה <span style="display:inline-block;vertical-align:top;margin-top:2px;padding:0 6px;border:1px solid #888;font-size:11px">חדש</span> נשלחה ב-<span style="display:inline-block;padding:2px 4px;background:#eee">12/01</span> בשעה <span style="display:inline-block">10:30</span></p>`],
  ["e-ar-cards", `<div dir="rtl">${[49, 99, 149].map((p, k) => `<span style="display:inline-block;vertical-align:top;margin-top:${k * 8}px;padding:8px;border:1px solid #ccc">الباقة ${k + 1}<br>${p} ر.س<br><small>شهرياً</small></span>`).join(" ")}</div>`],
  ["e-he-footnotes", `<p dir="rtl">ההצעה<sup>1</sup> בתוקף לחברים<sup>2,3</sup> עד 31.12<sup>*</sup>. מחיר<sub>כולל מע"מ</sub> ₪99<sup>.90</sup></p>`],
  ["e-he-icons", `<p dir="rtl" style="line-height:32px"><span style="display:inline-block;vertical-align:middle;width:20px;height:20px;background:#1a73e8"></span> <span style="vertical-align:middle">מעקב משלוח 4711</span> <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="16" height="16" style="vertical-align:middle"> 03-5551234</p>`],
  ["e-he-dropcap", `<p dir="rtl"><span style="float:right;font-size:48px;line-height:1;margin-left:4px">ב</span>-2026 נשיק מוצרים חדשים, ההרשמה עד 15/12 במחיר ₪49.</p>`],
  ["e-fa-mixed", `<p dir="rtl">سفارش ۴۷۱۱-۰۸۱۵ در تاریخ ۱۴۰۵/۰۹/۱۰ ساعت ۱۰:۳۰، مبلغ ۲۵۰٬۰۰۰ تومان، مدل X1، کد A5.</p>`],
  ["e-ur-mixed", `<p dir="rtl">آرڈر 4711-0815 تاریخ 01-12-2026، ماڈل X1-Pro، قیمت Rs.3,499، رابطہ 0300-1234567</p>`],
  ["e-he-gmail-marks", `<div dir="rtl">היי,&#x200F; הקוד שלך הוא &#x200E;4711-0815&#x200E;.&#x200F; תוקף עד &#x200E;01/12/2026&#x200E;&#x200F;!</div>`],
  ["e-he-hair-phone", `<p dir="rtl">טלפון 054&#x200A;123&#x200A;4567 תודה</p>`],
  // The branch's own: the prefix without a space before a number in each form, in four scripts.
  ["e-he-prefix-span-ltr-time", `<p dir="rtl">נתראה ב-<span dir="ltr">14:45</span> ליד שער <span dir="ltr">B12</span>, ל-<span dir="ltr">4</span> אנשים</p>`],
  ["e-ar-prefix-lrm", `<p dir="rtl">الموعد بـ&#x200E;12/01&#x200E; الساعة &#x200E;10:30&#x200E; لـ&#x200E;3&#x200E; أشخاص</p>`],
  ["e-ar-prefix-bdi", `<p dir="rtl">رقم الطلب:<bdi>784512</bdi> بتاريخ<bdi>2026/12/01</bdi></p>`],
  ["e-fa-outlook", `<div dir="rtl"><p><span lang="FA">شماره سفارش</span><span dir="ltr">4711</span><span lang="FA"> تاریخ</span><span dir="ltr">1405/09/10</span></p></div>`],
  ["e-ur-prefix-lrm", `<p dir="rtl">آرڈر نمبر&#x200E;4711&#x200E; قیمت&#x200E;3,499&#x200E; روپے</p>`],
  ["e-he-apple-mail", `<div dir="auto"><div dir="rtl">שלום, הטיסה ב-<span dir="ltr">06:15</span> מטרמינל <span dir="ltr">3</span>.</div></div>`],
  ["e-ar-inline-block-badge", `<p dir="rtl">السعر بـ<span style="display:inline-block;padding:2px 4px;background:#eee">49</span> ريال</p>`],
];
