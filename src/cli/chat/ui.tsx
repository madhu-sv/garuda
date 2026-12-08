import { Box, Static, Text, useInput, usePaste, useStdin } from "ink";
import { useEffect, useState, useSyncExternalStore } from "react";
import { accentInk } from "../accent.js";
import { terminalPaint } from "../approver.js";
import { unifiedDiff } from "../diffView.js";
import { watchFocus } from "../focus.js";
import { type Marks, marks } from "../marks.js";
import { screenReaderMode } from "../receiptView.js";
import { contextBar, contextLevel } from "../uiState.js";
import type { HunkStagingState } from "./hunkStaging.js";
import { PALETTE_ROWS, type PaletteState, paletteWindow } from "./palette.js";
import type { ChatState, ChatStore, Item } from "./store.js";

/**
 * The Ink view of the chat (0.2). It draws the store and maps keys to store actions.
 * Finished items print once into the scrollback (<Static>); the live part stays small.
 */
export function App({ store }: { store: ChatStore }) {
  const state = useSyncExternalStore(store.subscribe, store.getState);
  useInput((input, key) => onKey(store, state, input, key));
  // Terminal focus (0.6): read it from stdin, beside ink. Since ink 8 the focus sequences never
  // reach useInput (ink parses and swallows them), so a key handler cannot see them. store.onFocus
  // is read at event time, because inkChat sets it after this mounts.
  const { stdin } = useStdin();
  useEffect(() => watchFocus(stdin, (focused) => store.onFocus?.(focused)), [stdin, store]);
  // Bracketed paste: pasted text (new lines too) goes into the line and is never sent.
  usePaste((text) => {
    if (store.getState().approval === undefined) store.editLine({ type: "insert", text });
  });
  const spinning = state.busy && state.approval === undefined;
  const { frame, seconds } = useSpinner(spinning, store.reducedMotion);
  const accent = accentInk();

  return (
    <>
      <Static items={state.items}>{(item) => <ItemView key={item.id} item={item} />}</Static>
      <Box flexDirection="column">
        {state.streaming !== "" && <Text>{state.streaming}</Text>}
        {state.group !== undefined && <Text>{state.group}</Text>}
        {state.running.map((tool) => (
          <Text key={tool.id}>
            <Text {...(accent === undefined ? {} : { color: accent })}>{frame}</Text> {tool.line}
          </Text>
        ))}
        {spinning && state.running.length === 0 && state.streaming === "" && (
          <Text dimColor>
            {store.reducedMotion ? (
              workingText(seconds)
            ) : (
              <>
                <Text {...(accent === undefined ? {} : { color: accent })}>{frame}</Text> Working…
                (Ctrl-C stops)
              </>
            )}
          </Text>
        )}
        {state.approval !== undefined && state.approval.hunkReview !== undefined && (
          <HunkStagingView staging={state.approval.hunkReview} />
        )}
        {state.approval !== undefined && state.approval.hunkReview === undefined && (
          <ApprovalView
            question={state.approval.request.question ?? "Allow?"}
            choices={state.approval.choices}
            selected={state.approval.selected}
            hasHunks={state.approval.request.selectHunks !== undefined}
          />
        )}
        {state.plan !== undefined && (
          <Box marginTop={1}>
            <Text>{state.plan}</Text>
          </Box>
        )}
        {state.queue.map((line, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: queued lines can repeat.
          <Text key={i} dimColor>
            {"  "}queued: {firstLine(line)}
          </Text>
        ))}
        {state.approval === undefined && !state.exiting && state.palette !== undefined && (
          <PaletteView palette={state.palette} />
        )}
        {state.approval === undefined && !state.exiting && state.palette === undefined && (
          <InputLine state={state} />
        )}
        {!state.exiting && <Footer state={state} />}
      </Box>
    </>
  );
}

/** The bar before each line of the user's request, and the mark before Garuda's answer. */
export const USER_BAR = "▌";
/** A border with only its left side: the bar runs down every line, also wrapped ones. */
const USER_BORDER = {
  topLeft: "",
  top: "",
  topRight: "",
  left: USER_BAR,
  right: "",
  bottomLeft: "",
  bottom: "",
  bottomRight: "",
};
export const GARUDA_MARK = "✦ ";

function ItemView({ item }: { item: Item }) {
  switch (item.kind) {
    case "user":
      // The user's request: a bar on every line and bold text (0.18.1: requests and answers looked
      // alike in a long scrollback). A screen reader hears "You:" instead.
      if (screenReaderMode()) {
        return (
          <Box marginTop={1}>
            <Text bold>You: {item.text}</Text>
          </Box>
        );
      }
      return (
        <Box
          marginTop={1}
          borderStyle={USER_BORDER}
          borderColor="cyan"
          borderTop={false}
          borderRight={false}
          borderBottom={false}
          paddingLeft={1}
        >
          <Text bold>{item.text}</Text>
        </Box>
      );
    case "text":
      return (
        <Box marginTop={1}>
          <Text>
            {item.lead === true && (
              <Text color={accentInk() ?? "yellow"}>
                {screenReaderMode() ? "Garuda: " : GARUDA_MARK}
              </Text>
            )}
            {item.text}
          </Text>
        </Box>
      );
    default:
      return <Text>{item.text}</Text>;
  }
}

export function HunkStagingView({ staging }: { staging: HunkStagingState }) {
  const current = staging.hunks[staging.currentHunk];
  if (!current) return null;
  const total = staging.hunks.length;
  const stagedCount = staging.hunks.filter((h) => h.staged).length;

  return (
    <Box flexDirection="column" marginTop={1}>
      <Box justifyContent="space-between">
        <Text bold color="cyan">
          Hunk {staging.currentHunk + 1} of {total} · {staging.file}
        </Text>
        <Text dimColor>
          [{stagedCount}/{total} staged]
        </Text>
      </Box>
      <Text color="cyan">{current.header}</Text>
      <Box flexDirection="column" paddingLeft={1}>
        {/* UX U5: the changed words of a changed line are marked, as in the approval. */}
        <Text>{unifiedDiff(current.lines.join("\n"), terminalPaint)}</Text>
      </Box>
      <Text dimColor>
        [y] stage hunk · [n] skip · [a] stage all · [d] discard all · [←/→] prev/next · [Esc] back
      </Text>
    </Box>
  );
}

function ApprovalView({
  question,
  choices,
  selected,
  hasHunks = false,
}: {
  question: string;
  choices: { choice: string; label: string }[];
  selected: number;
  hasHunks?: boolean;
}) {
  const accent = accentInk();
  const m = marks();
  return (
    <Box flexDirection="column" marginTop={1}>
      <Text bold>{question}</Text>
      {choices.map((c, i) => (
        <Text key={c.choice} {...(i === selected && accent !== undefined ? { color: accent } : {})}>
          {choiceText(c.label, i, choices.length, i === selected, m)}
        </Text>
      ))}
      <Text dimColor>
        {approvalKeys(
          choices.map((c) => c.choice),
          hasHunks,
        )}
      </Text>
    </Box>
  );
}

/**
 * One choice of a question (UX U12): "❯ 1. Allow once", or for a screen reader "Choice 1 of 3:
 * Allow once (selected)", so the position and the selection are words.
 */
export function choiceText(
  label: string,
  index: number,
  count: number,
  selected: boolean,
  m: Marks = marks(),
): string {
  if (m.call !== "●") {
    return `Choice ${index + 1} of ${count}: ${label}${selected ? " (selected)" : ""}`;
  }
  return `${selected ? m.selected : m.unselected}${index + 1}. ${label}`;
}

/** The key hint under the choices: numbers, and the letter for each choice shown. */
export function approvalKeys(choices: readonly string[], hasHunks = false): string {
  const letters: Record<string, string> = { once: "y", session: "a", deny: "n or Esc" };
  const numbers = choices.map((_, i) => i + 1).join(" ");
  const keys = choices.map((c, i) => `${letters[c] ?? "?"} = ${i + 1}`).join(" · ");
  const hunksHint = hasHunks ? " · h = stage hunks" : "";
  return `↑↓ and Enter, or ${numbers} · ${keys}${hunksHint}`;
}

function PaletteView({ palette }: { palette: PaletteState }) {
  const first = paletteWindow(palette.selected, palette.entries.length);
  const rows = palette.entries.slice(first, first + PALETTE_ROWS);
  const width = Math.max(8, ...rows.map((e) => e.name.length + 1));
  return (
    <Box flexDirection="column" marginTop={1}>
      <Text>
        <Text color="cyan">Command › </Text>
        {palette.query}
        <Text inverse> </Text>
      </Text>
      {rows.length === 0 && <Text dimColor> No command matches.</Text>}
      {rows.map((entry, i) => {
        const selected = first + i === palette.selected;
        const accent = selected ? accentInk() : undefined;
        return (
          <Text key={entry.name} {...(accent === undefined ? {} : { color: accent })}>
            {selected ? marks().selected : marks().unselected}
            {`/${entry.name}`.padEnd(width + 1)}
            <Text dimColor>{entry.hint}</Text>
          </Text>
        );
      })}
      <Text dimColor>
        {palette.entries.length > PALETTE_ROWS
          ? `${palette.selected + 1} of ${palette.entries.length} · `
          : ""}
        type to filter · ↑↓ · Enter picks · Esc closes
      </Text>
    </Box>
  );
}

/** The hint in an empty chat box (0.18.1). */
export const INPUT_HINT = "Type a task · / for commands · @ for files";
export const INPUT_HINT_BUSY = "Type to queue the next task · Esc stops this one";
/** Below this width, or for a screen reader, the input line has no box. */
export const INPUT_BOX_MIN_COLUMNS = 40;

function InputLine({ state }: { state: ChatState }) {
  const { text, cursor } = state.editor;
  const at = text[cursor];
  // Plan mode where the user types, too (review 2026-11).
  const marker =
    state.status.mode === "plan" ? (
      <Text color="yellow" bold>
        plan ›{" "}
      </Text>
    ) : state.status.mode === "goals" ? (
      <Text color="magenta" bold>
        goals ›{" "}
      </Text>
    ) : (
      <Text color="cyan">› </Text>
    );
  const line =
    text === "" ? (
      <Text>
        {marker}
        <Text inverse> </Text>
        <Text dimColor>{state.busy ? INPUT_HINT_BUSY : INPUT_HINT}</Text>
      </Text>
    ) : (
      <Text>
        {marker}
        {text.slice(0, cursor)}
        <Text inverse>{at === undefined || at === "\n" ? " " : at}</Text>
        {at === "\n" ? "\n" : ""}
        {text.slice(cursor + 1)}
      </Text>
    );
  if (screenReaderMode() || (process.stdout.columns || 80) < INPUT_BOX_MIN_COLUMNS) {
    return <Box marginTop={1}>{line}</Box>;
  }
  // A visible chat box (0.18.1): full width; its border dims while a turn runs.
  return (
    <Box
      marginTop={1}
      borderStyle="round"
      borderColor="cyan"
      borderDimColor={state.busy}
      paddingX={1}
    >
      {line}
    </Box>
  );
}

function Footer({ state }: { state: ChatState }) {
  // One space in, so the footer lines up with the chat box's border.
  const { model, sandbox, contextPercent, costUsd } = state.status;
  const keys = footerKeys(state.busy, state.keyHints);
  const level = contextPercent === undefined ? "ok" : contextLevel(contextPercent);
  const screenReader = screenReaderMode();
  const modes = footerModes(state.status, state.busy);
  return (
    <Text>
      {" "}
      {modes.map((m, i) => (
        <Text key={m.mode + String(i)}>
          {i > 0 ? <Text dimColor> · </Text> : null}
          <Text
            bold
            {...(m.mode === "plan"
              ? { color: "yellow" }
              : m.mode === "goals"
                ? { color: "magenta" }
                : {})}
          >
            {modeWord(m.mode, screenReader)}
          </Text>
          {m.label === "" ? null : <Text dimColor>{` ${m.label}`}</Text>}
        </Text>
      ))}
      <Text> </Text>
      <Text dimColor>{`${model} · ${sandboxText(sandbox, screenReader)}`}</Text>
      {contextPercent !== undefined && (
        <>
          <Text dimColor> · </Text>
          {/* UX U10: the number is always there; the color is only a second signal. */}
          <Text
            {...(level === "ok"
              ? { dimColor: true }
              : { color: level === "full" ? "red" : "yellow" })}
          >
            {contextText(contextPercent, screenReader)}
          </Text>
        </>
      )}
      <Text dimColor>
        {costUsd === undefined ? "" : ` · $${costUsd.toFixed(costUsd < 0.01 ? 4 : 2)}`}
        {"  "}
        {keys}
      </Text>
    </Text>
  );
}

/**
 * The footer's mode (review 2026-11: Plan or Build was unclear): always named. While a turn runs
 * in the other mode after Shift+Tab: "BUILD now · PLAN next turn".
 */
export function footerModes(
  status: { mode?: "plan" | "goals"; turnMode?: "plan" | "build" | "goals" },
  busy: boolean,
): { mode: "plan" | "build" | "goals"; label: string }[] {
  const next = status.mode ?? "build";
  if (busy && status.turnMode !== undefined && status.turnMode !== next) {
    return [
      { mode: status.turnMode, label: "now" },
      { mode: next, label: "next turn" },
    ];
  }
  return [{ mode: next, label: "" }];
}

/** "PLAN" or "BUILD"; for a screen reader "Plan mode" or "Build mode". */
export function modeWord(mode: "plan" | "build" | "goals", screenReader: boolean): string {
  if (screenReader) {
    return mode === "plan" ? "Plan mode" : mode === "goals" ? "SuperAgent mode" : "Build mode";
  }
  return mode === "plan" ? "PLAN" : mode === "goals" ? "SUPERAGENT" : "BUILD";
}

/** The footer's sandbox: "⛨ seatbelt"; for a screen reader the words, "sandbox seatbelt" (U12). */
export function sandboxText(sandbox: string, screenReader: boolean): string {
  if (sandbox === "no sandbox" || screenReader) return sandbox;
  return `⛨ ${sandbox.replace(/^sandbox /, "")}`;
}

/** The footer's context: "▓░░░░░░░░░ 4%"; for a screen reader "context 4%" (U12). */
export function contextText(percent: number, screenReader: boolean): string {
  return screenReader ? `context ${percent}%` : `${contextBar(percent)} ${percent}%`;
}

/** The live line with reduced motion (U12): no frames, the seconds of the turn. */
export function workingText(seconds: number): string {
  return `Working (${seconds} s) · Ctrl-C stops`;
}

/** The footer's key text (UX U10): full hints in the first chats, then "? keys". */
export function footerKeys(busy: boolean, hints: boolean): string {
  if (busy) return "Esc stop · Ctrl-O output";
  return hints ? "\\ then Enter: new line · Ctrl-G editor · Ctrl-P commands · ? keys" : "? keys";
}

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
/** With reduced motion (U12), a running tool has this still mark. */
export const STILL_FRAME = "•";

/**
 * The spinner's frame, and the seconds since it started. With reduced motion there are no frames,
 * and the view changes once a second, not twelve times.
 */
function useSpinner(active: boolean, reduced: boolean): { frame: string; seconds: number } {
  const [i, setI] = useState(0);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!active) {
      setSeconds(0);
      return;
    }
    const started = Date.now();
    const timer = reduced
      ? setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000)
      : setInterval(() => setI((n) => (n + 1) % FRAMES.length), 80);
    return () => clearInterval(timer);
  }, [active, reduced]);
  return { frame: reduced ? STILL_FRAME : (FRAMES[i] ?? "⠋"), seconds };
}

const firstLine = (text: string) => {
  const [first = "", ...rest] = text.split("\n");
  return rest.length > 0 ? `${first} …` : first;
};

/** The keys that Ink reports. */
export interface Key {
  upArrow: boolean;
  downArrow: boolean;
  leftArrow: boolean;
  rightArrow: boolean;
  return: boolean;
  escape: boolean;
  ctrl: boolean;
  meta: boolean;
  tab: boolean;
  shift?: boolean;
  backspace: boolean;
  delete: boolean;
}

/** Keys to store actions. Exported for tests. */
export function onKey(store: ChatStore, state: ChatState, input: string, key: Key): void {
  // Terminal focus is read from stdin (watchFocus in App), not here: since ink 8 the focus
  // sequences never reach useInput.
  if (key.ctrl && input === "c") {
    store.interrupt();
    return;
  }
  // The command palette (0.9): keys go to it while it is open.
  if (state.palette !== undefined && state.approval === undefined) {
    if (key.escape || (key.ctrl && input === "p")) store.closePalette();
    else if (key.upArrow) store.movePalette(-1);
    else if (key.downArrow) store.movePalette(1);
    else if (key.return) store.pickPalette();
    else if (key.backspace || key.delete) store.paletteQuery(null);
    else if (input !== "" && !key.ctrl && !key.meta && !/[\r\n\t]/.test(input))
      store.paletteQuery(input);
    return;
  }
  if (state.approval !== undefined) {
    // Keys typed for the next prompt must not answer a question that just appeared: "a" in "add a
    // test" allowed the call for the session (0.14.1, review). Keys in the first moment are dropped.
    if (!store.takesApprovalKeys()) return;
    if (state.approval.hunkReview !== undefined) {
      if (key.leftArrow || key.upArrow) store.moveHunk(-1);
      else if (key.rightArrow || key.downArrow) store.moveHunk(1);
      else if (input === "y" || key.return) store.stageHunk(true);
      else if (input === "n") store.stageHunk(false);
      else if (input === "a") store.stageAllHunks();
      else if (input === "d") store.discardAllHunks();
      else if (key.escape || input === "q") store.closeHunkReview();
      return;
    }
    if (key.upArrow) store.moveApproval(-1);
    else if (key.downArrow) store.moveApproval(1);
    else if (key.return) store.choose();
    else if (/^[1-9]$/.test(input)) {
      const picked = state.approval.choices[Number(input) - 1];
      if (picked !== undefined) store.choose(picked.choice);
    } else if (input === "y") store.choose("once");
    else if (input === "a") store.choose("session");
    else if (input === "n" || key.escape) store.choose("deny");
    else if (input === "h" || input === "p") store.startHunkReview();
    return;
  }
  if (key.ctrl) {
    const actions: Record<string, () => void> = {
      o: () => store.showLastOutput(),
      p: () => store.togglePalette(),
      g: () => store.openEditor(),
      a: () => store.editLine({ type: "home" }),
      e: () => store.editLine({ type: "end" }),
      u: () => store.editLine({ type: "killToStart" }),
      k: () => store.editLine({ type: "killToEnd" }),
      w: () => store.editLine({ type: "deleteWord" }),
      d: () =>
        state.editor.text === "" && !state.busy ? store.exit() : store.editLine({ type: "delete" }),
    };
    actions[input]?.();
    return;
  }
  // Enter under the kitty keyboard protocol (CSI-u): the terminal sends ESC [ 13 ; <mod> u, which
  // Ink does not parse, so it arrives as raw input, not key.return. Shift+Enter is ESC [ 13 ; 2 u
  // (2026-11 review, P2: it submitted the draft). csiuEnter reads it; a plain terminal that sends
  // the same bytes for Enter and Shift+Enter still cannot be told apart, so "\" then Enter stays
  // the newline that always works.
  const csiu = csiuEnter(input);
  if (key.return || csiu !== undefined) {
    const before = state.editor.text.slice(0, state.editor.cursor);
    const newline =
      csiu === undefined ? key.meta === true || key.shift === true : csiu === "newline";
    if (newline) store.editLine({ type: "insert", text: "\n" });
    else if (before.endsWith("\\")) {
      store.editLine({ type: "backspace" });
      store.editLine({ type: "insert", text: "\n" });
    } else store.submitLine();
  } else if (key.escape) {
    // Esc stops a running turn (and drops queued lines); it never exits Garuda.
    if (state.busy) store.stopTurn();
    else store.clearQueue();
  }
  // Many terminals send Backspace as DEL, which Ink reports as `delete`.
  else if (key.backspace || key.delete) store.editLine({ type: "backspace" });
  else if (key.leftArrow) store.editLine({ type: key.meta ? "wordLeft" : "left" });
  else if (key.rightArrow) store.editLine({ type: key.meta ? "wordRight" : "right" });
  else if (key.upArrow) store.editLine({ type: "up" });
  else if (key.downArrow) store.editLine({ type: "down" });
  else if (key.tab) {
    // Shift+Tab switches between build and plan mode (0.4); Tab completes (0.6).
    if (key.shift) store.toggleMode();
    else store.completeLine();
  } else if (/[\r\n]/.test(input)) typeAhead(store, input);
  // UX U10: "?" on an empty input line shows every key, and is not typed.
  // The live state: keys typed fast arrive before the view draws again.
  else if (input === "?" && store.getState().editor.text === "" && !store.getState().busy) {
    store.showKeys();
  } else if (input !== "" && !key.meta) store.editLine({ type: "insert", text: input });
}

/**
 * Keys typed before Ink was ready, or faster than it reads, arrive as one chunk,
 * for example "run the tests\n" (the terminal turns Enter into \n before raw mode).
 * Each line end is an Enter. Pastes do not come here: they come through usePaste.
 */
/**
 * Enter under the kitty keyboard protocol (CSI-u): `ESC [ 13 ; <mod> u`, with or without the ESC
 * that Ink strips, as for focus events. The modifier is 1 plus a bitmask (shift 1, alt 2, ctrl 4);
 * Shift or Alt means a new line, like Alt+Enter, and a plain or Ctrl Enter submits. Any other input
 * is not a CSI-u Enter.
 */
export function csiuEnter(input: string): "newline" | "submit" | undefined {
  const code = input.startsWith("\x1b") ? input.slice(1) : input;
  const m = /^\[13(?:;(\d+))?u$/.exec(code);
  if (m === null) return undefined;
  const bits = (m[1] === undefined ? 1 : Number(m[1])) - 1;
  // Shift (1) or Alt (2): a new line. Plain (0) or Ctrl (4) only: submit.
  return (bits & 0b011) !== 0 ? "newline" : "submit";
}

export function typeAhead(store: ChatStore, chunk: string): void {
  const parts = chunk.split(/\r\n|\r|\n/);
  parts.forEach((part, i) => {
    const last = i === parts.length - 1;
    // Keys that arrive together ("\" and Enter typed fast): the backslash still means a new line.
    if (!last && part.endsWith("\\")) {
      store.editLine({ type: "insert", text: `${part.slice(0, -1)}\n` });
      return;
    }
    if (part !== "") store.editLine({ type: "insert", text: part });
    if (!last) store.submitLine();
  });
}
