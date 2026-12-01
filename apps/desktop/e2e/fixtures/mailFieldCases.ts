/**
 * Mails whose text outside the HTML part carries what steers direction, and ordinary mails in scripts written right to
 * left (B7, review B7-13, S-3): the gate of both shells shows them (`e2e/mailFieldsOrder.spec.ts` on the desktop in
 * Chromium and WebKit, `apps/mobile/e2e-prod/mailFieldsOrder.spec.ts` on the phone).
 *
 * Every field of a case from the wrong side is one a person would read in another order than it is written while the
 * characters that steer it stay in the text: a file `report<RLO>fdp.exe` that reads "reportexe.pdf", a sender's name
 * under an override, a phone number a mark turns round, a word an isolate or an embedding turns. The ordinary mails
 * are the counter-check: subjects, names, plain text, dates, times, prices, phone numbers and file names in Hebrew,
 * Arabic, Persian and Urdu — with the marks a mail program writes into them, too — lose no word and no number.
 */

// Built at run time: a character that steers direction is never written into a source file as itself.
const c = (code: number) => String.fromCharCode(code);
const ALM = c(0x061c);
const LRM = c(0x200e);
const RLM = c(0x200f);
const RLE = c(0x202b);
const PDF = c(0x202c);
const LRO = c(0x202d);
const RLO = c(0x202e);
const RLI = c(0x2067);
const FSI = c(0x2068);
const PDI = c(0x2069);
const ZWNJ = c(0x200c);

export interface FieldPerson {
  name: string;
  address: string;
}

export interface FieldCase {
  id: string;
  /** A case from the wrong side: without the rule a person reads one of its words in another order. */
  steered: boolean;
  subject: string;
  from: FieldPerson;
  to: FieldPerson[];
  text: string;
  file: string;
}

export const FIELD_CASES: FieldCase[] = [
  {
    id: "override",
    steered: true,
    subject: `Invoice${RLO}fdp.exe${PDF} due`,
    from: { name: `${RLO}anaD${PDF} Levi`, address: "dana@example.org" },
    to: [{ name: `${RLO}oB${PDF}`, address: "bo@example.org" }, { name: "Ann", address: "ann@example.org" }],
    text: `Your code: ${RLO}4711-0815${PDF}\nRef ${LRO}שלום${PDF} end\n`,
    file: `report${RLO}fdp.exe${PDF}`,
  },
  {
    id: "marks-digits",
    steered: true,
    subject: `Order 030${RLM}-1234 v1${ALM}2-3`,
    from: { name: `Shop 12${ALM}-34`, address: "shop@example.org" },
    to: [{ name: `Desk 7${RLM}-8`, address: "desk@example.org" }],
    text: `Phone 030${RLM}-1234567\nDate 2026${RLM}-12${RLM}-01\nRoom ${RLE}a-1${PDF} now\n`,
    file: `scan12${ALM}-34.pdf`,
  },
  {
    id: "isolates-embeddings",
    steered: true,
    subject: `Re${RLI}x.${PDI}y code ab${RLE}c-d${PDF}e`,
    from: { name: `${LRO}דנה כהן${PDF}`, address: "dana@example.co.il" },
    to: [{ name: `Ref${FSI}ש.${PDI}1`, address: "ref@example.org" }],
    text: `ID ab${RLI}c-${PDI}d\nKey ${RLE}x1-2${PDF}\n`,
    file: `photo${RLI}gpj.${PDI}x`,
  },
  {
    id: "ordinary-hebrew",
    steered: false,
    subject: "פגישה מחר ב-10:30 בחדר 3",
    from: { name: "דנה כהן", address: "dana@example.co.il" },
    to: [{ name: "Bo", address: "bo@example.org" }],
    text: "שלום,\nהפגישה מחר ב-10:30.\nטלפון: 03-1234567\nתאריך: 1.12.2026\nמחיר: 100 - 200 ש\"ח\n",
    file: "חשבונית 2026.pdf",
  },
  {
    id: "ordinary-hebrew-marks",
    steered: false,
    subject: `תודה${RLM}! הזמנה 4711${RLM}.`,
    from: { name: `${RLM}משה${RLM}`, address: "moshe@example.co.il" },
    to: [{ name: `${LRM}Anna${LRM}`, address: "anna@example.org" }],
    text: `שלום${RLM},\nמחיר: 100${RLM} ש"ח\nWindows 11${RLM} ו-Office 365${RLM}.\n`,
    file: `סיכום${RLM} 1.12.pdf`,
  },
  {
    id: "ordinary-arabic",
    steered: false,
    subject: "الاجتماع غدا الساعة 10:30",
    from: { name: "أحمد علي", address: "ahmad@example.com" },
    to: [{ name: "سارة", address: "sara@example.com" }],
    text: `مرحبا،\nالسعر ٣٢٠ ريال حتى 31/12/2026.\nالهاتف 050-123-4567\nالإصدار 2.4.1${ALM}\n`,
    file: "فاتورة 12.pdf",
  },
  {
    id: "ordinary-persian",
    steered: false,
    subject: "جلسه فردا ساعت ۱۰:۳۰",
    from: { name: "مریم", address: "maryam@example.ir" },
    to: [{ name: "Ali", address: "ali@example.org" }],
    text: `سلام،\nمی${ZWNJ}خواهم ساعت ۱۰ بیایم.\nقیمت ۲۵۰٬۰۰۰ تومان\nتاریخ ۱۴۰۵/۰۹/۱۰\n`,
    file: "گزارش ۱۴۰۵.pdf",
  },
  {
    id: "ordinary-urdu",
    steered: false,
    subject: "کل میٹنگ 10 بجے ہے",
    from: { name: "علی خان", address: "ali@example.pk" },
    to: [{ name: "Sana", address: "sana@example.pk" }],
    text: "السلام علیکم،\nقیمت 1,500 روپے\nفون 0300-1234567\n",
    file: "رسید.pdf",
  },
];

/** A person as a mail head writes them. */
export const headOf = (person: FieldPerson) => `${person.name} <${person.address}>`;
