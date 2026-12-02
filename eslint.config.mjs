import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import regexp from "eslint-plugin-regexp";
import globals from "globals";
import tseslint from "typescript-eslint";

// Local flat-config plugin. Guards the exact footgun behind the v0.3.0
// production white-screen: searchSnippet.tsx read `VaultQueryService.SNIPPET_MARK_START`
// at module top level, and in the bundled build this module evaluated before
// VaultQueryService initialized (module ordering differs from the Vite dev
// server), throwing at startup. The rule flags eager (module-init-time) reads of
// SCREAMING_SNAKE statics off an imported binding — read them lazily instead.
const plainvaPlugin = {
  rules: {
    "no-real-clock-in-tests": {
      meta: {
        type: "problem",
        docs: {
          description:
            "End-to-end tests run on the fixed test clock and zone (stability plan R9): the page clock starts at TEST_NOW, and the runner side reads the same moment through testNow().",
        },
        schema: [],
        messages: {
          clock:
            "'{{what}}' on the runner side of an E2E test reads the real clock, which the page does not run on. Use testNow() from the shared clockedTest module (a test about the real clock: test.use({ testClock: \"real\" }) and realDateNow() from scripts/test-clock.mjs, with the reason).",
          import:
            "Import `test` from the app's clockedTest module, not from @playwright/test: only that `test` puts the page on the fixed test clock (stability plan R9).",
        },
      },
      create(context) {
        // Code inside a function handed to the page runs in the browser, on the
        // page clock that the shared `test` fixed — that is the clock to use there.
        const PAGE_SIDE = new Set(["addInitScript", "evaluate", "evaluateHandle", "evaluateAll", "waitForFunction", "$eval", "$$eval"]);
        function onPageSide(node) {
          for (let cur = node.parent; cur; cur = cur.parent) {
            if ((cur.type === "ArrowFunctionExpression" || cur.type === "FunctionExpression") && cur.parent && cur.parent.type === "CallExpression" && cur.parent.arguments.includes(cur)) {
              const callee = cur.parent.callee;
              if (callee.type === "MemberExpression" && !callee.computed && callee.property.type === "Identifier" && PAGE_SIDE.has(callee.property.name)) return true;
            }
          }
          return false;
        }
        const isDate = (n) => n && n.type === "Identifier" && n.name === "Date";
        return {
          ImportDeclaration(node) {
            if (node.source.value !== "@playwright/test" || node.importKind === "type") return;
            for (const spec of node.specifiers) {
              if (spec.type === "ImportSpecifier" && spec.importKind !== "type" && spec.imported.name === "test") context.report({ node: spec, messageId: "import" });
            }
          },
          NewExpression(node) {
            if (isDate(node.callee) && node.arguments.length === 0 && !onPageSide(node)) context.report({ node, messageId: "clock", data: { what: "new Date()" } });
          },
          CallExpression(node) {
            const c = node.callee;
            if (isDate(c) && !onPageSide(node)) context.report({ node, messageId: "clock", data: { what: "Date()" } });
            if (c.type === "MemberExpression" && !c.computed && isDate(c.object) && c.property.name === "now" && !onPageSide(node)) context.report({ node, messageId: "clock", data: { what: "Date.now()" } });
          },
        };
      },
    },
    "date-time-through-formatter": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Every date and time a person reads goes through packages/ui/src/lib/dateTimeFormat.ts (interface plan O2): the app language's words, the device's 12/24-hour setting, one shape per purpose. A place that writes (a file name, a template, a value for a field, text for the assistant) says so in a disable comment with its reason.",
        },
        schema: [],
        messages: {
          intl: "'{{what}}' formats a date or time of its own. Use formatDate/formatTime/formatDateTime/formatRelative from @plainva/ui (lib/dateTimeFormat.ts): the language's words, the device's 12/24-hour clock. A value that is written, not shown: disable this rule on the line with the reason after '--'.",
          locale: "'{{what}}' formats a date in the runtime's or a caller's own way, and never with the device's 12/24-hour setting. Use formatDate/formatTime/formatDateTime from @plainva/ui (lib/dateTimeFormat.ts).",
          dateFns: "date-fns '{{what}}' with a pattern that is not a fixed numeric machine format (e.g. \"yyyy-MM-dd\", \"HH:mm\"). For display use @plainva/ui's formatter; for a file name or a template, disable this rule on the line with the reason after '--'.",
          clock: "'{{what}}' makes a fixed 24-hour \"HH:mm\" value; shown to a person it ignores the device's 12/24-hour setting. Show it through formatMinuteOfDay from @plainva/ui.",
          kept: "'{{what}}' makes a clock time that is kept ({{where}}): it stays in the old 12/24-hour form when the device's setting changes. Keep the instant and format it when drawing, or put `hourCycle` from useDateTimeFormat in the hook's dependencies.",
        },
      },
      create(context) {
        const DATE_FNS_FORMATS = new Set(["format", "formatDistance", "formatDistanceStrict", "formatDistanceToNow", "formatDistanceToNowStrict", "formatRelative", "intlFormat", "intlFormatDistance", "lightFormat"]);
        // Value helpers of the shared UI that make a fixed "HH:mm" for fields and files.
        const CLOCK_VALUES = new Set(["minutesToHHMM", "minutesToTime"]);
        // A fixed numeric machine format: digits of year, month, day, 24-hour
        // hour, minute, second. No month NAME ("MMM"), no 12-hour clock ("h", "a").
        const isMachinePattern = (value) => /^[yMdHms\-:T._/ ]+$/.test(value) && !/MMM/.test(value);
        // The Intl constructors that format dates; any other use of Intl (numbers, collation, locales) is not this rule's.
        const INTL_DATE = new Set(["DateTimeFormat", "RelativeTimeFormat"]);
        // Date methods that make text of their own: in the runtime's words, or a fixed English one.
        const DATE_TEXT = new Set(["toDateString", "toTimeString", "toUTCString", "toGMTString"]);
        const LOCALE_TEXT = new Set(["toLocaleDateString", "toLocaleTimeString"]);
        const dateFnsLocals = new Map();
        const services = context.sourceCode.parserServices;
        const checker = services && services.program ? services.program.getTypeChecker() : null;
        const tsOf = (node) => (checker && services.esTreeNodeToTSNodeMap ? services.esTreeNodeToTSNodeMap.get(node) : undefined);
        const typesOf = (expr) => {
          const tsNode = tsOf(expr);
          if (!tsNode) return null;
          const type = checker.getNonNullableType(checker.getTypeAtLocation(tsNode));
          return type.isUnion() ? type.types : [type];
        };
        const isDate = (expr) => {
          if (expr.type === "NewExpression" && expr.callee.type === "Identifier" && expr.callee.name === "Date") return true;
          // `Date.prototype.toLocaleString` and its kin.
          if (expr.type === "MemberExpression" && !expr.computed && expr.property.type === "Identifier" && expr.property.name === "prototype" && expr.object.type === "Identifier" && expr.object.name === "Date") return true;
          const types = typesOf(expr);
          return !!types && types.every((t) => checker.typeToString(t) === "Date");
        };
        // A number's or a bigint's own toLocaleString (a count, a size) is no date.
        const isNumberLike = (expr) => {
          if (expr.type === "MemberExpression" && !expr.computed && expr.property.type === "Identifier" && expr.property.name === "prototype" && expr.object.type === "Identifier" && (expr.object.name === "Number" || expr.object.name === "BigInt")) return true;
          const types = typesOf(expr);
          if (!types) return false;
          // A literal (`3`, `3n`) counts as its base type; the wrappers `Number`, `BigInt` as numbers.
          return types.every((t) => ["number", "bigint", "Number", "BigInt"].includes(checker.typeToString(checker.getBaseTypeOfLiteralType(t))));
        };
        const propertyName = (member) => {
          if (!member.computed && member.property.type === "Identifier") return member.property.name;
          if (member.computed && member.property.type === "Literal" && typeof member.property.value === "string") return member.property.value;
          if (member.computed && member.property.type === "TemplateLiteral" && member.property.expressions.length === 0) return member.property.quasis[0].value.cooked;
          // A key held in a constant reads as its text.
          if (member.computed && member.property.type === "Identifier") return constantKey(member.property);
          return null;
        };
        // Attributes whose text a person reads or hears: a tooltip, a title, what a screen reader says.
        const SHOWN_ATTRIBUTE = (name) => name === "title" || name === "data-tip" || name === "alt" || name === "placeholder" || name.startsWith("aria-");
        const isTCall = (call) => {
          const c = call.callee;
          return (c.type === "Identifier" && c.name === "t") || (c.type === "MemberExpression" && !c.computed && c.property.type === "Identifier" && c.property.name === "t");
        };
        const shownAt = (node) => {
          // A JSX child, a shown attribute, or a value handed to i18next (`t("…", { time: … })`).
          // Any other JSX attribute is not shown as such: `initialStartTime={…}` or a
          // time input's `value` take the machine "HH:mm" on purpose.
          const parent = node.parent;
          if (!parent) return false;
          if (parent.type === "JSXExpressionContainer") {
            const holder = parent.parent;
            if (holder?.type !== "JSXAttribute") return true;
            const name = holder.name.type === "JSXIdentifier" ? holder.name.name : `${holder.name.namespace.name}:${holder.name.name.name}`;
            return SHOWN_ATTRIBUTE(name);
          }
          if (parent.type === "Property" && parent.value === node && parent.parent.type === "ObjectExpression") {
            const call = parent.parent.parent;
            return !!call && call.type === "CallExpression" && call.arguments.includes(parent.parent) && isTCall(call);
          }
          return false;
        };
        // Shown where it is, or through the variable it is kept in.
        const shownByCall = (node) => {
          if (shownAt(node)) return true;
          const declarator = node.parent;
          if (declarator?.type !== "VariableDeclarator" || declarator.init !== node) return false;
          return context.sourceCode.getDeclaredVariables(declarator).some((variable) => variable.references.some((ref) => ref.identifier !== declarator.id && shownAt(ref.identifier)));
        };
        // Formatter functions whose text carries a clock time (12 or 24 hours).
        const CLOCK_TEXT = new Set(["formatTime", "formatDateTime", "formatMinuteOfDay", "formatMinuteRange", "formatTimeRange", "formatHourMark", "formatDateAndTime", "formatClockTime", "formatEventWhen"]);
        // Through a cast: `(d as unknown as { … })` is still `d`.
        const unwrapCast = (n) => {
          let inner = n;
          while (["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "TSTypeAssertion"].includes(inner.type)) inner = inner.expression;
          return inner;
        };
        // A key held in a constant (`const KEY = "x"; o[KEY]`): its text, or null where the rule cannot read it.
        const constantKey = (key) => {
          if (key.type !== "Identifier") return null;
          const declarator = declaratorOf(variableOf(key));
          if (!declarator || declarator.parent?.kind !== "const" || declarator.id.type !== "Identifier") return null;
          const init = declarator.init;
          if (init?.type === "Literal" && typeof init.value === "string") return init.value;
          if (init?.type === "TemplateLiteral" && init.expressions.length === 0) return init.quasis[0].value.cooked;
          return null;
        };
        // A string of code (`Function("return Intl")`) that names Intl or a date's own text.
        const stringMentionsDates = (call) =>
          call.arguments.some((a) => (a.type === "Literal" && typeof a.value === "string" && /Intl|toLocale/.test(a.value)) || (a.type === "TemplateLiteral" && a.quasis.some((q) => /Intl|toLocale/.test(q.value.cooked ?? ""))));
        const isFunction = (n) => n.type === "ArrowFunctionExpression" || n.type === "FunctionExpression";
        const hookOf = (call) => {
          const c = call.callee;
          if (c.type === "Identifier") return c.name;
          if (c.type === "MemberExpression" && !c.computed && c.property.type === "Identifier") return c.property.name;
          return null;
        };
        // The variable a name stands for, through the scopes (null for a global).
        const variableOf = (id) => {
          for (let scope = context.sourceCode.getScope(id); scope; scope = scope.upper) {
            const found = scope.set.get(id.name);
            if (found) return found;
          }
          return null;
        };
        // The declarator a variable comes from (`const x = …`, `const { x } = …`), or null.
        const declaratorOf = (variable) => {
          const def = variable?.defs?.[0];
          return def && def.type === "Variable" && def.node.type === "VariableDeclarator" ? def.node : null;
        };
        const isHookCall = (n) => !!n && n.type === "CallExpression" && hookOf(n) === "useDateTimeFormat";
        // The formatter useDateTimeFormat hands out: its members that make a clock text.
        const HOOK_CLOCK = new Set(["time", "minuteOfDay", "minuteRange", "timeRange", "hourMark", "dateTime"]);
        // `const fmt = useDateTimeFormat()`: the variable holds the formatter (it changes with the hour cycle).
        const isFormatterVariable = (variable) => {
          const declarator = declaratorOf(variable);
          return !!declarator && declarator.id.type === "Identifier" && isHookCall(declarator.init);
        };
        // `const { hourCycle, time } = useDateTimeFormat()`: the name is the hook's member `key`.
        const isHookMember = (variable, keys) => {
          const declarator = declaratorOf(variable);
          if (!declarator || declarator.id.type !== "ObjectPattern" || !isHookCall(declarator.init)) return false;
          return declarator.id.properties.some((prop) => prop.type === "Property" && prop.value.type === "Identifier" && prop.value.name === variable.name && prop.key.type === "Identifier" && keys.has(prop.key.name));
        };
        // A call that makes a clock text, under any name: the formatter's own name, a namespace's member
        // (`F.formatTime`), an alias (`const ft = formatTime`), or a member of useDateTimeFormat's formatter
        // (`fmt.time`, `const { time } = useDateTimeFormat()`). Answers its name and the variable that, named among
        // a hook's dependencies, follows the hour cycle (the formatter or its member); null for any other call.
        const clockCall = (call) => {
          const c = call.callee;
          if (c.type === "Identifier") {
            const variable = variableOf(c);
            if (CLOCK_TEXT.has(c.name) && !isHookMember(variable, HOOK_CLOCK)) return { name: c.name, follows: null };
            if (isHookMember(variable, HOOK_CLOCK)) return { name: c.name, follows: variable };
            const declarator = declaratorOf(variable);
            if (declarator && declarator.id.type === "Identifier" && declarator.init?.type === "Identifier" && CLOCK_TEXT.has(declarator.init.name)) return { name: `${c.name} (${declarator.init.name})`, follows: null };
            if (declarator && declarator.id.type === "Identifier" && declarator.init?.type === "MemberExpression" && CLOCK_TEXT.has(propertyName(declarator.init) ?? "")) return { name: `${c.name} (${propertyName(declarator.init)})`, follows: null };
            return null;
          }
          if (c.type !== "MemberExpression") return null;
          const name = propertyName(c);
          if (!name) return null;
          if (c.object.type === "Identifier" && HOOK_CLOCK.has(name)) {
            const variable = variableOf(c.object);
            if (isFormatterVariable(variable)) return { name: `${c.object.name}.${name}`, follows: variable };
          }
          if (CLOCK_TEXT.has(name)) return { name, follows: null };
          return null;
        };
        // The dependencies follow the hour cycle: `hourCycle` from useDateTimeFormat (destructured, or a member of its
        // formatter), the formatter itself, or the very member that formats. Any other `hourCycle` is a name, not the cycle.
        const depsNameTheCycle = (call, follows) => {
          const deps = call.arguments[1];
          if (!deps || deps.type !== "ArrayExpression") return false;
          return deps.elements.some((e) => {
            if (!e) return false;
            if (e.type === "Identifier") {
              const variable = variableOf(e);
              return (!!follows && variable === follows) || isFormatterVariable(variable) || isHookMember(variable, new Set(["hourCycle"]));
            }
            return e.type === "MemberExpression" && propertyName(e) === "hourCycle" && e.object.type === "Identifier" && isFormatterVariable(variableOf(e.object));
          });
        };
        // A name bound outside every function: what is put into it outlives the drawing.
        const isModuleBinding = (n) => {
          if (n.type !== "Identifier") return false;
          const variable = variableOf(n);
          return !!variable && (variable.scope.type === "module" || variable.scope.type === "global");
        };
        const isProvider = (element) => element?.type === "JSXOpeningElement" && element.name.type === "JSXMemberExpression" && element.name.property.name === "Provider";
        // Where a clock text made here is kept beyond the drawing: a hook's
        // result or state, a React setter, a map. Null where it is made while
        // drawing (or in a function that runs later, which formats then).
        const keptWhere = (node, follows) => {
          let child = node;
          for (let p = node.parent; p; child = p, p = p.parent) {
            if (p.type === "CallExpression" && p.callee !== child) {
              const c = p.callee;
              // A toast says it once, like a notification: a message of that moment, not a view that stays.
              if ((c.type === "Identifier" && c.name === "toast") || (c.type === "MemberExpression" && c.object.type === "Identifier" && c.object.name === "toast")) return null;
              if (c.type === "Identifier" && /^set[A-Z]/.test(c.name)) return `handed to ${c.name}`;
              const member = c.type === "MemberExpression" ? propertyName(c) : null;
              if (member === "set") return "put into a map";
              // Into a list that lives outside every function.
              if ((member === "push" || member === "unshift" || member === "splice") && isModuleBinding(c.object)) return "put into a list kept beyond the drawing";
              // The first value of a state, a ref or a reducer: made once, kept after.
              const hook = hookOf(p);
              if (hook === "useState") return "a state's first value";
              if (hook === "useRef") return "a ref's first value";
              if (hook === "useReducer") return "a reducer's first value";
            }
            if (p.type === "NewExpression" && p.arguments.includes(child) && p.callee.type === "Identifier" && ["Map", "Set", "WeakMap"].includes(p.callee.name)) return "put into a map";
            // What a context provides is read by every component below, which does not draw again with the clock.
            if (p.type === "JSXAttribute" && p.name.type === "JSXIdentifier" && p.name.name === "value" && isProvider(p.parent)) return "a context's value";
            if (p.type === "AssignmentExpression" && p.right === child && p.left.type === "MemberExpression" && propertyName(p.left) === "current") return "a ref's value";
            if (isFunction(p)) {
              const call = p.parent;
              if (call && call.type === "CallExpression" && call.arguments[0] === p) {
                const hook = hookOf(call);
                if (hook === "useMemo" || hook === "useEffect" || hook === "useLayoutEffect") return depsNameTheCycle(call, follows) ? null : `in ${hook} without hourCycle`;
                if (hook === "useState") return "a state's first value";
                if (hook === "useReducer") return "a reducer's first value";
              }
              // A function handed to a call runs now (map, then, an immediately called one): look further out.
              const runsNow = call && call.type === "CallExpression" && (call.callee === p || call.arguments.includes(p));
              if (!runsNow) return null;
            }
          }
          return null;
        };
        // An expression that IS the global Intl: the name itself, or `globalThis.Intl` / `window.Intl` / `self.Intl`.
        const intlUses = [];
        // What is done with Intl: `Intl.X` for X a date formatter is allowed only to ask the runtime
        // (`new Intl.DateTimeFormat(…).resolvedOptions()`) or which locales it knows; Intl handed on as a value
        // (a variable, a destructuring, an argument) is a formatter the rule cannot follow, and is reported.
        const checkIntl = (use) => {
          // Through a cast: `(Intl as …).ListFormat` is still Intl.
          let intl = use;
          while (intl.parent && ["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "TSTypeAssertion"].includes(intl.parent.type) && intl.parent.expression === intl) intl = intl.parent;
          const parent = intl.parent;
          if (parent?.type === "MemberExpression" && parent.object === intl) {
            const name = propertyName(parent);
            if (name === null) return context.report({ node: parent, messageId: "intl", data: { what: "Intl[…]" } });
            if (!INTL_DATE.has(name)) return;
            const use = parent.parent;
            if (use && (use.type === "NewExpression" || use.type === "CallExpression") && use.callee === parent) {
              const asked = use.parent;
              if (asked?.type === "MemberExpression" && asked.object === use && propertyName(asked) === "resolvedOptions") return;
            }
            if (use?.type === "MemberExpression" && use.object === parent && propertyName(use) === "supportedLocalesOf") return;
            return context.report({ node: parent, messageId: "intl", data: { what: `Intl.${name}` } });
          }
          context.report({ node: intl, messageId: "intl", data: { what: "Intl" } });
        };
        const symbolFromDateFns = (calleeName) => {
          // The symbol behind a call, through imports, namespaces and re-exports of one's own.
          const tsNode = tsOf(calleeName);
          if (!tsNode) return null;
          let symbol = checker.getSymbolAtLocation(tsNode);
          if (!symbol) return null;
          try {
            // An import or a re-export: the symbol it stands for.
            const target = checker.getAliasedSymbol(symbol);
            if (target?.declarations?.length) symbol = target;
          } catch {
            // Not an alias: the symbol itself.
          }
          const file = symbol.declarations?.[0]?.getSourceFile().fileName ?? "";
          return /[\\/]date-fns[\\/]/.test(file) && DATE_FNS_FORMATS.has(symbol.name) ? symbol.name : null;
        };
        const dateFnsName = (callee) => {
          const name = callee.type === "Identifier" ? callee : callee.type === "MemberExpression" && !callee.computed ? callee.property : null;
          if (!name) return null;
          if (checker) return symbolFromDateFns(name);
          return callee.type === "Identifier" ? (dateFnsLocals.get(callee.name) ?? null) : null;
        };
        return {
          ImportDeclaration(node) {
            if (typeof node.source.value !== "string" || !/^date-fns(\/|$)/.test(node.source.value) || node.importKind === "type") return;
            for (const spec of node.specifiers) {
              if (spec.type === "ImportSpecifier" && spec.importKind !== "type" && DATE_FNS_FORMATS.has(spec.imported.name)) dateFnsLocals.set(spec.local.name, spec.imported.name);
            }
          },
          NewExpression(node) {
            if (node.callee.type === "Identifier" && node.callee.name === "Function" && stringMentionsDates(node)) context.report({ node, messageId: "intl", data: { what: "new Function(…)" } });
          },
          MemberExpression(node) {
            const name = propertyName(node);
            // A key the rule cannot read (`d["toLocale" + "TimeString"]`, `globalThis["In" + "tl"]`): on a date or on the
            // global object it may be any of the formatting ways, so it is reported as one.
            if (name === null && node.computed) {
              if (isDate(unwrapCast(node.object))) context.report({ node, messageId: "locale", data: { what: "date[…]" } });
              else if (unwrapCast(node.object).type === "Identifier" && ["globalThis", "window", "self"].includes(unwrapCast(node.object).name)) context.report({ node, messageId: "intl", data: { what: `${unwrapCast(node.object).name}[…]` } });
            }
            if (name === "Intl" && node.object.type === "Identifier" && ["globalThis", "window", "self"].includes(node.object.name)) intlUses.push(node);
            if (name && LOCALE_TEXT.has(name)) {
              context.report({ node, messageId: "locale", data: { what: name } });
            } else if (name === "toLocaleString" && !isNumberLike(node.object)) {
              // Anything that is not surely a number may be a date: an `any`, a `Date | number`.
              context.report({ node, messageId: "locale", data: { what: isDate(node.object) ? "Date.toLocaleString" : "toLocaleString" } });
            } else if (name && DATE_TEXT.has(name) && isDate(node.object) && node.parent?.type === "CallExpression" && node.parent.callee === node && shownByCall(node.parent)) {
              // Compared ("same day?") or written (a mail's Date header) it is a machine value; shown, it is English of its own.
              context.report({ node, messageId: "locale", data: { what: `Date.${name}` } });
            }
          },
          CallExpression(node) {
            const callee = node.callee;
            // `String(date)`: the runtime's own English text of a date.
            if (callee.type === "Identifier" && callee.name === "String" && node.arguments.length === 1 && node.arguments[0].type !== "SpreadElement" && isDate(node.arguments[0]) && shownByCall(node)) {
              context.report({ node, messageId: "locale", data: { what: "String(date)" } });
            }
            const dateFns = dateFnsName(callee);
            if (dateFns) {
              const pattern = node.arguments[1];
              const machine = pattern && pattern.type === "Literal" && typeof pattern.value === "string" && isMachinePattern(pattern.value);
              if (!machine) context.report({ node, messageId: "dateFns", data: { what: dateFns } });
            }
            const clock = clockCall(node);
            if (clock) {
              const where = keptWhere(node, clock.follows);
              if (where) context.report({ node, messageId: "kept", data: { what: clock.name, where } });
            }
            // `Reflect.get(date, "toLocaleString")` / `Reflect.apply(date.toLocale…, …)`: a date's own text by another way.
            if (callee.type === "MemberExpression" && callee.object.type === "Identifier" && callee.object.name === "Reflect" && ["get", "apply"].includes(propertyName(callee) ?? "")) {
              const [target, key] = node.arguments;
              const named = key?.type === "Literal" && typeof key.value === "string" ? key.value : null;
              if (target && target.type !== "SpreadElement" && isDate(unwrapCast(target)) && (named === null || named === "toLocaleString" || LOCALE_TEXT.has(named) || DATE_TEXT.has(named))) {
                context.report({ node, messageId: "locale", data: { what: `Reflect.${propertyName(callee)}(date, …)` } });
              }
            }
            // `Function("return Intl")()`: code in a string the rule cannot read.
            if (callee.type === "Identifier" && callee.name === "Function" && stringMentionsDates(node)) context.report({ node, messageId: "intl", data: { what: "Function(…)" } });
            if (callee.type === "Identifier" && CLOCK_VALUES.has(callee.name) && shownByCall(node)) {
              context.report({ node, messageId: "clock", data: { what: callee.name } });
            }
          },
          TemplateLiteral(node) {
            // `${date}` shown: the runtime's own English text of a date.
            if (!shownByCall(node)) return;
            for (const expression of node.expressions) {
              if (isDate(expression)) context.report({ node: expression, messageId: "locale", data: { what: "`${date}`" } });
            }
          },
          "Program:exit"(program) {
            // The global Intl: an unresolved name, or the implicit global a TypeScript lib declares.
            let scope = context.sourceCode.getScope(program);
            while (scope.upper) scope = scope.upper;
            const seen = new Set();
            for (const ref of [...scope.through, ...(scope.set.get("Intl")?.references ?? [])]) {
              // A type (`Intl.NumberFormat` as a parameter's type) formats nothing.
              if (ref.isValueReference === false) continue;
              if (ref.identifier.name === "Intl" && !seen.has(ref.identifier)) {
                seen.add(ref.identifier);
                intlUses.push(ref.identifier);
              }
            }
            for (const use of intlUses) checkIntl(use);
          },
        };
      },
    },
    "no-top-level-imported-static-read": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Disallow reading a CONSTANT-style static member off an imported binding at module-init time (production bundle ordering can leave the import uninitialized).",
        },
        schema: [],
        messages: {
          eager:
            "Do not read '{{object}}.{{property}}' from an imported binding at module top level: in the production bundle this module can evaluate before '{{object}}' is initialized (module ordering differs from the Vite dev server), throwing at startup. Read it lazily inside a function/getter instead (v0.3.0 white-screen: searchSnippet.tsx).",
        },
      },
      create(context) {
        const importedNames = new Set();

        // A member read is "eager" when it runs while the module initializes —
        // module top level, a top-level declaration's initializer, or a static
        // class-field initializer. Crossing any function boundary on the way up
        // to Program means the read is deferred to call time, which is safe.
        function isEager(node) {
          let cur = node.parent;
          while (cur && cur.type !== "Program") {
            if (
              cur.type === "FunctionDeclaration" ||
              cur.type === "FunctionExpression" ||
              cur.type === "ArrowFunctionExpression"
            ) {
              return false;
            }
            cur = cur.parent;
          }
          return true;
        }

        function recordImport(node) {
          // Type-only imports are erased at build time and cannot be read as
          // values, so they are never the footgun.
          if (node.importKind === "type") return;
          if (node.parent && node.parent.importKind === "type") return;
          importedNames.add(node.local.name);
        }

        return {
          ImportDefaultSpecifier: recordImport,
          ImportNamespaceSpecifier: recordImport,
          ImportSpecifier: recordImport,
          MemberExpression(node) {
            if (node.computed) return;
            if (node.object.type !== "Identifier") return;
            if (node.property.type !== "Identifier") return;
            // Only CONSTANT_CASE members — the class-static-constant shape. Keeps
            // the rule off ordinary camelCase property reads of imported objects.
            if (!/^[A-Z][A-Z0-9_]*$/.test(node.property.name)) return;
            if (!importedNames.has(node.object.name)) return;
            if (!isEager(node)) return;
            context.report({
              node,
              messageId: "eager",
              data: { object: node.object.name, property: node.property.name },
            });
          },
        };
      },
    },
  },
};

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/dist-e2e/**",
      "**/build/**",
      "**/target/**",
      "**/node_modules/**",
      "apps/desktop/src-tauri/**",
      "spikes/**",
      // Generated Playwright output (traces are minified bundles, not source).
      "**/test-results/**",
      "**/playwright-report/**",
      // Capacitor native projects (generated shells, not our source).
      "apps/mobile/android/**",
      "apps/mobile/ios/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "prefer-const": "off",
    },
  },
  {
    // Native WebDriver smoke (B2): mocha globals + node; not part of the app build.
    files: ["apps/desktop/wdio/**/*.ts", "apps/desktop/wdio.conf.ts"],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.mocha,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
  {
    files: ["packages/core/src/**/*.ts", "packages/core/test/**/*.ts"],
    languageOptions: {
      globals: {
        ...globals.es2022,
        ...globals.node,
        ...globals.vitest,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "no-console": "off",
    },
  },
  {
    // Dev tool scripts run under Node (e.g. the mobile WebDAV test server).
    files: ["apps/*/scripts/**/*.mjs"],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  {
    // Files served verbatim from public/ — Vite copies them without bundling
    // or transpiling. The boot guard lives here deliberately: it must run on an
    // engine that cannot parse the bundle, so it is plain ES5 with no imports
    // (see apps/desktop/public/boot-guard.js). ES5 has no optional catch
    // binding, hence caughtErrors: "none".
    files: ["apps/*/public/**/*.js"],
    languageOptions: {
      ecmaVersion: 5,
      sourceType: "script",
      globals: {
        ...globals.browser,
      },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { caughtErrors: "none" }],
    },
  },
  {
    files: [
      "apps/desktop/src/**/*.{ts,tsx}",
      "apps/desktop/vite.config.ts",
      // Shared UI layer (ADR 0011): same browser/React rule set as the
      // desktop sources it was extracted from.
      "packages/ui/src/**/*.{ts,tsx}",
      // Mobile shell (M1): same browser/React rule set.
      "apps/mobile/src/**/*.{ts,tsx}",
      "apps/mobile/vite.config.ts",
      "apps/mobile/capacitor.config.ts",
    ],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.es2022,
      },
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-hooks/set-state-in-effect": "off",
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "no-console": "off",
      "react-refresh/only-export-components": "off",
    },
  },
  {
    // Production-bundle init-order guard across all shipped source (desktop, ui,
    // core, mobile). Scoped to `src`, minus co-located tests: test files run
    // under Vitest (eager, correct module order like the dev server) and are
    // never in the shipped bundle, so the footgun cannot apply to them.
    files: ["**/src/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}"],
    plugins: { plainva: plainvaPlugin },
    rules: {
      "plainva/no-top-level-imported-static-read": "error",
    },
  },
  {
    // The fixed test clock (stability plan R9, scripts/test-clock.mjs). Unit
    // tests get it from the first vitest setup file without any rule; E2E specs
    // have a runner side that Playwright does not shift, so this rule keeps the
    // real clock out of it and every spec on the shared, clocked `test`.
    files: ["apps/*/e2e/**/*.ts", "apps/*/e2e-prod/**/*.ts"],
    ignores: ["apps/desktop/e2e/fixtures/clockedTest.ts", "apps/mobile/e2e-prod/clockedTest.ts"],
    plugins: { plainva: plainvaPlugin },
    rules: {
      "plainva/no-real-clock-in-tests": "error",
    },
  },
  {
    // Linear text scanning (docs/engineering/Text_Scanning.md). Text from
    // vaults, mail, calendars, providers and publications reaches these
    // patterns, and one that backtracks or moves super-linearly freezes the
    // window on a hostile note: code scanning found nineteen in five days
    // (September 2026), one of them exponential. Shipped sources only — tests
    // scan the repository's own files, never input from users or outside.
    files: [
      "packages/core/src/**/*.ts",
      "packages/ui/src/**/*.{ts,tsx}",
      "apps/desktop/src/**/*.{ts,tsx}",
      "apps/mobile/src/**/*.{ts,tsx}",
    ],
    ignores: ["**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}"],
    plugins: { regexp },
    rules: {
      "regexp/no-super-linear-backtracking": "error",
      "regexp/no-super-linear-move": "error",
    },
  },
  {
    // A promise nobody awaits, catches or marks (stability plan R4): its
    // failure was nobody's — a save, a deletion or an index step that went
    // wrong without a word. Every floating promise in shipped code is either
    // handled, or marked `void` on purpose: a marked one that rejects still
    // reaches the diagnostics through each shell's `unhandledrejection`
    // listener. Typed linting (the project service reads each package's own
    // tsconfig); measured 2026-11-11 at 17-81 s per package, about the time
    // of the untyped lint of the same package.
    files: [
      "packages/core/src/**/*.ts",
      "packages/ui/src/**/*.{ts,tsx}",
      "apps/desktop/src/**/*.{ts,tsx}",
      "apps/mobile/src/**/*.{ts,tsx}",
    ],
    ignores: ["**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}"],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
    },
  },
  {
    // One formatter for every date and time a person reads (interface plan
    // O2, findings T6 and X4): the app language's words, the device's 12/24
    // hours. Shells and shared UI; the formatter itself is the one place that
    // may call Intl. Typed, to tell a Date's toLocaleString from a number's.
    files: [
      "packages/ui/src/**/*.{ts,tsx}",
      "apps/desktop/src/**/*.{ts,tsx}",
      "apps/mobile/src/**/*.{ts,tsx}",
      "packages/core/src/**/*.{ts,tsx}",
    ],
    ignores: [
      "**/*.test.{ts,tsx}",
      "**/*.spec.{ts,tsx}",
      "packages/ui/src/lib/dateTimeFormat.ts",
      // PENDING — the mail and AI-conversation surfaces another branch is
      // rebuilding (phase B, B7); they move onto the formatter once it has
      // landed, and this list goes. dateTimeFormatGuard.test.ts holds it: what
      // each waits for, how many places it has, which of them write.
      "apps/desktop/src/components/mail/MailView.tsx",
      "apps/desktop/src/components/ai/AiTabView.tsx",
      "apps/mobile/src/screens/MailMessageScreen.tsx",
      "packages/ui/src/ai/AiConversation.tsx",
      "packages/ui/src/ai/aiSession.ts",
      "packages/ui/src/ai/routineView.ts",
    ],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { plainva: plainvaPlugin },
    rules: {
      "plainva/date-time-through-formatter": "error",
    },
  },
);
