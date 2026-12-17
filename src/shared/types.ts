/** Types shared by the main, preload and renderer processes. */
import type { LanguageSetting } from './i18n'

export type ClaudeAuthState =
  | { kind: 'notInstalled' }
  | { kind: 'loggedOut'; reason?: string }
  | { kind: 'loggedIn'; authMethod?: string; loginExpiresAt?: string; subscriptionType?: string }
  | { kind: 'error'; message: string }

export interface Project {
  id: string
  name: string
  /** Path 1: working directory in which agents are started */
  agentPath: string
  /** Path 2: .sln / project file (e.g. for Visual Studio, Rider …) */
  projectFile?: string
  /** Program (path to the .exe) for the project file; empty = global setting */
  projectFileApp?: string
  /** Path 3: folder opened in an editor (formerly `vscodePath`, migrated on load) */
  folderPath?: string
  /** Program (path to the .exe) for the folder; empty = global setting */
  folderApp?: string
  /** Base of the numbered names of new agents ("Backend" → "Backend 1", "Backend 2" …) instead
   *  of "Agent"; unique across all projects */
  agentName?: string
  /** Extra start flags for this project's agents (extend/override the global ones) */
  agentArgs?: string
  /** Every new agent works in its own Git worktree (own branch) instead of the agent folder */
  useWorktrees?: boolean
  /** Check commands (one per line) that run when an agent reports done after making changes */
  checks?: string
  /** Commands for the run window (dev server, tests …) */
  runCommands?: RunCommand[]
  /** Address of the web preview, e.g. http://localhost:5173 */
  previewUrl?: string
  /** Automatically allowed tool calls: `Tool` or `Bash:<command prefix>` */
  permissionRules?: string[]
}

/** Named command of a project (runs in the agent folder) */
export interface RunCommand {
  name: string
  command: string
}

/** State of a project command in the run window */
export interface RunInfo {
  projectId: string
  name: string
  command: string
  running: boolean
  /** Exit code of the last run (undefined = never run yet) */
  exitCode?: number | null
  startedAt?: number
  /** Working directory of the current/last run (agent folder or an agent's worktree) */
  cwd?: string
}

export type ProjectInput = Omit<Project, 'id'> & { id?: string }

/** Project folder found during import */
export interface ScannedProject {
  path: string
  /** Suggestion: folder name */
  name: string
  /** What it was recognized by (e.g. "Git", ".sln", "Node") */
  marker: string
  /** Automatically found .sln/.slnx (null = none) */
  projectFile: string | null
  /** Folder is already registered as a project */
  registered: boolean
}

/**
 * starting   – process started, no feedback yet
 * working    – agent is working
 * idle       – ready, no task yet
 * needsInput – waiting for answer/permission/next instruction → highlighted on the left
 */
export type AgentStatus = 'starting' | 'working' | 'idle' | 'needsInput'

export interface Agent {
  id: string
  projectId: string
  name: string
  /** Claude session ID (for --session-id / --resume) */
  sessionId: string
  status: AgentStatus
  statusMessage?: string
  /** The agent finished its turn and waits for the next instruction (language-independent "done") */
  turnDone?: boolean
  createdAt: number
  /** Auto-send voice text: overrides `Settings.voiceAutoSend`, undefined = global */
  voiceAutoSend?: boolean
  /** Model set at start (`--model`, e.g. via voice command), takes precedence over template and start flags */
  model?: string
  /** Template the agent was started from (model + instructions are read on every start) */
  templateId?: string
  /** Running team the agent belongs to (members may send each other messages) */
  teamId?: string
  /**
   * Role in the team: `orchestrator` (started with every team, the user's only point of
   * contact) or `worker` (observe only, no input). Missing for teams from older states.
   */
  teamRole?: TeamRole
  /** Ctrl+G: instruction is being written in the editor tab → agent locked elsewhere (not persisted) */
  editing?: boolean
  /** The agent's own Git worktree (project with `useWorktrees`) */
  worktree?: AgentWorktree
  /** Engine other than Claude Code (settings → further engines); without hooks/status */
  engineId?: string
  /** Session to fork from on the first start (`--fork-session`) */
  forkFrom?: string
  /** Instructions sent one after another as soon as the agent is done */
  queue?: QueuedPrompt[]
  /** Task (board) the agent is currently working on */
  currentTaskId?: string
  /** What the agent is currently doing (from the tool hooks, not persisted) */
  activity?: string
  /** Progress reported by the agent (MCP `report_progress`, not persisted) */
  progress?: AgentProgress
  /** Token usage from the transcript (not persisted) */
  usage?: AgentUsage
  /** Start of the last reply (for inbox, remote access, read-aloud; not persisted) */
  lastMessage?: string
}

export interface AgentWorktree {
  /** Root of the worktree */
  path: string
  branch: string
  /** Branch/commit it was branched from */
  base: string
  /** Root of the main repository */
  repo: string
}

export interface QueuedPrompt {
  id: string
  text: string
  taskId?: string
}

export interface AgentProgress {
  /** 0–100, undefined = no bar */
  percent?: number
  message: string
}

export interface TokenTotals {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

export interface AgentUsage {
  /** Tokens in context at the last reply (input + cache) */
  context: number
  total: TokenTotals
  /** Usage per day (`YYYY-MM-DD`, local time) */
  byDay: Record<string, TokenTotals>
  model?: string
}

/** One step of the agent (tool call) for the activity list */
export interface ActivityEntry {
  at: number
  text: string
}

/** Pending permission request the user decides in the inbox */
export interface PermissionInfo {
  id: number
  agentId: string
  tool: string
  /** Shortened tool input */
  summary: string
  /** Rule that "Immer erlauben" (always allow) would save for the project */
  rule: string
  at: number
}

export type PermissionAnswer = 'allow' | 'deny' | 'always' | 'terminal'

/** Notice from an agent or from DevHub (MCP `notify_user`, context warning …) */
export interface UserNotice {
  id: number
  agentId?: string
  message: string
  at: number
}

/** Plan/text shown by the agent (MCP `show_plan`), as a tab on the right */
export interface CodePlan {
  agentId: string
  title: string
  markdown: string
  at: number
}

export type TaskStatus = 'open' | 'running' | 'done'

/** Task on a project's board */
export interface Task {
  id: string
  projectId: string
  text: string
  status: TaskStatus
  /** Agent that is (or was) working on it */
  agentId?: string
  agentName?: string
  createdAt: number
  doneAt?: number
}

/** Ended session in the history (resumable as long as the transcript exists) */
export interface ArchivedSession {
  /** former agent id */
  id: string
  projectId: string
  name: string
  sessionId: string
  /** Working directory of the session (it can only be resumed there) */
  cwd: string
  createdAt: number
  endedAt: number
  /** The user's first instruction (shortened) */
  title?: string
  model?: string
  templateId?: string
  worktree?: AgentWorktree
  usage?: AgentUsage
}

/** Session of a project that still exists on disk ("Resume session …") */
export interface LocalSession {
  sessionId: string
  /** Working directory of the session (agent folder or a worktree) */
  cwd: string
  /** Name set with `/rename`, otherwise claude's generated title */
  title?: string
  /** The first instruction (shortened) */
  firstPrompt?: string
  /** The latest instruction (shortened) */
  lastPrompt?: string
  /** Session of a former team member: resumed without its team (the team tools no longer work) */
  team?: boolean
  /** Last change of the transcript */
  updatedAt: number
  /** Size of the transcript in bytes */
  size: number
  /** Branch, if the session ran in one of the project's worktrees */
  branch?: string
  /** Agent that is currently running this session */
  agentId?: string
  /** Name of the running agent or of the history entry */
  name?: string
  /** In the history: when its agent ended */
  endedAt?: number
}

/** Match of the full-text search across the transcripts */
export interface SessionMatch {
  sessionId: string
  name: string
  projectId: string
  /** Running agent (then `agentId`), otherwise history entry (`archivedId`) */
  agentId?: string
  archivedId?: string
  excerpts: string[]
}

export type GitChangeKind = 'modified' | 'added' | 'deleted' | 'untracked'

export interface GitFileChange {
  /** Path relative to the root of the working directory, with `/` */
  path: string
  kind: GitChangeKind
}

/** Working directory whose changes can be reviewed (main folder or worktree) */
export interface ReviewTarget {
  id: string
  label: string
  cwd: string
  isWorktree: boolean
  branch?: string
  base?: string
  /** Running agent in this directory */
  agentId?: string
}

export interface ReviewInfo {
  isRepo: boolean
  /** Error message if git is missing or similar */
  error?: string
  targets: ReviewTarget[]
}

export interface GitDiff {
  original: string
  modified: string
  binary?: boolean
}

/** Reusable instruction; placeholders `{{name}}` are asked for when sending */
export interface PromptTemplate {
  id: string
  name: string
  text: string
}

export type PromptTemplateInput = Omit<PromptTemplate, 'id'> & { id?: string }

/** Coding engine other than Claude Code: runs as a terminal program without hooks */
export interface Engine {
  id: string
  name: string
  /** Command line, e.g. `codex` or `gemini` */
  command: string
}

export type EngineInput = Omit<Engine, 'id'> & { id?: string }

export interface StartOptions {
  task?: string
  templateId?: string
  engineId?: string
}

export interface RemoteInfo {
  running: boolean
  /** Addresses for the phone (with token) */
  urls: string[]
  error?: string
}

export type TeamRole = 'orchestrator' | 'worker'

/** Team member that can only be observed (tasks come exclusively from the orchestrator) */
export const isTeamWorker = (a: Pick<Agent, 'teamRole'>): boolean => a.teamRole === 'worker'

/** Orchestrator of a team; older teams without orchestrator: first started member (lead) */
export function teamLead<A extends Pick<Agent, 'teamId' | 'teamRole' | 'createdAt'>>(
  agents: A[],
  teamId: string
): A | undefined {
  const members = agents.filter((a) => a.teamId === teamId)
  return (
    members.find((a) => a.teamRole === 'orchestrator') ??
    [...members].sort((a, b) => a.createdAt - b.createdAt)[0]
  )
}

/** Member of a team template: predefined agent or (without templateId) normal agent. */
export interface TeamMember {
  templateId?: string
}

/** Predefined team made of predefined agents (settings). */
export interface TeamTemplate {
  id: string
  name: string
  /** Executing agents; an orchestrator that directs them is always started automatically in addition */
  members: TeamMember[]
  /** Shared guidelines for all members (e.g. workflow, hand-offs) */
  instructions?: string
}

export type TeamTemplateInput = Omit<TeamTemplate, 'id'> & { id?: string }

/** Running team in a project (from a team template or temporary via voice). */
export interface Team {
  id: string
  name: string
  projectId: string
  /** Team template (guidelines are read on every start); missing for temporary teams */
  teamTemplateId?: string
  temporary: boolean
  createdAt: number
}

/** Predefined, named agent (e.g. "Entwickler") – startable via voice or the list. */
export interface AgentTemplate {
  id: string
  /** Unique; started agents get this name ("Name 2", "Name 3" … if needed) */
  name: string
  /** `--model` (alias or full name); empty = start flags. A model named by voice takes precedence. */
  model?: string
  /** Role/guidelines, appended to the system prompt */
  instructions?: string
}

export type AgentTemplateInput = Omit<AgentTemplate, 'id'> & { id?: string }

/** Code location reported by an agent via the MCP tool `show_code`. */
export interface CodeFocus {
  agentId: string
  filePath: string
  startLine: number
  endLine: number
  note?: string
  at: number
}

/** Code block from an agent reply (from the transcript), shown on the right with a copy button. */
export interface CodeSnippet {
  /** `<message-uuid>-<n>` */
  id: string
  agentId: string
  /** Language from the code fence (```sql), lowercase; '' = none given */
  language: string
  code: string
  /** Time of the reply (ms) */
  at: number
}

/** Line range (1-based, inclusive) */
export interface LineRange {
  start: number
  end: number
}

/** File edited by the agent (Edit/Write/MultiEdit), shown on the right as its own tab. */
export interface EditedFile {
  agentId: string
  filePath: string
  /** Time of the last change (ms) */
  at: number
  /** Changed lines of the last change (empty = unknown or newly created) */
  changedLines: LineRange[]
  /** Last change created the file */
  created?: boolean
}

export type WhisperModelId = 'base' | 'small' | 'large-v3-turbo'

export interface WhisperModelInfo {
  id: WhisperModelId
  label: string
  sizeMB: number
  description: string
  installed: boolean
}

export interface VoiceStatus {
  /** whisper.cpp program present */
  engineInstalled: boolean
  models: WhisperModelInfo[]
  /** Active, installed model – null = voice control not ready yet */
  activeModel: WhisperModelId | null
}

export interface DownloadProgress {
  phase: 'engine' | 'model' | 'done' | 'error'
  receivedBytes: number
  totalBytes: number
  message?: string
}

export type VoiceCommandResult =
  /** sent = false: only typed into the terminal (auto-send off) */
  | { kind: 'sent'; agentName: string; message: string; sent: boolean }
  | {
      kind: 'started'
      agentName: string
      projectName: string
      task?: string
      model?: string
      /** Name of the template used */
      template?: string
    }
  | {
      kind: 'teamStarted'
      teamName: string
      projectName: string
      temporary: boolean
      agentNames: string[]
      task?: string
    }
  | { kind: 'none'; message: string }

export interface Settings {
  /** Language of the interface: a code from `LANGUAGES` (shared/i18n) or 'system' */
  language: LanguageSetting
  voiceModel: WhisperModelId | null
  /** Send transcribed text right away with Enter */
  voiceAutoSend: boolean
  /** Shortcut (Electron accelerator, see shared/hotkeys.ts): recording for the active agent, in-app only */
  hotkeyAgentVoice: string
  /** Shortcut: global voice command, system-wide via globalShortcut */
  hotkeyGlobalVoice: string
  /** Shortcut (in-app): write an instruction for the active agent in the editor tab */
  hotkeyEditor: string
  /** Extra start flags for all agents, e.g. `--permission-mode auto` (see shared/agentArgs.ts) */
  agentArgs: string
  /** Program (path to the .exe) for project files; empty = Windows default program for the extension */
  projectFileApp: string
  /** Program (path to the .exe) for project folders; empty = VS Code (if installed), otherwise Explorer */
  folderApp: string
  /** Remember the last detected language and force it first on the next recording (faster) */
  voiceRememberLanguage: boolean
  /** Remembered language (whisper code, e.g. "de"), null = none yet; English is never remembered */
  voiceLanguage: string | null
  /** Fixed language for voice input (whisper code), null = detect automatically */
  voiceFixedLanguage: string | null
  /** Side panel on the right (files, snippets, plans, activity); off = never shown */
  showSidePanel: boolean
  /** File preview: show files edited by the active agent as tabs on the right */
  showEditedFiles: boolean
  /** Open the review window when an agent shows its changes (MCP `show_diff`) */
  reviewOnShowDiff: boolean
  /** App start: resume the agents that were running at the last quit (otherwise → history) */
  autoResume: boolean
  /** Windows notification + taskbar flashing when an agent is waiting and DevHub is in the background */
  notifyOnWaiting: boolean
  /** Inbox at the bottom of the sidebar; off = hidden, permission requests go to the terminal */
  showInbox: boolean
  /** Decide permission requests in the inbox instead of in the agent's terminal */
  permissionInbox: boolean
  /** Finished agents: read a short summary of the reply aloud */
  voiceReadback: boolean
  /** Warn from this many tokens in context (0 = never) */
  contextWarnTokens: number
  /** Prices in USD per million tokens for the cost estimate (0 = no cost display) */
  priceInput: number
  priceOutput: number
  /** Remote access in the local network (phone): see agents, reply, decide permission requests */
  remoteEnabled: boolean
  remotePort: number
  /** Secret part of the address; generated when first enabled */
  remoteToken: string
}

export interface TranscribeResult {
  text: string
  /** Detected or used language (whisper code) */
  language: string
  /** true = remembered language was used (without automatic detection) */
  remembered: boolean
}

/** View in the center; saved and restored on app start. */
export type Selection =
  | { kind: 'agent'; agentId: string }
  | { kind: 'project'; projectId: string; activeAgentId?: string }
  /** Freely assembled grid (Ctrl+click), also across projects */
  | { kind: 'agents'; agentIds: string[]; activeAgentId?: string }
  | null

export type FileReadResult = { ok: true; content: string } | { ok: false; error: string }

type Unsubscribe = () => void

export interface DevHubApi {
  claude: {
    checkAuth: () => Promise<ClaudeAuthState>
    startLogin: () => Promise<void>
  }
  tools: {
    vscodeInstalled: () => Promise<boolean>
  }
  projects: {
    list: () => Promise<Project[]>
    save: (input: ProjectInput) => Promise<Project>
    remove: (id: string) => Promise<void>
    /** New order (ids in display order); returns the sorted list */
    reorder: (ids: string[]) => Promise<Project[]>
    /** Folder picker with multi-select (Ctrl+click) for import */
    pickFolders: () => Promise<string[]>
    /** Scans folders for projects (incl. subfolders, project file search) */
    scan: (dirs: string[]) => Promise<ScannedProject[]>
    openProjectFile: (id: string) => Promise<void>
    /** Open folder (path 3): program project → global → VS Code → Explorer */
    openFolder: (id: string) => Promise<void>
    pickFolder: (defaultPath?: string) => Promise<string | null>
    pickProjectFile: (defaultPath?: string) => Promise<string | null>
    /** Searches the folder (up to 3 levels deep) for a .sln/.slnx; null if none. */
    findSolution: (dir: string) => Promise<string | null>
    /** File picker for a program (.exe/.cmd/.bat) */
    pickProgram: (defaultPath?: string) => Promise<string | null>
  }
  agents: {
    list: () => Promise<Agent[]>
    /** Restores the agents of the last session on app start. */
    restore: () => Promise<void>
    /** templateId: start from a template; engineId: engine other than Claude Code */
    start: (projectId: string, options?: StartOptions) => Promise<Agent>
    /** New agent that continues this agent's conversation as a copy */
    fork: (id: string) => Promise<Agent>
    /** Append an instruction: sent as soon as the agent is done (immediately if it is free) */
    enqueue: (id: string, text: string) => Promise<void>
    dequeue: (id: string, queueId: string) => Promise<void>
    /** The agent's latest steps (tool calls), newest first */
    activityLog: (id: string) => Promise<ActivityEntry[]>
    /** Notification clicked → show this agent */
    onFocusRequest: (cb: (agentId: string) => void) => Unsubscribe
    stop: (id: string) => Promise<void>
    rename: (id: string, name: string) => Promise<void>
    /** New order of a group (agents of a project/team); others stay in place */
    reorder: (ids: string[]) => Promise<void>
    write: (id: string, data: string) => void
    /** Send text as an instruction (text + Enter). */
    sendLine: (id: string, text: string) => Promise<void>
    /** Send voice text or just type it in, depending on the setting (agent, else global); true = sent */
    sendVoice: (id: string, text: string) => Promise<boolean>
    /** undefined = use the global setting */
    setVoiceAutoSend: (id: string, value: boolean | undefined) => Promise<void>
    resize: (id: string, cols: number, rows: number) => void
    /** Terminal output so far (e.g. after reloading the UI). */
    buffer: (id: string) => Promise<string>
    onData: (cb: (id: string, data: string) => void) => Unsubscribe
    /** Agents and running teams have changed */
    onChanged: (cb: (agents: Agent[], teams: Team[]) => void) => Unsubscribe
    /** Agent exited with an error right after start (e.g. invalid start flag) */
    onStartFailed: (cb: (agentName: string, output: string) => void) => Unsubscribe
  }
  code: {
    readFile: (path: string) => Promise<FileReadResult>
    openInVSCode: (path: string, line: number) => Promise<void>
    onFocus: (cb: (focus: CodeFocus) => void) => Unsubscribe
    /** Snippets of all running agents (newest first), e.g. after reloading the UI */
    snippets: () => Promise<Record<string, CodeSnippet[]>>
    /** An agent's snippet list has changed (full list, newest first) */
    onSnippets: (cb: (agentId: string, snippets: CodeSnippet[]) => void) => Unsubscribe
    /** Edited files of all running agents (order = first edit) */
    edits: () => Promise<Record<string, EditedFile[]>>
    /** An agent's list of edited files has changed (full list) */
    onEdits: (cb: (agentId: string, files: EditedFile[]) => void) => Unsubscribe
    /** Agent shows a plan/text (MCP `show_plan`) */
    onPlan: (cb: (plan: CodePlan) => void) => Unsubscribe
    /** Agent asks to have its changes reviewed (MCP `show_diff`) */
    onShowDiff: (cb: (agentId: string, filePath?: string) => void) => Unsubscribe
  }
  /** Inbox: permission requests and notices */
  inbox: {
    permissions: () => Promise<PermissionInfo[]>
    answer: (id: number, answer: PermissionAnswer, message?: string) => Promise<void>
    onPermissions: (cb: (list: PermissionInfo[]) => void) => Unsubscribe
    onNotice: (cb: (notice: UserNotice) => void) => Unsubscribe
  }
  tasks: {
    list: () => Promise<Task[]>
    save: (input: { id?: string; projectId: string; text: string }) => Promise<Task>
    remove: (id: string) => Promise<void>
    setStatus: (id: string, status: TaskStatus) => Promise<void>
    /** Start a new agent with the task */
    start: (id: string, templateId?: string) => Promise<Agent>
    /** Put the task into a running agent's queue */
    assign: (id: string, agentId: string) => Promise<void>
    onChanged: (cb: (tasks: Task[]) => void) => Unsubscribe
  }
  history: {
    list: () => Promise<ArchivedSession[]>
    remove: (id: string) => Promise<void>
    /** Resume the session as an agent (fork = as a copy, the original stays in the history) */
    resume: (id: string, fork?: boolean) => Promise<Agent>
    search: (query: string) => Promise<SessionMatch[]>
    /** Sessions of the project still on disk (agent folder + known worktrees), newest first */
    localSessions: (projectId: string) => Promise<LocalSession[]>
    /** Start an agent with one of these sessions (`claude --resume`); fork = as a copy */
    resumeSession: (projectId: string, sessionId: string, fork?: boolean) => Promise<Agent>
  }
  git: {
    targets: (projectId: string) => Promise<ReviewInfo>
    changes: (projectId: string, targetId: string) => Promise<GitFileChange[]>
    diff: (projectId: string, targetId: string, path: string) => Promise<GitDiff>
    saveFile: (projectId: string, targetId: string, path: string, content: string) => Promise<void>
    discard: (projectId: string, targetId: string, path: string) => Promise<void>
    /** paths empty = all changes; returns git's output */
    commit: (
      projectId: string,
      targetId: string,
      message: string,
      paths?: string[]
    ) => Promise<string>
    /** Merge the worktree's branch into the main folder's current branch */
    merge: (projectId: string, targetId: string) => Promise<string>
    removeWorktree: (projectId: string, targetId: string, force?: boolean) => Promise<void>
  }
  runs: {
    list: (projectId: string) => Promise<RunInfo[]>
    start: (projectId: string, name: string) => Promise<void>
    stop: (projectId: string, name: string) => Promise<void>
    output: (projectId: string, name: string) => Promise<string>
    onChanged: (cb: (projectId: string) => void) => Unsubscribe
    onOutput: (cb: (projectId: string, name: string, chunk: string) => void) => Unsubscribe
  }
  /** Web preview of the project in its own window */
  preview: {
    open: (projectId: string) => Promise<void>
    /** Insert an image of the preview into the agent's prompt as an attachment; returns the file path */
    screenshot: (projectId: string, agentId: string) => Promise<string>
  }
  prompts: {
    list: () => Promise<PromptTemplate[]>
    save: (input: PromptTemplateInput) => Promise<PromptTemplate>
    remove: (id: string) => Promise<void>
  }
  engines: {
    list: () => Promise<Engine[]>
    save: (input: EngineInput) => Promise<Engine>
    remove: (id: string) => Promise<void>
  }
  reports: {
    /** Summary of today (Markdown); projectId empty = all projects */
    daily: (projectId?: string) => Promise<string>
  }
  remote: {
    info: () => Promise<RemoteInfo>
  }
  clipboard: {
    writeText: (text: string) => Promise<void>
    /** Clipboard content for pasting into the terminal: text and whether it holds an image */
    read: () => Promise<{ text: string; hasImage: boolean }>
  }
  /** Ctrl+G in the agent → editor tab in the center instead of an external editor */
  editor: {
    /** Initial text of an open editor tab (null = none open) */
    text: (agentId: string) => Promise<string | null>
    /** Close tab: text = new prompt (null = unchanged), submit = send afterwards */
    finish: (agentId: string, text: string | null, submit: boolean) => Promise<void>
    /** Save an image (e.g. from the clipboard) → file path */
    saveImage: (agentId: string, ext: string, data: ArrayBuffer) => Promise<string>
    pickFiles: () => Promise<string[]>
    /** data: URL for the preview, or null (not an image / too large) */
    imagePreview: (path: string) => Promise<string | null>
    /** Path of a file dropped via drag & drop */
    pathForFile: (file: File) => string
    onOpened: (cb: (agentId: string, text: string) => void) => Unsubscribe
    onAppend: (cb: (agentId: string, text: string) => void) => Unsubscribe
  }
  voice: {
    status: () => Promise<VoiceStatus>
    download: (model: WhisperModelId) => Promise<void>
    deleteModel: (model: WhisperModelId) => Promise<void>
    onProgress: (cb: (p: DownloadProgress) => void) => Unsubscribe
    transcribe: (wav: ArrayBuffer) => Promise<TranscribeResult>
    command: (text: string) => Promise<VoiceCommandResult>
    onGlobalHotkey: (cb: () => void) => Unsubscribe
    /** Read text aloud (short summary of a finished agent) */
    onSpeak: (cb: (text: string) => void) => Unsubscribe
  }
  settings: {
    get: () => Promise<Settings>
    /** Throws if the global shortcut is invalid or taken by another application */
    update: (patch: Partial<Settings>) => Promise<Settings>
    /** Temporarily release the global shortcut (while a new shortcut is being recorded) */
    suspendGlobalHotkey: (suspend: boolean) => Promise<void>
  }
  teams: {
    /** Running teams */
    list: () => Promise<Team[]>
    /** Start a team from a team template for a project (task goes to the first member) */
    start: (projectId: string, teamTemplateId: string, task?: string) => Promise<Team>
    /** Stops all agents of the team */
    stop: (teamId: string) => Promise<void>
  }
  teamTemplates: {
    list: () => Promise<TeamTemplate[]>
    save: (input: TeamTemplateInput) => Promise<TeamTemplate>
    remove: (id: string) => Promise<void>
  }
  templates: {
    list: () => Promise<AgentTemplate[]>
    /** Throws on empty/duplicate name or invalid model */
    save: (input: AgentTemplateInput) => Promise<AgentTemplate>
    remove: (id: string) => Promise<void>
  }
  view: {
    /** Last view shown (may contain agents that have already ended) */
    get: () => Promise<Selection>
    set: (selection: Selection) => Promise<void>
  }
}
