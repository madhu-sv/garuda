import type { ExecPolicy, Isolation } from "../sandbox/types.js";

/** What a tool call acts on. Rules and the sensitive-path check match against it. */
export type CallTarget = PathTarget | CommandTarget | InputTarget | UrlTarget;

/** A file. `path` is relative to the root, with forward slashes. */
export interface PathTarget {
  kind: "path";
  path: string;
}

export interface CommandTarget {
  kind: "command";
  command: string;
  /** The model asks to run it outside the OS sandbox. It always needs approval or a rule. */
  outsideSandbox?: boolean;
}

/** A web address. Rules match the host: web_fetch(docs.python.org), web_fetch(*.github.com). */
export interface UrlTarget {
  kind: "url";
  url: string;
  host: string;
  /** Ask even when a rule or a session answer allows the host (an unusual URL). */
  alwaysAsk?: boolean;
}

/** A tool with no describe(): its input as JSON. Only bare `tool` rules match it. */
export interface InputTarget {
  kind: "input";
  json: string;
}

/** A tool's description of one call, made before it runs. */
export interface CallInfo {
  target: CallTarget;
  /** What the user sees before approval: a diff or the command (F18). */
  preview?: string;
  /** The question's header, when the default for the target kind does not fit (0.5, web_search). */
  title?: string;
  /**
   * The preview is a complete unified diff whose hunks the tool can apply one by one (edit_file).
   * The chat may then let the user accept some hunks; the tool gets them in `approvedHunks`.
   */
  hunks?: true;
  /**
   * This call changes something, although its tool is read-only (0.14, review: process_manager
   * kill). The permission check then treats the call as a write: rules apply, plan mode refuses it.
   */
  mutates?: true;
  /**
   * The whole change of a file write (0.15): the absolute path, the text before (null for a new
   * file) and after. The preview stays the diff that the terminal shows; a front end with its own
   * diff view (ACP) shows this.
   */
  change?: FileChange;
}

export interface FileChange {
  path: string;
  oldText: string | null;
  newText: string;
}

/** The call id of a `!command` that the user typed in the chat (`Runtime.runUserCommand`). */
export const USER_CALL_PREFIX = "user-";

export interface PermissionRequest {
  tool: string;
  readOnly: boolean;
  info?: CallInfo;
  /**
   * The id of the tool call that asks (0.15). Read-only calls run in parallel, so a front end that
   * shows questions next to tool calls (ACP) needs it to name the right call. Absent for checks
   * that are not a tool call (an `@path` attachment).
   */
  callId?: string;
}

export type PermissionDecision =
  | {
      allowed: true;
      by: "read_only" | "sandbox" | "rule" | "session" | "user";
      /** The user accepted only these hunks of the preview (0-based, in diff order). */
      hunks?: readonly number[];
      /** The user chose "allow for this session" just now (UX U2: the network keep hint). */
      remembered?: true;
    }
  | {
      allowed: false;
      by: "rule" | "sensitive" | "user" | "unattended" | "policy";
      reason: string;
      /** What kind of rule denied the call, for the audit log (0.14, review). */
      kind?: "protected" | "plan";
    };

/** The permission check as the tools see it. The PermissionEngine implements it. */
export interface PermissionGate {
  check(request: PermissionRequest, signal: AbortSignal): Promise<PermissionDecision>;
  /** The policy for one command (N8). The engine builds it. */
  execPolicy(timeoutMs: number, options?: { sandbox?: boolean }): ExecPolicy;
  /**
   * True when the team policy denies this root-relative path (`denyPaths`). Tools that read many
   * files (grep, glob, the code index) skip such files, so their content and names stay hidden (G04).
   * Required, so a wrapper (a subagent's gate) cannot drop the filter by mistake.
   */
  deniedByPolicy(path: string): boolean;
  /**
   * Why the team policy refuses this command (requireSandbox, disallowedCommands), or undefined.
   * For commands that do not go through `check`: hooks (0.14, review). Required, like
   * deniedByPolicy.
   */
  commandPolicyDenial(command: string, outsideSandbox: boolean): string | undefined;
  /**
   * Why a write to this path (absolute or root-relative) is outside a job's write scope, or
   * undefined (0.17). Write tools call it just before they write. Required, like deniedByPolicy.
   */
  writeScopeDenial(path: string): Promise<string | undefined>;
  /** The network allowlist (0.13): hosts that the proxy blocked since the last call. */
  takeNetworkBlocks?(): { host: string; port: number; reason: string }[];
  /**
   * Reads only where needed (T15 step 2): ask the user to let commands read these blocked paths
   * for this session; the allowed ones come back. Absent (a subagent's gate): no question.
   */
  allowReads?(paths: readonly string[], signal: AbortSignal): Promise<string[]>;
}

/**
 * The agent's mode (0.4). In plan mode the agent reads and plans: calls that change files or
 * memory are denied, and commands run in a sandbox that cannot write the project. "goals" is
 * SuperAgent mode (goals step 2): plan mode, except that edits of goal files ask the user.
 */
export type AgentMode = "build" | "plan" | "goals";

// Approval (F18).

export type ApprovalChoice = "once" | "session" | "deny";

export interface ApprovalRequest {
  tool: string;
  target: CallTarget;
  preview: string;
  /** Isolation of the executor. Shown with commands, so the user knows they run on the host. */
  isolation: Isolation;
  /** A header that replaces the default one (for example, the MCP server consent). */
  title?: string;
  /**
   * A line under the preview that says why the call needs care (T14 part 4: what a device command
   * drives). Unlike the question, the chat keeps it in the scrollback after the answer.
   */
  warning?: string;
  /** The question above the choices. Default: "Allow?". */
  question?: string;
  /** The choices to show, in this order. Default: once, session, deny. */
  choices?: readonly ApprovalChoice[];
  /** Labels that replace the default choice labels. */
  labels?: Partial<Record<ApprovalChoice, string>>;
  /**
   * The choice under the cursor when the question opens. Default: the first. The read question
   * (T15) starts on "deny": in the user's probes, Enter let a command read a file three times.
   */
  defaultChoice?: ApprovalChoice;
  /**
   * Present when the preview's hunks can be accepted one by one. Before it answers "once", an
   * approver that let the user pick hunks calls this with the accepted ones (0-based). Not called:
   * the whole change.
   */
  selectHunks?: (accepted: readonly number[]) => void;
  /** The id of the tool call that asks (0.15), from `PermissionRequest.callId`. */
  callId?: string;
  /** The whole change of a file write (0.15), from `CallInfo.change`. */
  change?: FileChange;
}

/** Asks the user. The CLI implements it with a prompt. Tests use AutoApprover. */
export interface Approver {
  ask(request: ApprovalRequest, signal: AbortSignal): Promise<ApprovalChoice>;
}
