/**
 * Mails whose text outside the HTML part carries what steers direction, and ordinary mails in scripts written right to
 * left (B7, review B7-14, rules 4 and 5): the gate of both shells shows them (`e2e/mailFieldsOrder.spec.ts` on the
 * desktop in Chromium and WebKit, `apps/mobile/e2e-prod/mailFieldsOrder.spec.ts` on the phone).
 *
 * Every field of a case from the wrong side is one a person reads in another order than it is written: a file
 * `report<RLO>fdp.exe` that reads "reportexe.pdf", a sender's name under an override, a phone number a mark turns round,
 * a word an isolate or an embedding turns. The app shows them as the mail has them, and the assistant leaves those
 * words out. The ordinary mails are the counter-check: subjects, names, plain text, dates, times, prices, phone numbers
 * and file names in Hebrew, Arabic, Persian and Urdu — with the marks Outlook, Gmail and Apple Mail write into them —
 * stand on screen as on `main`, and the assistant loses none of their words but those named. Two mails whose head is
 * long — 300 recipients, a subject of 450 words — leave the message in reach (rule 5).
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

/** 300 recipients, and a subject of 450 words (review B7-14, S-6). */
const MANY = Array.from({ length: 300 }, (_, n) => ({ name: `Member ${n + 1}`, address: `member${n + 1}@lists.example.org` }));
const LONG_SUBJECT = Array.from({ length: 450 }, (_, n) => `word${n + 1}`).join(" ");

export const FIELD_CASES: FieldCase[] = [
  {
    id: "override",
    steered: true,
    subject: `Invoice${RLO}fdp.exe${PDF} due`,
    from: { name: `${RLO}anaD${PDF} Levi`, address: "dana@example.org" },
    to: [{ name: `${RLO}oB${PDF}`, address: "bo@example.org" }, { name: "Ann", address: "ann@example.org" }],
    // A line break the reader keeps ends the isolate before it; the PDI after the override then closes nothing.
    text: `Your code: ${RLO}4711-0815${PDF}\nRef ${LRO}שלום${PDF} end\nPIN ${RLI}x\n${RLO}${PDI}1-9-8-4\n`,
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
  // The marks mail programs write (review B7-14, S-5 and rule 4 (a)): around a number in a sentence written right to
  // left (Gmail, Outlook), after punctuation (Outlook), and none (Apple Mail writes the direction into its HTML part).
  {
    id: "marks-urdu-phone",
    steered: false,
    subject: `رابطہ ${LRM}0300-1234567${LRM} پر`,
    from: { name: `علی${RLM} خان`, address: "ali@example.pk" },
    to: [{ name: "Sana", address: "sana@example.pk" }],
    text: `فون ${LRM}0300-1234567${LRM}\nقیمت ${LRM}1,500${LRM} روپے\n`,
    file: `رسید ${LRM}12${LRM}.pdf`,
  },
  {
    id: "marks-arabic-phone",
    steered: false,
    subject: `طلب رقم ${LRM}784512${LRM}${RLM}.`,
    from: { name: "أحمد علي", address: "ahmad@example.com" },
    to: [{ name: `سارة${RLM}`, address: "sara@example.com" }],
    text: `الهاتف ${LRM}+966 55 123 4567${LRM}\nالإصدار ${LRM}2.4.1${LRM}\n`,
    file: `فاتورة ${LRM}12${LRM}.pdf`,
  },
  {
    id: "marks-hebrew-date",
    steered: false,
    subject: `מועד: ${LRM}01/12/2026 10:30${LRM}${RLM}!`,
    from: { name: `דנה${RLM} כהן`, address: "dana@example.co.il" },
    to: [{ name: "Bo", address: "bo@example.org" }],
    text: `מועד: ${LRM}01/12/2026 10:30${LRM} (GMT+2)${RLM}!\nהזמנה ${LRM}4711-0815${LRM}${RLM}.\n`,
    file: `סיכום ${LRM}2026${LRM}.pdf`,
  },
  {
    id: "marks-persian-date",
    steered: false,
    subject: `جلسه ${LRM}10:30${LRM} فردا`,
    from: { name: `مریم${RLM}`, address: "maryam@example.ir" },
    to: [{ name: "Ali", address: "ali@example.org" }],
    text: `تاریخ ${LRM}1405/09/10${LRM}\nشماره ${LRM}0912 345 6789${LRM}\n`,
    file: `گزارش ${LRM}1405${LRM}.pdf`,
  },
  {
    id: "apple-hebrew",
    steered: false,
    subject: "טיסה ב-06:15 מטרמינל 3",
    from: { name: "Dana Levi", address: "dana@example.co.il" },
    to: [{ name: "Bo", address: "bo@example.org" }],
    text: "שלום,\nהטיסה ב-06:15 מטרמינל 3.\nגרסה 2.4.1-beta\n",
    file: "כרטיס 06-15.pdf",
  },
  {
    id: "long-names",
    steered: false,
    subject: "Names longer than a line",
    from: { name: Array.from({ length: 40 }, (_, n) => `Name${n + 1}`).join(" "), address: "names@example.org" },
    to: [{ name: "Bo", address: "bo@example.org" }],
    text: "The sender's name and the file's name are longer than the reader is wide.\n",
    file: `${Array.from({ length: 30 }, (_, n) => `part${n + 1}`).join("-")}.pdf`,
  },
  {
    // Names without a place to break (review B7-15, N-1): the phone, as the desktop, shows them whole, wrapped.
    id: "unbroken-names",
    steered: false,
    subject: "Names without a break",
    from: { name: `Sender${"x".repeat(150)}End`, address: "unbroken@example.org" },
    to: [{ name: "Bo", address: "bo@example.org" }],
    text: "The sender's name and the file's name have no place to break.\n",
    file: `File${"y".repeat(180)}End.pdf`,
  },
  {
    id: "many-recipients",
    steered: false,
    subject: "Round mail to the list",
    from: { name: "Anna", address: "anna@example.org" },
    to: MANY,
    text: "BODYWORD one: please forward the invoice to accounts.\n",
    file: "list.pdf",
  },
  {
    id: "long-subject",
    steered: false,
    subject: LONG_SUBJECT,
    from: { name: "Anna", address: "anna@example.org" },
    to: [{ name: "Bo", address: "bo@example.org" }],
    text: "BODYWORD two: the meeting moves to Friday.\n",
    file: "agenda.pdf",
  },
];

/** A person as a mail head writes them. */
export const headOf = (person: FieldPerson) => `${person.name} <${person.address}>`;
