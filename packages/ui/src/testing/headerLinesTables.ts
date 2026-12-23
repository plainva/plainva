/**
 * The generator of the two header tables both shells and the desktop's Rust part read (`headerLinesCases.json`,
 * `headerLinesFuzz.json`, mail-kopf-feldname): it reads every block with `readHeaderBlock` and writes what it reads,
 * with the lines the desktop's Rust filter would hand on (`named_header_lines`, ported here). `headerLines.test.ts`
 * in both shells checks the tables are exactly what this writes and, with `PLAINVA_WRITE_HEADER_TABLES=1`, writes
 * them. Change it only together with a deliberate change to both readers. Test support, not part of the app.
 */
import { decodeHeaderBlock } from "../mail/net/mime";
import { readHeaderBlock } from "../mail/net/headerLines";

const NAMES = ["subject", "from", "to", "reply-to"];
const BLANKS = new Set([
  "\t", "\n", "\v", "\f", "\r", " ", " ", " ", " ", " ", " ", " ", " ", " ",
  " ", " ", " ", " ", " ", " ", " ", " ", " ", "　", "﻿",
]);
function lenientNames(content: string): string[] {
  const out: string[] = [];
  for (const s of content.split("\r")) {
    const c = s.indexOf(":");
    if (c < 0) continue;
    let a = 0, b = c;
    while (a < b && BLANKS.has(s[a])) a++;
    while (b > a && BLANKS.has(s[b - 1])) b--;
    if (b > a) out.push(s.slice(a, b).toLowerCase());
  }
  return out;
}
/** A port of named_header_lines (header_lines.rs) over the decoded text. */
function namedLines(text: string): string {
  let out = "";
  let inParser = false;
  let keep = false;
  /** Whether the line above is a field the strict rule reads: a fold under it continues it (named_header_lines). */
  let underField = false;
  let at = 0;
  const lineAt = (start: number) => {
    if (start >= text.length) return null;
    const lf = text.indexOf("\n", start);
    const end = lf < 0 ? text.length : lf + 1;
    let stop = lf < 0 ? text.length : lf;
    if (lf >= 0) while (stop > start && text.charCodeAt(stop - 1) === 13) stop--;
    return { content: text.slice(start, stop), raw: text.slice(start, end), end };
  };
  const named = (c: string) => lenientNames(c).some((n) => NAMES.includes(n));
  for (let line = lineAt(at); line; line = lineAt(at)) {
    at = line.end;
    const folds = line.content.startsWith(" ") || line.content.startsWith("\t");
    if (folds && inParser) {
      if (keep) out += line.raw;
      else if (underField) {
        const cr = line.content.indexOf("\r");
        const behind = cr < 0 ? "" : line.content.slice(cr + 1);
        if (named(behind)) out += "\r" + behind + "\r\n";
      } else if (named(line.content)) out += "\r" + line.raw;
      continue;
    }
    const blank = line.raw.endsWith("\n") && /^[ \t\r\f]*$/.test(line.content);
    if (blank) {
      const clean = line.raw === "\n" || line.raw === "\r\n";
      if (!clean) {
        out += "\r\r\n";
        for (let next = lineAt(at); next && !(next.raw === "\n" || next.raw === "\r\n"); next = lineAt(at)) {
          at = next.end;
          if (named(next.content)) out += "\r" + next.raw;
        }
      }
      return out;
    }
    {
      let i = 0;
      while (i < line.content.length && " \t\r\f".includes(line.content[i])) i++;
      while (i < line.content.length && line.content[i] === ":") i++;
      inParser = line.content.indexOf(":", i) > i;
    }
    const m = folds ? null : /^([!-9;-~]+)[ \t]*:/.exec(line.content);
    underField = m !== null;
    if (m) {
      keep = NAMES.includes(m[1].toLowerCase());
      if (keep) out += line.raw;
      else if (named(line.content)) out += "\r" + line.raw;
    } else {
      keep = false;
      if (named(line.content)) out += "\r" + line.raw;
    }
  }
  return out;
}
/** A case as the table holds it; `bytes` for a block that is no valid UTF-8 (JSON cannot hold it: `rawHex`). */
function entry(id: string, raw: string | Uint8Array) {
  const bytes = typeof raw === "string" ? new TextEncoder().encode(raw) : raw;
  const text = decodeHeaderBlock(bytes);
  const r = readHeaderBlock(text);
  const written = typeof raw === "string" ? { raw } : { raw: text, rawHex: [...raw].map((b) => b.toString(16).padStart(2, "0")).join("") };
  return { id, ...written, fields: Object.fromEntries([...r.fields].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))), uncertain: [...r.uncertain].sort(), head: r.head.length, lines: namedLines(text) };
}

/** A block of bytes out of text and hex pieces, in turn (text, hex, text, …). */
function bytesOf(...pieces: string[]): Uint8Array {
  const out: number[] = [];
  pieces.forEach((piece, i) => {
    if (i % 2 === 0) out.push(...new TextEncoder().encode(piece));
    else for (let at = 0; at < piece.length; at += 2) out.push(parseInt(piece.slice(at, at + 2), 16));
  });
  return Uint8Array.from(out);
}

const ADDRESSES = "From: Ada Lovelace <ada@example.org>\r\nTo: Bob <bob@example.net>, carol@example.net\r\nReply-To: discuss@lists.example\r\nSubject: Quarterly planning\r\nDate: Mon, 21 Dec 2026 10:00:00 +0100\r\nMessage-ID: <20261221100000.1@example.org>\r\n";
const BODY = "\r\nBody text\r\n";

/** Signature and relay heads, folded as their signers and relays fold them (review 1 of mail-kopf-feldname, F5). */
const SIGNED_AND_RELAYED: Array<[string, string]> = [
  // Gmail folds the h= list before a colon.
  ["signed-gmail", "DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed;\r\n        d=example.org; s=20230601; t=1797843600; x=1798448400; darn=example.net;\r\n        h=to:subject:message-id:date:from:reply-to:mime-version:from:to:cc\r\n         :subject:date:message-id:reply-to;\r\n        bh=47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=;\r\n        b=Qw3rTy+abc/def==\r\nX-Google-DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed;\r\n        d=1e100.net; s=20230601; t=1797843600;\r\n        h=x-gm-message-state:to:subject:message-id:date:from:reply-to\r\n         :mime-version:x-gm-gg:from:to:cc:subject:date:message-id:reply-to;\r\n        bh=47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=;\r\n        b=Zx9==\r\n" + ADDRESSES + BODY],
  // rspamd oversigns and folds after a colon: the next line begins with a name.
  ["signed-rspamd-to", "DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=example.org;\r\n\ts=dkim; t=1797843600;\r\n\th=from:from:reply-to:subject:subject:date:date:message-id:message-id:\r\n\t to:to:cc:mime-version:mime-version:content-type:content-type:\r\n\t in-reply-to:references:list-id:list-unsubscribe;\r\n\tbh=47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=;\r\n\tb=AbCdEf==\r\n" + ADDRESSES + BODY],
  ["signed-rspamd-reply-to", "ARC-Message-Signature: i=1; a=rsa-sha256; c=relaxed/relaxed; d=lists.example;\r\n\ts=arc; t=1797843600;\r\n\th=from:from:\r\n\t reply-to:subject:subject:date:date:message-id:message-id:to:to:cc;\r\n\tbh=47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=;\r\n\tb=GhIj==\r\nARC-Seal: i=1; s=arc; d=lists.example; t=1797843600; a=rsa-sha256;\r\n\tcv=none; b=KlMn==\r\nARC-Authentication-Results: i=1; mx.lists.example;\r\n\tdkim=pass header.d=example.org header.s=dkim header.b=AbCdEf;\r\n\tdmarc=pass (policy=none) header.from=example.org;\r\n\tspf=pass (mx.lists.example: domain of ada@example.org designates 192.0.2.1 as permitted sender) smtp.mailfrom=ada@example.org\r\n" + ADDRESSES + BODY],
  // Exim with its long default list, folded where the line is full.
  ["signed-exim", "DKIM-Signature: v=1; a=rsa-sha256; q=dns/txt; c=relaxed/relaxed; d=example.org;\r\n\ts=default; h=Subject:To:From:Message-ID:Date:MIME-Version:Content-Type:Sender:\r\n\tReply-To:Cc:Content-Transfer-Encoding:Content-ID:Content-Description:\r\n\tResent-Date:Resent-From:Resent-Sender:Resent-To:Resent-Cc:Resent-Message-ID:\r\n\tFrom:Sender:Reply-To:Subject:Date:Message-ID:To:Cc:MIME-Version:Content-Type:\r\n\tIn-Reply-To:References:List-Id:List-Help:List-Unsubscribe:List-Subscribe:\r\n\tList-Post:List-Owner:List-Archive;\r\n\tbh=47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=; b=OpQr==;\r\n" + ADDRESSES + BODY],
  // OpenDKIM folds the list after a colon with a tab.
  ["signed-opendkim", "DKIM-Filter: OpenDKIM Filter v2.11.0 mail.example.org 4AbCdE\r\nDKIM-Signature: v=1; a=rsa-sha256; c=simple/simple; d=example.org;\r\n\ts=mail; t=1797843600;\r\n\tbh=47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=;\r\n\th=From:To:Reply-To:Subject:Date:\r\n\t From;\r\n\tb=StUv==\r\n" + ADDRESSES + BODY],
  // Microsoft 365: a fold begins with an address, a time or a parenthesis with colons in it.
  ["relayed-microsoft", "Received: from AM0PR01MB1234.eurprd01.prod.exchangelabs.com\r\n (2603:10a6:208:1::1) by AM9PR01MB5678.eurprd01.prod.exchangelabs.com\r\n (2603:10a6:20b:2::2) with Microsoft SMTP Server (version=TLS1_2,\r\n cipher=TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384) id 15.20.1234.5; Mon, 21 Dec 2026\r\n 09:00:01 +0000\r\nARC-Message-Signature: i=1; a=rsa-sha256; c=relaxed/relaxed; d=microsoft.com;\r\n s=arcselector10001;\r\n h=From:Date:Subject:Message-ID:Content-Type:MIME-Version:X-MS-Exchange-AntiSpam-MessageData-ChunkCount:X-MS-Exchange-AntiSpam-MessageData-0:X-MS-Exchange-AntiSpam-MessageData-Original-BodyHash;\r\n bh=47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=;\r\n b=WxYz==\r\nAuthentication-Results: dkim=none (message not signed)\r\n header.d=none;dmarc=none action=none header.from=example.org;\r\nX-MS-Exchange-CrossTenant-OriginalArrivalTime: 21 Dec 2026 09:00:01.0000\r\n (UTC)\r\n" + ADDRESSES + BODY],
  // Relays: Received chains whose folds begin with an address, a time or `for <…>`.
  ["relayed-received-chain", "Received: from mail.example.org (mail.example.org [192.0.2.1])\r\n\tby mx.example.net (Postfix) with ESMTPS id 4AbCdE\r\n\tfor <bob@example.net>; Mon, 21 Dec 2026 10:00:02 +0100 (CET)\r\nReceived: from [10.0.0.5] (unknown [198.51.100.7])\r\n\t(Authenticated sender: ada@example.org)\r\n\tby mail.example.org (Postfix) with ESMTPSA id 1F2E3D\r\n\tfor <bob@example.net>; Mon, 21 Dec 2026 10:00:01 +0100 (CET)\r\nX-Received: by 2002:a05:6000:1a8b:b0:3a5:1234:5678 with SMTP id\r\n 1-20020a0560001a8b00b003a512345678mr123456wrq.12.1797843601;\r\n        Mon, 21 Dec 2026 01:00:01 -0800 (PST)\r\nAuthentication-Results: mx.example.net;\r\n       dkim=pass header.i=@example.org header.s=dkim header.b=AbCdEf;\r\n       arc=pass (i=1 spf=pass spfdomain=example.org dkim=pass dkdomain=example.org dmarc=pass fromdomain=example.org);\r\n       spf=pass (example.net: domain of ada@example.org designates 192.0.2.1 as permitted sender) smtp.mailfrom=ada@example.org;\r\n       dmarc=pass (p=NONE sp=NONE dis=NONE) header.from=example.org\r\n" + ADDRESSES + BODY],
];

const H = "From: Ada <ada@example.org>\r\nTo: me@example.org\r\nSubject: Hello\r\n";
const CASES: Array<[string, string | Uint8Array]> = [
  ["plain", H + "\r\nBody\r\n"],
  ["bom-before-from-first", "Subject: Hi\r\n﻿From: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n"],
  ["bom-before-from-last", "Subject: Hi\r\nFrom: a@x.org\r\n﻿From: evil@bad.example\r\n\r\nbody\r\n"],
  ["bom-before-the-only-from", "Subject: Hi\r\n﻿From: evil@bad.example\r\n\r\nbody\r\n"],
  ["bom-at-the-very-start", "﻿From: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n"],
  ["cr-before-from-first", "Subject: Hi\r\n\rFrom: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n"],
  ["cr-before-from-last", "Subject: Hi\r\nFrom: a@x.org\r\n\rFrom: evil@bad.example\r\n\r\nbody\r\n"],
  ["vt-before-from", "Subject: Hi\r\n\vFrom: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n"],
  ["ff-before-from", "Subject: Hi\r\n\fFrom: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n"],
  ["nbsp-before-from", "Subject: Hi\r\n From: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n"],
  ["line-separator-before-from", "Subject: Hi\r\n From: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n"],
  ["nul-before-from", "Subject: Hi\r\n\u0000From: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n"],
  ["bom-before-reply-to", "From: a@x.org\r\n﻿Reply-To: evil@bad.example\r\n\r\nbody\r\n"],
  ["bom-before-subject", "From: a@x.org\r\n﻿Subject: Urgent\r\nSubject: Hello\r\n\r\nbody\r\n"],
  ["crcrlf-throughout", "From: a@x.org\r\r\nSubject: Hi\r\r\n\r\r\nReply-To: evil@bad.example\r\r\nbody\r\r\n"],
  ["crcrlf-throughout-from-in-body", "From: a@x.org\r\r\nSubject: Hi\r\r\n\r\r\nFrom: evil@bad.example\r\r\nbody\r\r\n"],
  ["crcrlf-end-then-clean-line", "From: a@x.org\r\nSubject: Hi\r\n\r\r\nReply-To: evil@bad.example\r\n\r\nReply-To: past@clean.example\r\n"],
  ["ff-end", "From: a@x.org\r\n\f\r\nReply-To: evil@bad.example\r\n\r\nbody\r\n"],
  ["blank-line-under-a-field-folds", "From: Ada <ada@example.org>\r\n \r\nReply-To: list@lists.example\r\nSubject: Hello\r\n\r\nBody text\r\n"],
  ["tab-line-under-a-field-folds", "From: Ada <ada@example.org>\r\n\t\r\nReply-To: list@lists.example\r\nSubject: Hello\r\n\r\nBody text\r\n"],
  ["blank-line-under-no-field-ends", "From: a@x.org\r\njunk line\r\n \r\nFrom: evil@bad.example\r\n\r\nbody\r\n"],
  ["blank-line-at-the-top-ends", " \r\nFrom: evil@bad.example\r\n\r\nbody\r\n"],
  ["empty-line-at-the-top", "\r\nFrom: evil@bad.example\r\n\r\nbody\r\n"],
  ["fold-at-the-top", " From: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n"],
  ["field-in-a-fold-under-junk", "From: a@x.org\r\njunk line\r\n Reply-To: evil@bad.example\r\n\r\nbody\r\n"],
  ["field-in-a-fold-of-the-subject", "From: a@x.org\r\nSubject: Re: hi\r\n From: evil@bad.example\r\n\r\nbody\r\n"],
  ["clean-end-then-from-in-body", H + "\r\nFrom: someone@else.example\r\nforwarded text\r\n"],
  ["lone-lf-in-crlf-ends", "From: a@x.org\r\n\nReply-To: evil@bad.example\r\n\r\nbody\r\n"],
  ["lf-only", "From: a@x.org\nSubject: Hi\n\nReply-To: body@x.example\n"],
  ["lone-cr-in-a-line", "From: a@x.org\rReply-To: evil@bad.example\r\nSubject: Hi\r\n\r\nbody\r\n"],
  ["from-twice", "From: first@x.org\r\nFrom: second@y.org\r\n\r\nbody\r\n"],
  ["from-twice-in-other-case", "From: first@x.org\r\nFROM: second@y.org\r\n\r\nbody\r\n"],
  ["blank-before-colon", "From : a@x.org\r\nSubject\t: s\r\nReply-To \t: list@lists.example\r\n\r\nbody\r\n"],
  ["name-only-starts-the-same", "From: a@x.org\r\nFrom-X: no\r\nX-From: no\r\nReply-Tox: no\r\n\r\nbody\r\n"],
  ["control-in-a-name", "Fr\u0001om: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n"],
  ["leading-colons", "::From: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n"],
  ["space-inside-a-name", "Reply To: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n"],
  ["folded-to", "From: a@x.org\r\nTo: b@example.org,\r\n c@example.org,\r\n\td@example.org\r\nSubject: s\r\n\r\nbody\r\n"],
  ["header-alone", "Subject: Hallo\r\nFrom: a@x.org\r\nContent-Type: text/plain\r\n"],
  ["last-line-without-a-line-feed", "From: a@x.org\r\nSubject: Hallo"],
  ["empty", ""],
  ["utf8-subject", "From: a@x.org\r\nSubject: Grüße aus Köln\r\n\r\nbody\r\n"],
  ["encoded-subject-twice", "From: a@x.org\r\nSubject: =?utf-8?B?SGk=?=\r\nSubject: second\r\n\r\nbody\r\n"],
  ["line-of-blanks-under-to-then-from", "From: a@x.org\r\nTo: me@example.org\r\n \r\nFrom: evil@bad.example\r\n\r\nbody\r\n"],
  ["cr-blank-line-ends", "From: a@x.org\r\n\r \r\nReply-To: evil@bad.example\r\n\r\nbody\r\n"],
  ["vt-line-is-no-end", "From: a@x.org\r\n\v\r\nReply-To: list@lists.example\r\n\r\nbody\r\n"],
  ["blanks-then-colon-is-no-field-ff", "From: a@x.org\r\n\f :\r\n \r\nReply-To: evil@bad.example\r\n\r\nbody\r\n"],
  ["blanks-then-colon-is-no-field-cr", "From: a@x.org\r\n\r\t:\r\n\t\r\nReply-To: evil@bad.example\r\n\r\nbody\r\n"],
  // A fold under a field continues it (RFC 5322 2.2.3): a name at its start is part of the value (review 1, H1).
  ["fold-begins-with-to-under-a-field", "Subject: s\r\n To: x\r\nTo: me@x.org\r\n\r\nbody\r\n"],
  ["fold-begins-with-from-under-a-field", "X:a\r\n\tFrom:b\r\nFrom: ada@x.org\r\n\r\nbody\r\n"],
  ["fold-begins-with-reply-to-under-a-field", "From: a@x.org\r\nX-Note: n\r\n\tReply-To: r@x.org\r\nReply-To: list@lists.example\r\n\r\nbody\r\n"],
  // What follows a lone carriage return in a fold is a line of its own for a reader that ends lines there.
  ["lone-cr-in-a-fold-of-the-subject", "Subject: hi\r\n x\rFrom: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n"],
  // Signature and relay heads as signers and relays fold them (review 1, F5): no field of them is uncertain.
  ...SIGNED_AND_RELAYED,
  // Bytes that are no valid UTF-8 (review 1, F4), where a name, a value or a line end would be.
  ["invalid-ff-before-from", bytesOf("Subject: Hi\r\n", "ff", "From: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n")],
  ["invalid-half-bom-before-from", bytesOf("Subject: Hi\r\n", "efbb", "From: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n")],
  ["invalid-surrogate-before-from", bytesOf("Subject: Hi\r\n", "eda080", "From: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n")],
  ["invalid-overlong-in-a-name", bytesOf("Fr", "c0af", "om: evil@bad.example\r\nFrom: a@x.org\r\n\r\nbody\r\n")],
  ["invalid-cut-sequence-in-a-value", bytesOf("From: Gr", "c3", " <a@x.org>\r\nSubject: s\r\n\r\nbody\r\n")],
  ["invalid-cut-emoji-at-a-line-end", bytesOf("From: a@x.org\r\nSubject: Hi ", "f09f98", "\r\nTo: me@x.org\r\n\r\nbody\r\n")],
  ["invalid-continuation-byte-line", bytesOf("From: a@x.org\r\n", "80", "\r\nReply-To: list@lists.example\r\n\r\nbody\r\n")],
  ["invalid-byte-in-a-fold", bytesOf("From: a@x.org\r\nSubject: s\r\n ", "ff", "From: evil@bad.example\r\n\r\nbody\r\n")],
];

function lcg(seed: number) {
  let s = seed >>> 0;
  return (n: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s % n;
  };
}
const PREFIX = ["", "", "", "", "﻿", "\r", "\v", "\f", " ", " ", "\t", " ", ":", "\u0000", "　"];
const NAME = ["", "", "from", "FROM", "To", "Reply-To", "reply-to", "Subject", "X-From", "From-X", "Fr\u0001om", "Reply To", "Date", "Cc"];
const SEP = [":", ":", ": ", " :", "\t:", "", " \t: "];
const VALUE = ["a@x.org", "Ada <ada@example.org>", "evil@bad.example", "=?utf-8?B?w6Q=?= <e@x.org>", "", "x\ry", "b@y.org,", "Grüße", "From: inner@x.org"];
const END = ["\r\n", "\r\n", "\r\n", "\n", "\r\r\n", "\r"];
const SPECIAL = ["", " ", "\t", "\f", "\r", " \t ", "\v", "junk line", " folded@z.org", "\t Reply-To: fold@x.org"];

function randomHead(r: (n: number) => number): string {
  let out = "";
  const lines = 1 + r(8);
  for (let i = 0; i < lines; i++) {
    const line = r(5) === 0 ? SPECIAL[r(SPECIAL.length)] : PREFIX[r(PREFIX.length)] + NAME[r(NAME.length)] + SEP[r(SEP.length)] + VALUE[r(VALUE.length)];
    out += line + END[r(END.length)];
  }
  if (r(3) !== 0) {
    out += ["\r\n", "\n", "\r\r\n", " \r\n", "\f\r\n", "\r \r\n"][r(6)];
    const body = r(3);
    for (let i = 0; i < body; i++) out += ["From: body@x.org", "Reply-To: body@y.org", "text", "", " "][r(5)] + END[r(END.length)];
  }
  return out;
}

/** The two tables as their files hold them. */
export function headerLinesTables(): { cases: string; fuzz: string } {
  const cases = CASES.map(([id, raw]) => entry(id, raw));
  const r = lcg(20261221);
  const fuzz = Array.from({ length: 2000 }, (_, i) => entry(`fuzz-${i}`, randomHead(r)));
  return {
    cases: JSON.stringify({
      $comment: "Header blocks and how both shells read them (readHeaderBlock in net/headerLines.ts, read_header_block in header_lines.rs): the fields by the strict rule (value unfolded, trimmed; of a repeated field the first), the uncertain fields, the length of the head in UTF-16 units, and the lines the desktop's Rust filter hands on for SUBJECT, FROM, TO and REPLY-TO (named_header_lines). A block that is no valid UTF-8 is written as rawHex (raw then shows it decoded). Written by packages/ui/src/testing/headerLinesTables.ts; read by headerLines.test.ts in both shells and by header_lines.rs; mail-kopf-feldname.",
      cases,
    }, null, 2) + "\n",
    fuzz: "{\n  \"$comment\": \"2000 seeded random header blocks (LCG seed 20261221) with how the web view reads each (readHeaderBlock) and the lines the Rust filter hands on (named_header_lines). Read by headerLines.test.ts in both shells and by header_lines.rs: both readers must agree on every block, and the Rust side also against mail-parser 1.0.5. Written by packages/ui/src/testing/headerLinesTables.ts; regenerate only together with a deliberate change to both readers.\",\n  \"cases\": [\n" + fuzz.map((c) => "    " + JSON.stringify(c)).join(",\n") + "\n  ]\n}\n",
  };
}
