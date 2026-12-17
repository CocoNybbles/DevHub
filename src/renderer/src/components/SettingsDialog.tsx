import { useEffect, useState } from 'react'
import type {
  AgentTemplate,
  Engine,
  PromptTemplate,
  RemoteInfo,
  Settings,
  TeamTemplate,
  VoiceStatus
} from '../../../shared/types'
import { validateAgentArgs } from '../../../shared/agentArgs'
import { errorText } from '../lib/errors'
import AgentArgsHelp from './AgentArgsHelp'
import { DEFAULT_HOTKEYS } from '../../../shared/hotkeys'
import HotkeyInput from './HotkeyInput'
import Modal from './Modal'
import ProgramInput from './ProgramInput'
import VoiceModels from './VoiceModels'
import { canRememberLanguage, FIXED_LANGUAGES } from '../../../shared/voiceLanguage'
import { getLocale, LANGUAGE_CODES, LANGUAGES, type LanguageSetting } from '../../../shared/i18n'
import { syncLanguage, useT } from '../lib/i18n'

/** whisper language code → name in the interface language, e.g. "German" (fallback: the code) */
function languageName(code: string): string {
  try {
    return new Intl.DisplayNames([getLocale()], { type: 'language' }).of(code) ?? code
  } catch {
    return code
  }
}

/** Pages of the settings dialog (order = navigation) */
const PAGES = [
  { id: 'general', icon: '⚙️' },
  { id: 'agents', icon: '🤖' },
  { id: 'library', icon: '📚' },
  { id: 'notifications', icon: '🔔' },
  { id: 'voice', icon: '🎤' },
  { id: 'hotkeys', icon: '⌨️' },
  { id: 'usage', icon: '📊' },
  { id: 'remote', icon: '📱' }
] as const
type PageId = (typeof PAGES)[number]['id']

/** Page shown last – reopening the dialog continues there (for as long as the app runs) */
const PAGE_KEY = 'devhub.settingsPage'
function lastPage(): PageId {
  const saved = sessionStorage.getItem(PAGE_KEY)
  return PAGES.find((p) => p.id === saved)?.id ?? 'general'
}

interface Props {
  settings: Settings
  voiceStatus: VoiceStatus
  /** For displaying the default program for folders */
  vscodeInstalled: boolean
  templates: AgentTemplate[]
  /** null = create a new template */
  onEditTemplate: (t: AgentTemplate | null) => void
  onRemoveTemplate: (t: AgentTemplate) => void
  teamTemplates: TeamTemplate[]
  /** null = create a new team */
  onEditTeam: (t: TeamTemplate | null) => void
  onRemoveTeam: (t: TeamTemplate) => void
  onSettingsChanged: (s: Settings) => void
  onVoiceChanged: () => void
  onClose: () => void
  prompts: PromptTemplate[]
  /** null = create a new prompt */
  onEditPrompt: (p: PromptTemplate | null) => void
  onRemovePrompt: (p: PromptTemplate) => void
  engines: Engine[]
  /** null = create a new engine */
  onEditEngine: (e: Engine | null) => void
  onRemoveEngine: (e: Engine) => void
}

/**
 * Group of settings with a heading (and optionally an action on the right, e.g. "New …").
 * Without a title (page with a single group), the page title is the heading.
 */
function Group(p: {
  title?: string
  action?: React.ReactNode
  help?: React.ReactNode
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="settings-group">
      {(p.title || p.action) && (
        <div className="settings-group-header">
          <h4>{p.title}</h4>
          {p.action}
        </div>
      )}
      {p.children && <div className="settings-card">{p.children}</div>}
      {p.help && <p className="settings-group-help muted small">{p.help}</p>}
    </section>
  )
}

/** One line in a card: label + help on the left, control on the right */
function Row(p: {
  label: React.ReactNode
  help?: React.ReactNode
  error?: string | null
  disabled?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className={p.disabled ? 'setting-row disabled' : 'setting-row'}>
      <div className="setting-text">
        <span className="setting-label">{p.label}</span>
        {p.error ? (
          <small className="error">{p.error}</small>
        ) : (
          p.help && <small className="muted">{p.help}</small>
        )}
      </div>
      <div className="setting-control">{p.children}</div>
    </div>
  )
}

/** On/off setting as a switch */
function Toggle(p: {
  label: React.ReactNode
  help?: React.ReactNode
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}): React.JSX.Element {
  return (
    <label className={p.disabled ? 'setting-row toggle disabled' : 'setting-row toggle'}>
      <div className="setting-text">
        <span className="setting-label">{p.label}</span>
        {p.help && <small className="muted">{p.help}</small>}
      </div>
      <input
        type="checkbox"
        className="switch"
        checked={p.checked}
        disabled={p.disabled}
        onChange={(e) => p.onChange(e.target.checked)}
      />
    </label>
  )
}

/** Number as a setting: draft kept locally, saved when leaving the field */
function NumberSetting(p: {
  label: string
  value: number
  help: string
  step?: number
  onSave: (value: number) => Promise<void>
}): React.JSX.Element {
  const [draft, setDraft] = useState(String(p.value))
  const [error, setError] = useState<string | null>(null)
  return (
    <Row label={p.label} help={p.help} error={error}>
      <input
        type="number"
        className="setting-number"
        min={0}
        step={p.step ?? 1}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value)
          setError(null)
        }}
        onBlur={() => {
          const n = Number(draft.replace(',', '.'))
          if (n === p.value) return
          p.onSave(n).catch((e) => setError(errorText(e)))
        }}
      />
    </Row>
  )
}

/** Remote access: switch, port and the addresses for the phone */
function RemoteSettings({
  settings,
  update
}: {
  settings: Settings
  update: (patch: Partial<Settings>) => Promise<void>
}): React.JSX.Element {
  const t = useT()
  const [info, setInfo] = useState<RemoteInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { remoteEnabled, remotePort, remoteToken } = settings
  useEffect(() => {
    let cancelled = false
    // Wait briefly: the server reports a port in use only after starting
    const timer = setTimeout(
      () => window.api.remote.info().then((i) => !cancelled && setInfo(i)),
      400
    )
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [remoteEnabled, remotePort, remoteToken])
  const change = (patch: Partial<Settings>): void => {
    setError(null)
    update(patch).catch((e) => setError(errorText(e)))
  }
  return (
    <Group help={t('settings.remoteHelp')}>
      <Toggle
        label={t('settings.remoteEnable')}
        checked={remoteEnabled}
        onChange={(remoteEnabled) => change({ remoteEnabled })}
      />
      {remoteEnabled && !settings.showInbox && (
        <p className="setting-warning">{t('settings.remoteWithoutInbox')}</p>
      )}
      {remoteEnabled && (
        <NumberSetting
          key={remotePort}
          label={t('settings.remotePort')}
          value={remotePort}
          help="1024–65535"
          onSave={(port) => update({ remotePort: port })}
        />
      )}
      {remoteEnabled && (info?.error || info?.running) && (
        <div className="setting-block">
          {info?.error && <small className="error">{info.error}</small>}
          {info?.running && (
            <>
              <span className="setting-label">{t('settings.remoteAddresses')}</span>
              {info.urls.length === 0 && (
                <small className="muted">{t('settings.remoteNoAddress')}</small>
              )}
              {info.urls.map((url) => (
                <div key={url} className="remote-url">
                  <code>{url}</code>
                  <button className="link" onClick={() => window.api.clipboard.writeText(url)}>
                    {t('settings.remoteCopy')}
                  </button>
                </div>
              ))}
              <button
                className="link"
                title={t('settings.remoteNewAddressTooltip')}
                onClick={() => change({ remoteToken: '' })}
              >
                {t('settings.remoteNewAddress')}
              </button>
            </>
          )}
        </div>
      )}
      {error && (
        <div className="setting-block">
          <small className="error">{error}</small>
        </div>
      )}
    </Group>
  )
}

/**
 * Program path as a setting: draft kept locally, saved when leaving the field or after
 * picking/resetting. The main process rejects invalid paths → error, old value stays.
 */
function ProgramSetting(p: {
  label: string
  value: string
  placeholder: string
  help: string
  onSave: (value: string) => Promise<void>
}): React.JSX.Element {
  const [draft, setDraft] = useState(p.value)
  const [error, setError] = useState<string | null>(null)
  const save = async (value: string): Promise<void> => {
    if (value.trim() === p.value) return
    try {
      await p.onSave(value)
    } catch (e) {
      setError(errorText(e))
    }
  }
  return (
    <div className="setting-block">
      <span className="setting-label">{p.label}</span>
      <ProgramInput
        value={draft}
        onChange={(v) => {
          setDraft(v)
          setError(null)
        }}
        onCommit={save}
        placeholder={p.placeholder}
      />
      {error ? <small className="error">{error}</small> : <small className="muted">{p.help}</small>}
    </div>
  )
}

/** List of templates/prompts/engines with edit + delete per entry */
function ItemList<T extends { id: string; name: string }>(p: {
  items: T[]
  detail: (item: T) => string
  confirmDelete: (item: T) => string
  onEdit: (item: T) => void
  onRemove: (item: T) => void
  empty: string
}): React.JSX.Element {
  const t = useT()
  if (!p.items.length) return <div className="setting-empty muted">{p.empty}</div>
  return (
    <>
      {p.items.map((item) => (
        <div key={item.id} className="setting-item">
          <span className="template-info">
            <span className="template-name">{item.name}</span>
            <span className="muted"> · {p.detail(item)}</span>
          </span>
          <button className="link" onClick={() => p.onEdit(item)}>
            {t('common.edit')}
          </button>
          <button
            className="link danger"
            onClick={() => {
              if (confirm(p.confirmDelete(item))) p.onRemove(item)
            }}
          >
            {t('common.delete')}
          </button>
        </div>
      ))}
    </>
  )
}

function SettingsDialog(props: Props): React.JSX.Element {
  const { settings, voiceStatus } = props
  const t = useT()
  const [page, setPageState] = useState<PageId>(lastPage)
  const setPage = (id: PageId): void => {
    sessionStorage.setItem(PAGE_KEY, id)
    setPageState(id)
  }

  const update = async (patch: Partial<Settings>): Promise<void> =>
    props.onSettingsChanged(await window.api.settings.update(patch))

  // Interface language: saved right away; the whole UI switches without a restart
  const changeLanguage = async (language: LanguageSetting): Promise<void> => {
    const next = await window.api.settings.update({ language })
    syncLanguage(next.language)
    props.onSettingsChanged(next)
  }

  // Start flags: draft kept locally, saved when leaving the field or closing
  const [argsDraft, setArgsDraft] = useState(settings.agentArgs)
  const [argsSaveError, setArgsSaveError] = useState<string | null>(null)
  const argsError = validateAgentArgs(argsDraft) ?? argsSaveError
  const saveArgs = async (): Promise<boolean> => {
    if (validateAgentArgs(argsDraft)) return false
    if (argsDraft.trim() === settings.agentArgs) return true
    try {
      await update({ agentArgs: argsDraft })
      return true
    } catch (e) {
      setArgsSaveError(errorText(e))
      return false
    }
  }
  // Invalid values are not saved (dialog closes anyway, old value stays)
  const close = async (): Promise<void> => {
    await saveArgs()
    props.onClose()
  }

  const general = (
    <>
      <Group title={t('settings.languageTitle')}>
        <Row label={t('settings.languageLabel')}>
          <select
            value={settings.language}
            onChange={(e) => changeLanguage(e.target.value as LanguageSetting)}
          >
            <option value="system">{t('settings.languageSystem')}</option>
            {LANGUAGE_CODES.map((code) => (
              <option key={code} value={code}>
                {LANGUAGES[code].name}
              </option>
            ))}
          </select>
        </Row>
      </Group>
      <Group title={t('settings.filePreviewTitle')}>
        <Toggle
          label={t('settings.showSidePanel')}
          help={t('settings.showSidePanelHelp')}
          checked={settings.showSidePanel}
          onChange={(showSidePanel) => update({ showSidePanel })}
        />
        <Toggle
          label={t('settings.showEditedFiles')}
          help={t('settings.showEditedFilesHelp')}
          checked={settings.showEditedFiles}
          disabled={!settings.showSidePanel}
          onChange={(showEditedFiles) => update({ showEditedFiles })}
        />
      </Group>
      <Group title={t('settings.openWithTitle')} help={t('settings.openWithPerProject')}>
        <ProgramSetting
          label={t('settings.projectFileAppLabel')}
          value={settings.projectFileApp}
          placeholder={t('settings.projectFileAppPlaceholder')}
          help={t('settings.projectFileAppHelp')}
          onSave={(projectFileApp) => update({ projectFileApp })}
        />
        <ProgramSetting
          label={t('settings.folderAppLabel')}
          value={settings.folderApp}
          placeholder={props.vscodeInstalled ? 'VS Code' : t('settings.windowsExplorer')}
          help={
            props.vscodeInstalled
              ? t('settings.folderAppHelpVscode')
              : t('settings.folderAppHelpExplorer')
          }
          onSave={(folderApp) => update({ folderApp })}
        />
      </Group>
    </>
  )

  const agents = (
    <>
      <Group title={t('settings.agentStartTitle')}>
        <div className="setting-block">
          <span className="setting-label">{t('settings.agentArgsLabel')}</span>
          <input
            className="mono"
            value={argsDraft}
            onChange={(e) => {
              setArgsDraft(e.target.value)
              setArgsSaveError(null)
            }}
            onBlur={saveArgs}
            placeholder={t('settings.agentArgsPlaceholder')}
            spellCheck={false}
          />
          {argsError ? (
            <p className="error small">{argsError}</p>
          ) : (
            <AgentArgsHelp scope="global" />
          )}
        </div>
        <Toggle
          label={t('settings.autoResume')}
          help={t('settings.autoResumeHelp')}
          checked={settings.autoResume}
          onChange={(autoResume) => update({ autoResume })}
        />
      </Group>
      <Group
        title={t('settings.enginesTitle')}
        help={t('settings.enginesHelp')}
        action={
          <button className="small" onClick={() => props.onEditEngine(null)}>
            {t('settings.newEngine')}
          </button>
        }
      >
        <ItemList
          items={props.engines}
          detail={(e) => e.command}
          confirmDelete={(e) => t('settings.confirmDeleteEngine', { name: e.name })}
          onEdit={props.onEditEngine}
          onRemove={props.onRemoveEngine}
          empty={t('settings.emptyEngines')}
        />
      </Group>
    </>
  )

  const library = (
    <>
      <Group
        title={t('settings.templatesTitle')}
        help={t('settings.templatesHelp')}
        action={
          <button className="small" onClick={() => props.onEditTemplate(null)}>
            {t('settings.newTemplate')}
          </button>
        }
      >
        <ItemList
          items={props.templates}
          detail={(tpl) =>
            (tpl.model || t('settings.templateModelFromFlags')) +
            (tpl.instructions ? ` · ${tpl.instructions}` : '')
          }
          confirmDelete={(tpl) => t('settings.confirmDeleteTemplate', { name: tpl.name })}
          onEdit={props.onEditTemplate}
          onRemove={props.onRemoveTemplate}
          empty={t('settings.emptyTemplates')}
        />
      </Group>
      <Group
        title={t('common.teams')}
        help={t('settings.teamsHelp')}
        action={
          <button className="small" onClick={() => props.onEditTeam(null)}>
            {t('settings.newTeam')}
          </button>
        }
      >
        <ItemList
          items={props.teamTemplates}
          detail={(team) =>
            team.members
              .map(
                (m) => props.templates.find((x) => x.id === m.templateId)?.name ?? t('common.agent')
              )
              .join(', ')
          }
          confirmDelete={(team) => t('settings.confirmDeleteTeam', { name: team.name })}
          onEdit={props.onEditTeam}
          onRemove={props.onRemoveTeam}
          empty={t('settings.emptyTeams')}
        />
      </Group>
      <Group
        title={t('settings.promptsTitle')}
        help={t('settings.promptsHelp')}
        action={
          <button className="small" onClick={() => props.onEditPrompt(null)}>
            {t('settings.newPrompt')}
          </button>
        }
      >
        <ItemList
          items={props.prompts}
          detail={(p) => p.text}
          confirmDelete={(p) => t('settings.confirmDeletePrompt', { name: p.name })}
          onEdit={props.onEditPrompt}
          onRemove={props.onRemovePrompt}
          empty={t('settings.emptyPrompts')}
        />
      </Group>
    </>
  )

  const notifications = (
    <Group>
      <Toggle
        label={t('settings.notifyOnWaiting')}
        checked={settings.notifyOnWaiting}
        onChange={(notifyOnWaiting) => update({ notifyOnWaiting })}
      />
      <Toggle
        label={t('settings.showInbox')}
        help={t('settings.showInboxHelp')}
        checked={settings.showInbox}
        onChange={(showInbox) => update({ showInbox })}
      />
      {settings.remoteEnabled && !settings.showInbox && (
        <p className="setting-warning">{t('settings.remoteWithoutInbox')}</p>
      )}
      <Toggle
        label={t('settings.permissionInbox')}
        help={t('settings.permissionInboxHelp')}
        checked={settings.permissionInbox}
        disabled={!settings.showInbox}
        onChange={(permissionInbox) => update({ permissionInbox })}
      />
      <Toggle
        label={t('settings.reviewOnShowDiff')}
        checked={settings.reviewOnShowDiff}
        onChange={(reviewOnShowDiff) => update({ reviewOnShowDiff })}
      />
    </Group>
  )

  const voice = (
    <>
      <Group title={t('settings.voiceTitle')}>
        <Toggle
          label={t('settings.voiceAutoSend')}
          help={t('settings.voiceAutoSendHelp')}
          checked={settings.voiceAutoSend}
          onChange={(voiceAutoSend) => update({ voiceAutoSend })}
        />
        <Row
          label={t('settings.spokenLanguageLabel')}
          help={settings.voiceFixedLanguage ? t('settings.spokenLanguageFixedHelp') : undefined}
        >
          <select
            value={settings.voiceFixedLanguage ?? ''}
            onChange={(e) => update({ voiceFixedLanguage: e.target.value || null })}
          >
            <option value="">{t('settings.spokenLanguageAuto')}</option>
            {FIXED_LANGUAGES.map((code) => (
              <option key={code} value={code}>
                {t('settings.spokenLanguageAlways', { language: languageName(code) })}
              </option>
            ))}
          </select>
        </Row>
        {!settings.voiceFixedLanguage && (
          <Toggle
            label={t('settings.voiceRememberLanguage')}
            help={
              settings.voiceRememberLanguage &&
              (canRememberLanguage(settings.voiceLanguage) ? (
                <>
                  {t('settings.rememberedBefore')}
                  <strong>{languageName(settings.voiceLanguage)}</strong>
                  {t('settings.rememberedAfter')}{' '}
                  <button
                    className="link"
                    onClick={(e) => {
                      e.preventDefault()
                      update({ voiceLanguage: null })
                    }}
                  >
                    {t('settings.rememberedForget')}
                  </button>
                </>
              ) : (
                t('settings.rememberedNone')
              ))
            }
            checked={settings.voiceRememberLanguage}
            onChange={(voiceRememberLanguage) => update({ voiceRememberLanguage })}
          />
        )}
        <Toggle
          label={t('settings.voiceReadback')}
          help={t('settings.voiceReadbackHelp')}
          checked={settings.voiceReadback}
          onChange={(voiceReadback) => update({ voiceReadback })}
        />
      </Group>
      <Group title={t('settings.voiceModelTitle')}>
        <div className="setting-block">
          <VoiceModels status={voiceStatus} onChanged={props.onVoiceChanged} />
        </div>
      </Group>
    </>
  )

  const hotkeys = (
    <Group help={t('settings.hotkeysHelp')}>
      <Row label={t('settings.hotkeyAgentVoice')}>
        <HotkeyInput
          value={settings.hotkeyAgentVoice}
          defaultValue={DEFAULT_HOTKEYS.agentVoice}
          onChange={(hotkeyAgentVoice) => update({ hotkeyAgentVoice })}
        />
      </Row>
      <Row label={t('settings.hotkeyGlobalVoice')}>
        <HotkeyInput
          global
          value={settings.hotkeyGlobalVoice}
          defaultValue={DEFAULT_HOTKEYS.globalVoice}
          onChange={(hotkeyGlobalVoice) => update({ hotkeyGlobalVoice })}
        />
      </Row>
      <Row label={t('settings.hotkeyEditor')}>
        <HotkeyInput
          value={settings.hotkeyEditor}
          defaultValue={DEFAULT_HOTKEYS.editor}
          onChange={(hotkeyEditor) => update({ hotkeyEditor })}
        />
      </Row>
      <Row label={t('settings.hotkeyCancelRecording')}>
        <kbd>Esc</kbd>
      </Row>
    </Group>
  )

  const usage = (
    <>
      <Group title={t('settings.contextTitle')}>
        <NumberSetting
          label={t('settings.contextWarnLabel')}
          value={settings.contextWarnTokens}
          step={10000}
          help={t('settings.contextWarnHelp')}
          onSave={(contextWarnTokens) => update({ contextWarnTokens })}
        />
      </Group>
      <Group title={t('settings.pricesTitle')}>
        <NumberSetting
          label={t('settings.priceInputLabel')}
          value={settings.priceInput}
          step={0.5}
          help={t('settings.priceInputHelp')}
          onSave={(priceInput) => update({ priceInput })}
        />
        <NumberSetting
          label={t('settings.priceOutputLabel')}
          value={settings.priceOutput}
          step={0.5}
          help={t('settings.priceOutputHelp')}
          onSave={(priceOutput) => update({ priceOutput })}
        />
      </Group>
    </>
  )

  const content: Record<PageId, React.ReactNode> = {
    general,
    agents,
    library,
    notifications,
    voice,
    hotkeys,
    usage,
    remote: <RemoteSettings settings={settings} update={update} />
  }

  return (
    <Modal
      title={t('common.settings')}
      onClose={close}
      width={900}
      className="settings-modal"
      footer={<button onClick={close}>{t('common.close')}</button>}
    >
      <div className="settings-layout">
        <nav className="settings-nav">
          {PAGES.map((p) => (
            <button
              key={p.id}
              className={p.id === page ? 'settings-nav-item active' : 'settings-nav-item'}
              onClick={() => setPage(p.id)}
            >
              <span className="settings-nav-icon">{p.icon}</span>
              {t(`settings.page_${p.id}`)}
            </button>
          ))}
        </nav>
        <div className="settings-content" key={page}>
          <h3 className="settings-page-title">{t(`settings.page_${page}`)}</h3>
          {content[page]}
        </div>
      </div>
    </Modal>
  )
}

export default SettingsDialog
