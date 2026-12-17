import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  Agent,
  AgentTemplate,
  CodeFocus,
  CodePlan,
  CodeSnippet,
  EditedFile,
  Engine,
  PermissionInfo,
  Project,
  PromptTemplate,
  Settings,
  Task,
  Team,
  TeamTemplate,
  UserNotice,
  VoiceStatus
} from '../../shared/types'
import InboxPanel, { FileConflict } from './components/InboxPanel'
import ReviewDialog from './components/ReviewDialog'
import TaskBoardDialog from './components/TaskBoardDialog'
import HistoryDialog from './components/HistoryDialog'
import ResumeSessionDialog from './components/ResumeSessionDialog'
import RunDialog from './components/RunDialog'
import ReportDialog from './components/ReportDialog'
import QueueDialog from './components/QueueDialog'
import { EngineDialog, PromptDialog } from './components/LibraryDialogs'
import { usageLine } from './lib/format'
import { isTeamWorker, teamLead } from '../../shared/types'
import type { Selection } from './App'
import Sidebar from './components/Sidebar'
import CenterPane from './components/CenterPane'
import CodePane from './components/CodePane'
import EditorTab from './components/EditorTab'
import { CloseIcon, EditIcon, GridIcon } from './components/Icons'
import { appendToDraft } from './lib/editorText'
import { ClosedTabs, fileTabKey, isTabClosed, snippetsTabKey } from './lib/codeTabs'
import ProjectDialog from './components/ProjectDialog'
import ImportProjectsDialog from './components/ImportProjectsDialog'
import SettingsDialog from './components/SettingsDialog'
import AgentTemplateDialog from './components/AgentTemplateDialog'
import TeamTemplateDialog from './components/TeamTemplateDialog'
import VoiceSetupDialog from './components/VoiceSetupDialog'
import VoiceOverlay, { VoiceJob, VoiceRecording } from './components/VoiceOverlay'
import { DEFAULT_HOTKEYS, matchesAccelerator } from '../../shared/hotkeys'
import { isCapturingHotkey } from './lib/hotkeyCapture'
import {
  disposeTerminal,
  hasTerminal,
  dropSnapshot,
  sendEditorKey,
  snapshotTerminal,
  setAppHotkeys,
  setTerminalLocked,
  setTerminalReadOnly,
  terminalIds,
  writeToTerminal
} from './lib/terminals'
import { Recorder } from './lib/recorder'
import { errorText } from './lib/errors'
import { shownAgentIds, toggleAgent, toggleAgents, toggleProject } from './lib/selection'
import { canRememberLanguage } from '../../shared/voiceLanguage'
import { translate } from '../../shared/i18n'
import { syncLanguage, useT } from './lib/i18n'

type VoiceTarget = { kind: 'agent'; agentId: string } | { kind: 'global' }

/** Time for claude to redraw at the new size after the terminal moves into the editor tab */
const EDITOR_REDRAW_MS = 400
/** If claude does not open an editor within this time afterwards, the tab is closed again */
const EDITOR_OPEN_TIMEOUT_MS = 4000

function Workspace(): React.JSX.Element {
  const t = useT()
  const [projects, setProjects] = useState<Project[]>([])
  const [agents, setAgents] = useState<Agent[]>([])
  const [rawSelection, setSelection] = useState<Selection>(null)
  /** Saved view has been loaded → changes may be saved */
  const viewLoaded = useRef(false)
  const [focusByAgent, setFocusByAgent] = useState<Record<string, CodeFocus>>({})
  /** Code blocks from the replies, per agent (newest first) */
  const [snippetsByAgent, setSnippetsByAgent] = useState<Record<string, CodeSnippet[]>>({})
  /** Files edited by the agent (one tab each on the right) */
  const [editsByAgent, setEditsByAgent] = useState<Record<string, EditedFile[]>>({})
  /** Ctrl+G editor tabs: selected tab in the center (agent id, null = agents view) + drafts */
  const [editorTab, setEditorTab] = useState<string | null>(null)
  /** Tab is opening, but claude has not started the editor yet (see openEditor) */
  const [preparing, setPreparing] = useState<string | null>(null)
  const prepareTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  /** Current agents for timer callbacks */
  const agentsRef = useRef<Agent[]>([])
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [vscodeInstalled, setVscodeInstalled] = useState(false)
  const [settings, setSettings] = useState<Settings>({
    language: 'system',
    voiceModel: null,
    voiceAutoSend: true,
    hotkeyAgentVoice: DEFAULT_HOTKEYS.agentVoice,
    hotkeyGlobalVoice: DEFAULT_HOTKEYS.globalVoice,
    hotkeyEditor: DEFAULT_HOTKEYS.editor,
    agentArgs: '',
    projectFileApp: '',
    folderApp: '',
    voiceRememberLanguage: true,
    voiceLanguage: null,
    voiceFixedLanguage: null,
    showSidePanel: true,
    showEditedFiles: true,
    autoResume: true,
    reviewOnShowDiff: true,
    notifyOnWaiting: true,
    showInbox: true,
    permissionInbox: false,
    voiceReadback: false,
    contextWarnTokens: 150_000,
    priceInput: 0,
    priceOutput: 0,
    remoteEnabled: false,
    remotePort: 8787,
    remoteToken: ''
  })
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  // Inbox: pending permission requests, notices from the agents, dismissed file conflicts
  const [permissions, setPermissions] = useState<PermissionInfo[]>([])
  const [notices, setNotices] = useState<UserNotice[]>([])
  const [dismissedConflicts, setDismissedConflicts] = useState<Set<string>>(new Set())
  const [tasks, setTasks] = useState<Task[]>([])
  const [prompts, setPrompts] = useState<PromptTemplate[]>([])
  const [engines, setEngines] = useState<Engine[]>([])
  /** Most recently shown plan per agent (MCP `show_plan`) */
  const [planByAgent, setPlanByAgent] = useState<Record<string, CodePlan>>({})
  // Workbench dialogs
  const [review, setReview] = useState<{
    projectId: string
    agentId?: string
    filePath?: string
    /** Opened by the agent (`show_diff`), not by the user → "Don't show again" */
    auto?: boolean
  } | null>(null)
  const [tasksFor, setTasksFor] = useState<string | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  /** "Resume session …" for this project */
  const [resumeFor, setResumeFor] = useState<string | null>(null)
  const [reportOpen, setReportOpen] = useState(false)
  const [runFor, setRunFor] = useState<string | null>(null)
  const [queueFor, setQueueFor] = useState<string | null>(null)
  const [promptDialog, setPromptDialog] = useState<{ prompt: PromptTemplate | null } | null>(null)
  const [engineDialog, setEngineDialog] = useState<{ engine: Engine | null } | null>(null)

  const [projectDialog, setProjectDialog] = useState<{ project: Project | null } | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [templates, setTemplates] = useState<AgentTemplate[]>([])
  /** Edit template (template null = new); opened from within the settings */
  const [templateDialog, setTemplateDialog] = useState<{ template: AgentTemplate | null } | null>(
    null
  )
  const [teamTemplates, setTeamTemplates] = useState<TeamTemplate[]>([])
  const [teamDialog, setTeamDialog] = useState<{ team: TeamTemplate | null } | null>(null)
  /** Running teams */
  const [teams, setTeams] = useState<Team[]>([])
  const [voiceSetupOpen, setVoiceSetupOpen] = useState(false)
  const [recording, setRecording] = useState<VoiceRecording | null>(null)
  const [voiceJobs, setVoiceJobs] = useState<VoiceJob[]>([])

  const showError = useCallback((e: unknown) => setToast(errorText(e)), [])
  /**
   * Settings that came from main: apply their interface language, then store them.
   * (The initial state above is only a placeholder and must never be synced.)
   */
  const applySettings = useCallback((s: Settings) => {
    syncLanguage(s.language)
    setSettings(s)
  }, [])
  const refreshVoice = useCallback(() => window.api.voice.status().then(setVoiceStatus), [])

  // ---------------------------------------------------------------- Loading & events
  useEffect(() => {
    const offData = window.api.agents.onData((id, data) => writeToTerminal(id, data))
    const offChanged = window.api.agents.onChanged((list, teamList) => {
      setAgents(list)
      setTeams(teamList)
    })
    // `translate` instead of the hook's `t`: this effect must not re-run when the language changes
    const offFailed = window.api.agents.onStartFailed((name, output) =>
      setToast(
        output
          ? translate('workspace.startFailedWithOutput', { name, output })
          : translate('workspace.startFailed', { name })
      )
    )
    const offFocus = window.api.code.onFocus((f) =>
      setFocusByAgent((m) => ({ ...m, [f.agentId]: f }))
    )
    const offSnippets = window.api.code.onSnippets((id, list) =>
      setSnippetsByAgent((m) => ({ ...m, [id]: list }))
    )
    const offEdits = window.api.code.onEdits((id, list) =>
      setEditsByAgent((m) => ({ ...m, [id]: list }))
    )
    // Ctrl+G in the agent → open the editor tab and switch to it
    const offEditorOpened = window.api.editor.onOpened((id, text) => {
      // Lock immediately, before the tab moves the terminal into another container
      // (otherwise the size changes, and claude cannot redraw right now)
      setTerminalLocked(id, true)
      setDrafts((d) => ({ ...d, [id]: text }))
      setEditorTab(id)
    })
    // Voice text for a locked agent goes into the draft
    const offEditorAppend = window.api.editor.onAppend((id, text) =>
      setDrafts((d) => ({ ...d, [id]: appendToDraft(d[id] ?? '', text) }))
    )
    const offPermissions = window.api.inbox.onPermissions((list) => {
      setPermissions(list)
      // "Always" may have saved a rule on the project → reload the projects
      window.api.projects.list().then(setProjects)
    })
    const offNotice = window.api.inbox.onNotice((n) =>
      setNotices((list) => [n, ...list].slice(0, 20))
    )
    const offTasks = window.api.tasks.onChanged(setTasks)
    const offPlan = window.api.code.onPlan((plan) =>
      setPlanByAgent((m) => ({ ...m, [plan.agentId]: plan }))
    )
    // Agent asks for a review of its changes (MCP `show_diff`)
    const offShowDiff = window.api.code.onShowDiff((agentId, filePath) => {
      const agent = agentsRef.current.find((a) => a.id === agentId)
      if (agent) setReview({ projectId: agent.projectId, agentId, filePath, auto: true })
    })
    // Windows notification clicked → show this agent
    const offFocusRequest = window.api.agents.onFocusRequest((agentId) => {
      setEditorTab(null)
      setSelection({ kind: 'agent', agentId })
    })
    // Read the short summary of a finished agent aloud (Windows speech synthesis)
    const offSpeak = window.api.voice.onSpeak((text) => {
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.lang = /[äöüß]|\b(der|die|das|und|ist|hat|nicht)\b/i.test(text) ? 'de-DE' : 'en-US'
      window.speechSynthesis.speak(utterance)
    })
    window.api.inbox.permissions().then(setPermissions)
    window.api.tasks.list().then(setTasks)
    window.api.prompts.list().then(setPrompts)
    window.api.engines.list().then(setEngines)
    // After reloading the UI: snippets of the running agents collected so far
    window.api.code.snippets().then((all) => setSnippetsByAgent((m) => ({ ...all, ...m })))
    window.api.code.edits().then((all) => setEditsByAgent((m) => ({ ...all, ...m })))

    ;(async () => {
      setProjects(await window.api.projects.list())
      window.api.tools.vscodeInstalled().then(setVscodeInstalled)
      window.api.settings.get().then(applySettings)
      window.api.templates.list().then(setTemplates)
      window.api.teamTemplates.list().then(setTeamTemplates)
      window.api.teams.list().then(setTeams)
      refreshVoice()

      const running = await window.api.agents.list()
      if (running.length > 0) {
        // UI was reloaded, agents are still running → load previous output
        for (const a of running) {
          if (!hasTerminal(a.id)) writeToTerminal(a.id, await window.api.agents.buffer(a.id))
          // Show open editor tabs again
          if (a.editing) {
            const text = await window.api.editor.text(a.id)
            if (text !== null) setDrafts((d) => ({ ...d, [a.id]: d[a.id] ?? text }))
          }
        }
        setAgents(running)
      } else {
        // Fresh app start → restore the agents of the last session
        await window.api.agents.restore().catch(showError)
      }

      // Restore the last shown view (agents no longer running are dropped via
      // `selection`), otherwise the first project with agents (grid)
      const [agentsNow, savedView] = await Promise.all([
        window.api.agents.list(),
        window.api.view.get().catch(() => null)
      ])
      // Set agents in the same render pass, otherwise `selection` discards the view
      setAgents(agentsNow)
      const first = agentsNow[0]?.projectId
      setSelection((s) => s ?? savedView ?? (first ? { kind: 'project', projectId: first } : null))
      viewLoaded.current = true
    })()

    return () => {
      offData()
      offChanged()
      offFocus()
      offSnippets()
      offEdits()
      offEditorOpened()
      offEditorAppend()
      offFailed()
      offPermissions()
      offNotice()
      offTasks()
      offPlan()
      offShowDiff()
      offFocusRequest()
      offSpeak()
    }
  }, [refreshVoice, showError, applySettings])

  // Exited agents: release the terminal
  useEffect(() => {
    const ids = new Set(agents.map((a) => a.id))
    for (const id of terminalIds()) if (!ids.has(id)) disposeTerminal(id)
  }, [agents])

  // Restrict the selection to agents/projects that still exist → the view of an exited agent closes
  const selection = useMemo<Selection>(() => {
    const sel = rawSelection
    if (sel?.kind === 'agent' && !agents.some((a) => a.id === sel.agentId)) return null
    if (sel?.kind === 'project') {
      if (!projects.some((p) => p.id === sel.projectId)) return null
      if (sel.activeAgentId && !agents.some((a) => a.id === sel.activeAgentId)) {
        return { kind: 'project', projectId: sel.projectId }
      }
    }
    if (sel?.kind === 'agents') {
      const ids = sel.agentIds.filter((id) => agents.some((a) => a.id === id))
      if (ids.length === 0) return null
      if (ids.length === 1) return { kind: 'agent', agentId: ids[0] }
      const active =
        sel.activeAgentId && ids.includes(sel.activeAgentId) ? sel.activeAgentId : undefined
      if (ids.length !== sel.agentIds.length || active !== sel.activeAgentId)
        return { kind: 'agents', agentIds: ids, activeAgentId: active }
    }
    return sel
  }, [rawSelection, agents, projects])

  // Save the view – only after the saved one has been loaded (otherwise the initial value overwrites it)
  useEffect(() => {
    if (viewLoaded.current) window.api.view.set(selection).catch(() => {})
  }, [selection])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), toast.length > 120 ? 15000 : 6000)
    return () => clearTimeout(timer)
  }, [toast])

  // ---------------------------------------------------------------- Derived values
  /** Agents whose instruction is currently being written in an editor tab (locked) */
  /** Tabs: locked agents + possibly a tab that is currently opening (`preparing`) */
  const tabAgents = useMemo(
    () => agents.filter((a) => a.editing || a.id === preparing),
    [agents, preparing]
  )
  /** Visible editor tab (null = agents view); closed tabs drop out */
  const activeEditor = tabAgents.find((a) => a.id === editorTab) ?? null

  const activeAgentId = useMemo(() => {
    // In the editor tab: the voice hotkey dictates into this draft
    if (activeEditor) return activeEditor.id
    if (selection?.kind === 'agent') return selection.agentId
    if (selection?.kind === 'project') {
      return (
        selection.activeAgentId ??
        agents.find((a) => a.projectId === selection.projectId)?.id ??
        null
      )
    }
    if (selection?.kind === 'agents') return selection.activeAgentId ?? selection.agentIds[0]
    return null
  }, [selection, agents, activeEditor])

  // Terminals of locked agents accept no input
  useEffect(() => {
    agentsRef.current = agents
    for (const a of agents) {
      setTerminalReadOnly(a.id, isTeamWorker(a)) // team worker: observe only
      setTerminalLocked(a.id, !!a.editing)
    }
  }, [agents])

  /** Close the editor tab and hand the text back to claude */
  const finishEditor = useCallback(
    (agentId: string, text: string | null, submit: boolean) => {
      // Tab was still being set up (editor not open) → just cancel
      clearTimeout(prepareTimers.current[agentId])
      setPreparing((p) => (p === agentId ? null : p))
      dropSnapshot(agentId) // agents view shows the live terminal again
      if (agents.find((a) => a.id === agentId)?.editing) {
        window.api.editor.finish(agentId, text, submit).catch(showError)
      }
      setDrafts((d) => {
        const rest = { ...d }
        delete rest[agentId]
        return rest
      })
      setEditorTab(null)
    },
    [agents, showError]
  )

  /** Tabs on the right closed by the user (until newer content arrives) */
  const [closedTabs, setClosedTabs] = useState<ClosedTabs>({})
  /** Snippets closed one by one (ids; for as long as the app runs) */
  const [closedSnippets, setClosedSnippets] = useState<ReadonlySet<string>>(() => new Set())

  /** Code view: focus of the active agent, otherwise the most recent focus in the selected project. */
  const shownFocus = useMemo(() => {
    if (activeAgentId && focusByAgent[activeAgentId]) return focusByAgent[activeAgentId]
    if (selection?.kind === 'project' || selection?.kind === 'agents') {
      const ids = new Set(shownAgentIds(selection, agents))
      return (
        Object.values(focusByAgent)
          .filter((f) => ids.has(f.agentId))
          .sort((a, b) => b.at - a.at)[0] ?? null
      )
    }
    return null
  }, [activeAgentId, focusByAgent, selection, agents])
  const codeFocus =
    shownFocus && !isTabClosed(closedTabs, fileTabKey(shownFocus.filePath), shownFocus.at)
      ? shownFocus
      : null

  /** Snippets of the active agent (right, "Snippets" tab) – empty while the tab is closed */
  const activeSnippets = useMemo(() => {
    const list = (activeAgentId ? (snippetsByAgent[activeAgentId] ?? []) : []).filter(
      (s) => !closedSnippets.has(s.id)
    )
    if (!activeAgentId || !list.length) return list
    return isTabClosed(closedTabs, snippetsTabKey(activeAgentId), list[0].at) ? [] : list
  }, [activeAgentId, snippetsByAgent, closedTabs, closedSnippets])
  /** Files edited by the active agent (right, one tab each), excluding closed ones */
  const activeEdits = useMemo(
    () =>
      activeAgentId && settings.showEditedFiles
        ? (editsByAgent[activeAgentId] ?? []).filter(
            (e) => !isTabClosed(closedTabs, fileTabKey(e.filePath), e.at)
          )
        : [],
    [activeAgentId, editsByAgent, settings.showEditedFiles, closedTabs]
  )
  /** The active agent's plan (as a tab on the right) as long as it has not been closed */
  const planKey = `plan:${activeAgentId ?? ''}`
  const shownPlan = activeAgentId ? planByAgent[activeAgentId] : undefined
  const activePlan = shownPlan && !isTabClosed(closedTabs, planKey, shownPlan.at) ? shownPlan : null
  // Column only while a tab is open – all closed → column hidden; switched off → never
  const showCodePane =
    settings.showSidePanel &&
    (!!codeFocus || activeSnippets.length > 0 || activeEdits.length > 0 || !!activePlan)

  /**
   * Two running agents have edited the same file (same path = same directory;
   * agents with their own worktree thus never collide).
   */
  const conflicts = useMemo<FileConflict[]>(() => {
    const running = new Set(agents.map((a) => a.id))
    const byFile = new Map<string, { filePath: string; agentIds: string[] }>()
    for (const [agentId, files] of Object.entries(editsByAgent)) {
      if (!running.has(agentId)) continue
      for (const f of files) {
        const key = f.filePath.toLowerCase()
        const entry = byFile.get(key) ?? { filePath: f.filePath, agentIds: [] }
        if (!entry.agentIds.includes(agentId)) entry.agentIds.push(agentId)
        byFile.set(key, entry)
      }
    }
    return [...byFile.entries()]
      .filter(([, e]) => e.agentIds.length > 1)
      .map(([path, e]) => ({ ...e, key: `${path}|${[...e.agentIds].sort().join(',')}` }))
      .filter((c) => !dismissedConflicts.has(c.key))
  }, [agents, editsByAgent, dismissedConflicts])

  const showAgent = useCallback((agentId: string) => {
    setEditorTab(null)
    setSelection({ kind: 'agent', agentId })
  }, [])

  /** Project of the current view (for tasks), otherwise the first one */
  const currentProjectId =
    (selection?.kind === 'project'
      ? selection.projectId
      : agents.find((a) => a.id === activeAgentId)?.projectId) ?? projects[0]?.id

  // ---------------------------------------------------------------- Actions
  const startAgent = useCallback(
    async (projectId: string, task?: string, templateId?: string, engineId?: string) => {
      try {
        const agent = await window.api.agents.start(projectId, { task, templateId, engineId })
        setSelection({ kind: 'agent', agentId: agent.id })
        return agent
      } catch (e) {
        showError(e)
        return null
      }
    },
    [showError]
  )

  /** Start a team from a team template and show all members in the grid. */
  const startTeam = useCallback(
    async (projectId: string, teamTemplateId: string) => {
      try {
        const team = await window.api.teams.start(projectId, teamTemplateId)
        const ids = (await window.api.agents.list())
          .filter((a) => a.teamId === team.id)
          .map((a) => a.id)
        if (ids.length) setSelection({ kind: 'agents', agentIds: ids })
      } catch (e) {
        showError(e)
      }
    },
    [showError]
  )

  const stopTeam = useCallback(
    (team: Team) => {
      const count = agents.filter((a) => a.teamId === team.id).length
      if (!confirm(t('workspace.confirmStopTeam', { name: team.name, count }))) return
      window.api.teams.stop(team.id).catch(showError)
    },
    [agents, showError, t]
  )

  const stopAgent = useCallback(
    (agent: Agent) => {
      const question =
        agent.teamRole === 'orchestrator'
          ? t('workspace.confirmStopOrchestrator', { name: agent.name })
          : t('workspace.confirmStopAgent', { name: agent.name })
      if (!confirm(question)) return
      window.api.agents.stop(agent.id).catch(showError)
    },
    [showError, t]
  )

  const removeProject = useCallback(
    async (p: Project) => {
      const count = agents.filter((a) => a.projectId === p.id).length
      const msg = count
        ? t('workspace.confirmRemoveProjectRunning', { name: p.name, count })
        : t('workspace.confirmRemoveProject', { name: p.name })
      if (!confirm(msg)) return
      await window.api.projects.remove(p.id).catch(showError)
      setProjects(await window.api.projects.list())
      setSelection((s) => (s?.kind === 'project' && s.projectId === p.id ? null : s))
    },
    [agents, showError, t]
  )

  // ---------------------------------------------------------------- Voice control
  const recorder = useRef<Recorder | null>(null)
  const voiceTarget = useRef<VoiceTarget | null>(null)

  const nextJobId = useRef(1)

  const updateJob = useCallback(
    (id: number, patch: Partial<VoiceJob>) =>
      setVoiceJobs((jobs) => jobs.map((j) => (j.id === id ? { ...j, ...patch } : j))),
    []
  )

  /**
   * Stops the recording immediately and continues processing it in the background (recognition,
   * routing via Claude if needed). The app stays usable, new recordings are possible right away.
   */
  const finishVoice = useCallback(async () => {
    const rec = recorder.current
    const target = voiceTarget.current
    recorder.current = null
    voiceTarget.current = null
    setRecording(null)
    if (!rec || !target) return

    const id = nextJobId.current++
    const targetName =
      target.kind === 'agent'
        ? (agents.find((a) => a.id === target.agentId)?.name ?? t('common.agent'))
        : t('workspace.voiceCommandTarget')
    // Show the remembered language so it is visible that automatic detection is skipped
    const knownLanguage =
      settings.voiceFixedLanguage ??
      (settings.voiceRememberLanguage && canRememberLanguage(settings.voiceLanguage)
        ? settings.voiceLanguage
        : null)
    setVoiceJobs((jobs) => [
      ...jobs,
      {
        id,
        state: 'processing',
        target: targetName,
        language: knownLanguage ?? undefined,
        message: knownLanguage ? t('workspace.voiceTranscribing') : t('workspace.voiceDetecting')
      }
    ])
    const fail = (message: string, text?: string): void =>
      updateJob(id, { state: 'error', message, text })

    try {
      const wav = await rec.stop()
      if (!wav) return fail(t('workspace.voiceTooShort'))
      const { text, language, remembered } = await window.api.voice.transcribe(wav)
      // Auto-detected → main may have remembered a new language; refresh the display
      if (!remembered) window.api.settings.get().then(applySettings)
      if (!text) return fail(t('workspace.voiceNothingUnderstood'))
      if (language) updateJob(id, { language })

      if (target.kind === 'agent') {
        const sent = await window.api.agents.sendVoice(target.agentId, text)
        updateJob(id, {
          state: 'done',
          text,
          message: sent ? t('workspace.voiceSent') : t('workspace.voiceEntered')
        })
        return
      }

      updateJob(id, { text, message: t('workspace.voiceRouting') })
      const result = await window.api.voice.command(text)
      if (result.kind === 'sent') {
        updateJob(id, {
          state: 'done',
          message: t(result.sent ? 'workspace.voiceSentTo' : 'workspace.voiceEnteredFor', {
            agent: result.agentName
          })
        })
      } else if (result.kind === 'teamStarted') {
        // Show the grid with all team members
        const names = new Set(result.agentNames)
        const ids = (await window.api.agents.list())
          .filter((a) => names.has(a.name))
          .map((a) => a.id)
        if (ids.length) setSelection({ kind: 'agents', agentIds: ids })
        updateJob(id, {
          state: 'done',
          message: t(
            result.temporary
              ? result.task
                ? 'workspace.voiceTempTeamStartedWithTask'
                : 'workspace.voiceTempTeamStarted'
              : result.task
                ? 'workspace.voiceTeamStartedWithTask'
                : 'workspace.voiceTeamStarted',
            {
              team: result.teamName,
              project: result.projectName,
              agents: result.agentNames.join(', ')
            }
          )
        })
      } else if (result.kind === 'started') {
        const started = (await window.api.agents.list()).find((a) => a.name === result.agentName)
        if (started) setSelection({ kind: 'agent', agentId: started.id })
        updateJob(id, {
          state: 'done',
          message: t(
            result.model
              ? result.task
                ? 'workspace.voiceAgentStartedWithModelAndTask'
                : 'workspace.voiceAgentStartedWithModel'
              : result.task
                ? 'workspace.voiceAgentStartedWithTask'
                : 'workspace.voiceAgentStarted',
            { agent: result.agentName, project: result.projectName, model: result.model ?? '' }
          )
        })
      } else {
        fail(result.message, text)
      }
    } catch (e) {
      fail(errorText(e))
    }
  }, [
    agents,
    updateJob,
    applySettings,
    settings.voiceRememberLanguage,
    settings.voiceLanguage,
    settings.voiceFixedLanguage,
    t
  ])

  const cancelVoice = useCallback(() => {
    recorder.current?.cancel()
    recorder.current = null
    voiceTarget.current = null
    setRecording(null)
  }, [])

  const showVoiceError = useCallback(
    (message: string) => {
      const id = nextJobId.current++
      setVoiceJobs((jobs) => [
        ...jobs,
        { id, state: 'error', target: t('workspace.voiceErrorTarget'), message }
      ])
    },
    [t]
  )

  /** Starts recording, or stops it if a recording is already running. */
  const toggleVoice = useCallback(
    /** agentId: target agent (microphone on the agent); otherwise the active agent */
    async (kind: 'agent' | 'global', agentId?: string) => {
      if (recorder.current) return finishVoice()

      const status = await window.api.voice.status()
      setVoiceStatus(status)
      if (!status.activeModel) {
        setVoiceSetupOpen(true)
        return
      }

      let target: VoiceTarget
      let label: string
      if (kind === 'agent') {
        let agent = agents.find((a) => a.id === (agentId ?? activeAgentId))
        if (!agent) {
          setToast(t('workspace.noActiveAgent'))
          return
        }
        // Team workers can only be observed → instruction goes to their orchestrator
        const watched = isTeamWorker(agent) ? agent : null
        if (watched) agent = teamLead(agents, watched.teamId!) ?? agent
        if (isTeamWorker(agent)) {
          setToast(t('workspace.workerNoOrchestrator', { name: agent.name }))
          return
        }
        // Target stays the worker: main forwards the text to the orchestrator, referring to the worker
        target = { kind: 'agent', agentId: (watched ?? agent).id }
        label = watched
          ? t('workspace.voiceInstructionAbout', { name: agent.name, worker: watched.name })
          : t('workspace.voiceInstructionFor', { name: agent.name })
      } else {
        target = { kind: 'global' }
        label = t('workspace.voiceGlobalExample')
      }

      const rec = new Recorder()
      try {
        await rec.start()
      } catch (e) {
        showVoiceError(t('workspace.micUnavailable', { error: errorText(e) }))
        return
      }
      recorder.current = rec
      voiceTarget.current = target
      setRecording({
        target: kind,
        agentId: target.kind === 'agent' ? target.agentId : undefined,
        label,
        startedAt: Date.now()
      })
    },
    [agents, activeAgentId, finishVoice, showVoiceError, t]
  )

  /**
   * Editor tab for an agent: already open → switch to it. Otherwise show the tab first so claude
   * redraws itself in the (narrower) terminal column, and only then send Ctrl+G –
   * while the editor is open, claude can no longer redraw (see terminals.ts).
   */
  const openEditor = useCallback(
    (agentId: string) => {
      const agent = agents.find((a) => a.id === agentId)
      if (!agent) return
      if (agent.editing) return setEditorTab(agentId)
      if (isTeamWorker(agent)) {
        setToast(t('workspace.workerObserveOnly', { name: agent.name }))
        return
      }
      clearTimeout(prepareTimers.current[agentId])
      // Capture the full-width view → the agents view shows it while the tab is open
      snapshotTerminal(agentId)
      setPreparing(agentId)
      setEditorTab(agentId)
      prepareTimers.current[agentId] = setTimeout(() => {
        sendEditorKey(agentId)
        // No editor? (e.g. an open question/dialog in the agent) → close the tab again
        prepareTimers.current[agentId] = setTimeout(() => {
          if (agentsRef.current.find((a) => a.id === agentId)?.editing) return
          dropSnapshot(agentId)
          setPreparing((p) => (p === agentId ? null : p))
          setToast(t('workspace.editorNotOpened', { name: agent.name }))
        }, EDITOR_OPEN_TIMEOUT_MS)
      }, EDITOR_REDRAW_MS)
    },
    [agents, t]
  )

  // Hotkeys: agent recording + editor tab (in the app), global voice command (from the main process), Esc
  const agentHotkey = settings.hotkeyAgentVoice
  const editorHotkey = settings.hotkeyEditor
  // The terminal must not swallow these hotkeys
  useEffect(() => setAppHotkeys([agentHotkey, editorHotkey]), [agentHotkey, editorHotkey])
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (isCapturingHotkey()) return // hotkey is currently being reassigned in the settings
      if (matchesAccelerator(e, agentHotkey)) {
        e.preventDefault()
        e.stopPropagation()
        toggleVoice('agent')
      } else if (matchesAccelerator(e, editorHotkey)) {
        e.preventDefault()
        e.stopPropagation()
        // No effect inside the editor tab itself; otherwise for the active agent
        if (!activeEditor && activeAgentId) openEditor(activeAgentId)
      } else if (e.key === 'Escape' && recorder.current) {
        e.preventDefault()
        cancelVoice()
      }
    }
    window.addEventListener('keydown', onKey, true)
    const off = window.api.voice.onGlobalHotkey(() => toggleVoice('global'))
    return () => {
      window.removeEventListener('keydown', onKey, true)
      off()
    }
  }, [toggleVoice, cancelVoice, agentHotkey, editorHotkey, activeEditor, activeAgentId, openEditor])

  // Hide finished jobs after a few seconds
  const finishedJobIds = voiceJobs
    .filter((j) => j.state !== 'processing')
    .map((j) => j.id)
    .join(',')
  useEffect(() => {
    if (!finishedJobIds) return
    const ids = new Set(finishedJobIds.split(',').map(Number))
    const timer = setTimeout(() => setVoiceJobs((jobs) => jobs.filter((j) => !ids.has(j.id))), 6000)
    return () => clearTimeout(timer)
  }, [finishedJobIds])

  const recordingTarget = recording?.target ?? null
  const recordingAgentId = recording?.agentId ?? null

  /** `/clear` to an agent: clears its conversation (as if typed in the terminal) */
  const clearAgent = (id: string): void => {
    window.api.agents.sendLine(id, '/clear').catch(showError)
  }

  // ---------------------------------------------------------------- Render
  return (
    <>
      <div className={showCodePane ? 'layout with-code' : 'layout'}>
        <Sidebar
          projects={projects}
          agents={agents}
          selection={selection}
          vscodeInstalled={vscodeInstalled}
          globalVoiceActive={recordingTarget === 'global'}
          globalHotkey={settings.hotkeyGlobalVoice}
          onSelectProject={(id, multi) => {
            setEditorTab(null)
            setSelection(
              multi ? toggleProject(selection, id, agents) : { kind: 'project', projectId: id }
            )
          }}
          onSelectAgent={(id, multi) => {
            // Locked agent → back to its editor tab
            if (!multi && agents.find((a) => a.id === id)?.editing) return setEditorTab(id)
            setEditorTab(null)
            setSelection(
              multi ? toggleAgent(selection, id, agents) : { kind: 'agent', agentId: id }
            )
          }}
          templates={templates}
          teamTemplates={teamTemplates}
          teams={teams}
          onStartAgent={(id, templateId) => startAgent(id, undefined, templateId)}
          onStartTeam={startTeam}
          onStopTeam={stopTeam}
          onSelectTeam={(team, multi) => {
            setEditorTab(null)
            const ids = agents.filter((a) => a.teamId === team.id).map((a) => a.id)
            setSelection(
              multi ? toggleAgents(selection, ids, agents) : { kind: 'agents', agentIds: ids }
            )
          }}
          onStopAgent={stopAgent}
          onRenameAgent={(id, name) => window.api.agents.rename(id, name).catch(showError)}
          onAgentVoiceFor={(id) => toggleVoice('agent', id)}
          onClearAgent={clearAgent}
          recordingAgentId={recordingAgentId}
          onEditPrompt={openEditor}
          editorHotkey={editorHotkey}
          onReorderProjects={(ids) => {
            // show immediately, then take over the saved list
            setProjects((list) => ids.map((id) => list.find((p) => p.id === id)!).filter(Boolean))
            window.api.projects.reorder(ids).then(setProjects).catch(showError)
          }}
          onReorderAgents={(ids) => window.api.agents.reorder(ids).catch(showError)}
          globalVoiceAutoSend={settings.voiceAutoSend}
          onSetVoiceAutoSend={(id, value) =>
            window.api.agents.setVoiceAutoSend(id, value).catch(showError)
          }
          onAddProject={() => setProjectDialog({ project: null })}
          onImportProjects={() => setImportOpen(true)}
          onEditProject={(p) => setProjectDialog({ project: p })}
          onRemoveProject={removeProject}
          onOpenProjectFile={(p) => window.api.projects.openProjectFile(p.id).catch(showError)}
          globalProjectFileApp={settings.projectFileApp}
          globalFolderApp={settings.folderApp}
          onOpenFolder={(p) => window.api.projects.openFolder(p.id).catch(showError)}
          engines={engines}
          onStartEngine={(id, engineId) => startAgent(id, undefined, undefined, engineId)}
          inbox={
            settings.showInbox && (
              <InboxPanel
                agents={agents}
                projects={projects}
                permissions={permissions}
                notices={notices}
                conflicts={conflicts}
                onSelectAgent={showAgent}
                onAnswer={(id, answer, message) =>
                  window.api.inbox.answer(id, answer, message).catch(showError)
                }
                onReply={(id, text) => window.api.agents.sendLine(id, text).catch(showError)}
                onDismissNotice={(id) => setNotices((list) => list.filter((n) => n.id !== id))}
                onDismissConflict={(key) => setDismissedConflicts((s) => new Set(s).add(key))}
              />
            )
          }
          onOpenTasks={(id) => {
            const projectId = id ?? currentProjectId
            if (projectId) setTasksFor(projectId)
            else setToast(t('workspace.createProjectFirst'))
          }}
          onOpenHistory={() => setHistoryOpen(true)}
          onResumeSession={setResumeFor}
          onOpenReport={() => setReportOpen(true)}
          onOpenRun={setRunFor}
          onReview={(projectId, agentId) => setReview({ projectId, agentId })}
          onQueue={setQueueFor}
          onFork={(id) =>
            window.api.agents
              .fork(id)
              .then((a) => showAgent(a.id))
              .catch(showError)
          }
          usageText={(a) => usageLine(a.usage, settings)}
          openTaskCount={tasks.filter((task) => task.status === 'open').length}
          onGlobalVoice={() => toggleVoice('global')}
          onOpenSettings={() => {
            refreshVoice()
            // remembered language is updated in main → reload
            window.api.settings.get().then(applySettings)
            setSettingsOpen(true)
          }}
        />
        <div className="center-column">
          {tabAgents.length > 0 && (
            <nav className="center-tabs">
              <button
                className={`center-tab ${activeEditor ? '' : 'active'}`}
                onClick={() => setEditorTab(null)}
              >
                <GridIcon size={12} /> {t('common.agents')}
              </button>
              {tabAgents.map((a) => (
                <div
                  key={a.id}
                  className={`center-tab ${activeEditor?.id === a.id ? 'active' : ''}`}
                  onClick={() => setEditorTab(a.id)}
                  title={t('workspace.editorTabTooltip', { name: a.name })}
                >
                  <EditIcon size={12} /> {a.name}
                  <button
                    className="icon"
                    title={t('workspace.editorTabCloseTooltip')}
                    onClick={(e) => {
                      e.stopPropagation()
                      finishEditor(a.id, drafts[a.id] ?? null, false)
                    }}
                  >
                    <CloseIcon size={10} />
                  </button>
                </div>
              ))}
            </nav>
          )}
          {activeEditor ? (
            <EditorTab
              key={activeEditor.id}
              agent={activeEditor}
              projectName={projects.find((p) => p.id === activeEditor.projectId)?.name}
              draft={drafts[activeEditor.id] ?? ''}
              onDraftChange={(text) => setDrafts((d) => ({ ...d, [activeEditor.id]: text }))}
              onFinish={(text, submit) => finishEditor(activeEditor.id, text, submit)}
              onError={showError}
            />
          ) : (
            <CenterPane
              selection={selection}
              projects={projects}
              agents={agents}
              activeAgentId={activeAgentId}
              agentVoiceActive={recordingTarget === 'agent'}
              agentHotkey={agentHotkey}
              onActivate={(id) =>
                setSelection((s) =>
                  s?.kind === 'project' || s?.kind === 'agents' ? { ...s, activeAgentId: id } : s
                )
              }
              onOpenAgent={(id) => setSelection({ kind: 'agent', agentId: id })}
              onStartAgent={(id) => startAgent(id)}
              onStopAgent={stopAgent}
              onAgentVoice={() => toggleVoice('agent')}
              onAgentVoiceFor={(id) => toggleVoice('agent', id)}
              onClearAgent={clearAgent}
              recordingAgentId={recordingAgentId}
              onOpenEditor={setEditorTab}
              onEditPrompt={openEditor}
              editorHotkey={editorHotkey}
            />
          )}
        </div>
        {showCodePane && (
          <CodePane
            focus={codeFocus}
            snippets={activeSnippets}
            edits={activeEdits}
            agentName={agents.find((a) => a.id === codeFocus?.agentId)?.name}
            editsAgentName={agents.find((a) => a.id === activeAgentId)?.name}
            vscodeInstalled={vscodeInstalled}
            snippetsKey={snippetsTabKey(activeAgentId ?? '')}
            onCloseTab={(key, at) => setClosedTabs((c) => ({ ...c, [key]: at }))}
            onCloseSnippet={(id) => setClosedSnippets((s) => new Set(s).add(id))}
            plan={activePlan}
            planKey={planKey}
            activityAgent={agents.find((a) => a.id === activeAgentId && !a.engineId)}
          />
        )}
      </div>

      {review && projects.some((p) => p.id === review.projectId) && (
        <ReviewDialog
          key={`${review.projectId}|${review.agentId ?? ''}|${review.filePath ?? ''}`}
          project={projects.find((p) => p.id === review.projectId)!}
          agents={agents}
          agentId={review.agentId}
          filePath={review.filePath}
          dontShowAgain={review.auto ? !settings.reviewOnShowDiff : undefined}
          onDontShowAgain={(hide) =>
            window.api.settings
              .update({ reviewOnShowDiff: !hide })
              .then(applySettings)
              .catch(showError)
          }
          onClose={() => setReview(null)}
        />
      )}
      {tasksFor && (
        <TaskBoardDialog
          projects={projects}
          projectId={tasksFor}
          agents={agents}
          templates={templates}
          tasks={tasks}
          onAgentStarted={(a) => {
            setTasksFor(null)
            showAgent(a.id)
          }}
          onClose={() => setTasksFor(null)}
        />
      )}
      {historyOpen && (
        <HistoryDialog
          projects={projects}
          agents={agents}
          settings={settings}
          onShowAgent={showAgent}
          onClose={() => setHistoryOpen(false)}
        />
      )}
      {resumeFor && projects.some((p) => p.id === resumeFor) && (
        <ResumeSessionDialog
          project={projects.find((p) => p.id === resumeFor)!}
          onShowAgent={showAgent}
          onClose={() => setResumeFor(null)}
        />
      )}
      {reportOpen && <ReportDialog projects={projects} onClose={() => setReportOpen(false)} />}
      {runFor && !projectDialog && projects.some((p) => p.id === runFor) && (
        <RunDialog
          project={projects.find((p) => p.id === runFor)!}
          agent={agents.find((a) => a.id === activeAgentId && a.projectId === runFor)}
          onEditProject={() =>
            setProjectDialog({ project: projects.find((p) => p.id === runFor) ?? null })
          }
          onClose={() => setRunFor(null)}
        />
      )}
      {queueFor && agents.some((a) => a.id === queueFor) && (
        <QueueDialog
          agent={agents.find((a) => a.id === queueFor)!}
          prompts={prompts}
          onClose={() => setQueueFor(null)}
        />
      )}
      {promptDialog && (
        <PromptDialog
          prompt={promptDialog.prompt}
          onClose={() => setPromptDialog(null)}
          onSaved={async () => {
            setPromptDialog(null)
            setPrompts(await window.api.prompts.list())
          }}
        />
      )}
      {engineDialog && (
        <EngineDialog
          engine={engineDialog.engine}
          onClose={() => setEngineDialog(null)}
          onSaved={async () => {
            setEngineDialog(null)
            setEngines(await window.api.engines.list())
          }}
        />
      )}

      <VoiceOverlay
        recording={recording}
        jobs={voiceJobs}
        onStop={finishVoice}
        onCancel={cancelVoice}
        onDismiss={(id) => setVoiceJobs((jobs) => jobs.filter((j) => j.id !== id))}
      />

      {toast && (
        <div className="toast" onClick={() => setToast(null)}>
          {toast}
        </div>
      )}

      {importOpen && (
        <ImportProjectsDialog
          onClose={() => setImportOpen(false)}
          onImported={async (added) => {
            setProjects(await window.api.projects.list())
            if (added.length) setToast(t('workspace.projectsImported', { count: added.length }))
          }}
        />
      )}
      {projectDialog && (
        <ProjectDialog
          project={projectDialog.project}
          vscodeInstalled={vscodeInstalled}
          globalProjectFileApp={settings.projectFileApp}
          globalFolderApp={settings.folderApp}
          onClose={() => setProjectDialog(null)}
          onSaved={async (p) => {
            setProjectDialog(null)
            setProjects(await window.api.projects.list())
            // Edited from within the run dialog → back to it, the view stays
            if (!runFor) setSelection({ kind: 'project', projectId: p.id })
          }}
        />
      )}

      {/* Template dialog replaces the settings while it is open (no stacked modals) */}
      {teamDialog && (
        <TeamTemplateDialog
          team={teamDialog.team}
          templates={templates}
          onClose={() => setTeamDialog(null)}
          onSaved={async () => {
            setTeamDialog(null)
            setTeamTemplates(await window.api.teamTemplates.list())
          }}
        />
      )}

      {templateDialog && (
        <AgentTemplateDialog
          template={templateDialog.template}
          onClose={() => setTemplateDialog(null)}
          onSaved={async () => {
            setTemplateDialog(null)
            setTemplates(await window.api.templates.list())
          }}
        />
      )}

      {settingsOpen &&
        !templateDialog &&
        !teamDialog &&
        !promptDialog &&
        !engineDialog &&
        voiceStatus && (
          <SettingsDialog
            prompts={prompts}
            onEditPrompt={(prompt) => setPromptDialog({ prompt })}
            onRemovePrompt={async (p) => {
              await window.api.prompts.remove(p.id).catch(showError)
              setPrompts(await window.api.prompts.list())
            }}
            engines={engines}
            onEditEngine={(engine) => setEngineDialog({ engine })}
            onRemoveEngine={async (e) => {
              await window.api.engines.remove(e.id).catch(showError)
              setEngines(await window.api.engines.list())
            }}
            settings={settings}
            voiceStatus={voiceStatus}
            vscodeInstalled={vscodeInstalled}
            templates={templates}
            onEditTemplate={(template) => setTemplateDialog({ template })}
            onRemoveTemplate={async (template) => {
              await window.api.templates.remove(template.id).catch(showError)
              setTemplates(await window.api.templates.list())
            }}
            teamTemplates={teamTemplates}
            onEditTeam={(team) => setTeamDialog({ team })}
            onRemoveTeam={async (team) => {
              await window.api.teamTemplates.remove(team.id).catch(showError)
              setTeamTemplates(await window.api.teamTemplates.list())
            }}
            onSettingsChanged={applySettings}
            onVoiceChanged={refreshVoice}
            onClose={() => setSettingsOpen(false)}
          />
        )}

      {voiceSetupOpen && voiceStatus && (
        <VoiceSetupDialog
          status={voiceStatus}
          onChanged={refreshVoice}
          onReady={() => {
            setVoiceSetupOpen(false)
            setToast(t('workspace.voiceReady'))
          }}
          onClose={() => setVoiceSetupOpen(false)}
        />
      )}
    </>
  )
}

export default Workspace
