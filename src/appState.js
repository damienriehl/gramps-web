import {
  getSettings,
  getPermissions,
  getTreeConfig,
  setTreeConfig,
  apiGet,
  Auth,
  SessionExpiredError,
  apiPutPostDelete,
  updateSettings,
  updateTaskStatus,
} from './api.js'
import {listReader} from './paging.js'
import {clearCompanionProfile, fetchCompanionProfile} from './companionApi.js'
import {getCurrentTheme} from './theme.js'
import {fireEvent, makeHandle, translate} from './util.js'
import {
  getTaskLabel,
  getTaskName,
  TASK_LABELS,
  stripTaskPrefix,
} from './taskLabels.js'

const saveRefused = 'Your change was not saved.'
export const saveUnknown =
  'We could not reach the site, so we do not know whether your change was saved.'

const recordPath =
  /^\/api\/(people|families|events|places|sources|citations|repositories|media|notes|tags)(\/[^/]+)?(\/merge\/[^/]+|\/file)?\/?$/
const batchPath =
  /^\/api\/(objects(\/(edit-by-handle|delete(-by-handle)?))?|transactions)\/?$/
const nonRecordPath = /^\/api\/(media\/archive|places\/coordinates)\/?$/
const currentUserPath = '/api/users/-/'

export function getInitialAppState() {
  const auth = new Auth()
  let userProfile
  let lastUser
  const clearCurrentUser = () => {
    userProfile = undefined
    clearCompanionProfile(auth)
  }
  const readUser = (refresh = false) => {
    const {session} = auth
    if (
      userProfile &&
      userProfile.session === session &&
      (userProfile.pending || !refresh)
    )
      return userProfile.result
    const profile = {session, pending: true}
    profile.result = apiGet(auth, currentUserPath).then(result => {
      profile.pending = false
      if (userProfile === profile && auth.isSessionCurrent(session)) {
        if (result.error) userProfile = undefined
        else if (result.data) {
          const before = lastUser
          const user = result.data
          lastUser = user
          if (before) {
            const linkedPersonChanged =
              before.person_handle !== user.person_handle
            if (linkedPersonChanged) clearCompanionProfile(auth)
            if (
              linkedPersonChanged ||
              before.name !== user.name ||
              before.full_name !== user.full_name ||
              before.email !== user.email
            )
              fireEvent(window, 'user:profile-changed', {
                auth,
                linkedPersonChanged: refresh && linkedPersonChanged,
              })
          }
        }
      }
      return resultForSession(session, result)
    })
    userProfile = profile
    return profile.result
  }
  let activeGetCount = 0
  let activeSaveCount = 0
  let lastSaveSucceeded = true

  // In-memory notification log
  const notifications = []
  let unreadCount = 0

  // ---------------------------------------------------------------------------
  // Active background task store
  // ---------------------------------------------------------------------------
  // Each entry: { id, label, taskName, state, progress, info, result,
  //               result_object, createdAt (unix seconds) }
  // taskName is the frontend identifier matching the taskName attribute on
  // <grampsjs-task-progress-indicator> elements (e.g. "exportFile").
  const activeTasks = new Map()

  // Redis result TTL — tasks older than this can no longer be polled for status.
  // Should match the backend's result_expires setting (default 24 h).
  const TASK_TTL_SECONDS = 24 * 60 * 60

  // Total badge count = unread notifications + non-terminal running tasks.
  // Terminal tasks (SUCCESS/FAILURE/REVOKED) linger in activeTasks for ~10 s
  // but are already counted as unread notifications, so exclude them here to
  // avoid double-counting during the grace period.
  const TERMINAL_STATES = new Set(['SUCCESS', 'FAILURE', 'REVOKED'])
  function totalUnreadCount() {
    const runningCount = [...activeTasks.values()].filter(
      t => !TERMINAL_STATES.has(t.state)
    ).length
    return unreadCount + runningCount
  }

  function notifyTasks() {
    fireEvent(window, 'tasks:changed', {tasks: [...activeTasks.values()]})
    // Also update the notification bell count to include running tasks.
    // Re-use notifications:changed so GrampsjsAppBar picks it up without
    // needing a separate listener.
    fireEvent(window, 'notifications:changed', {
      notifications: [...notifications],
      unreadCount: totalUnreadCount(),
    })
  }

  function updateTask(id, patch) {
    const existing = activeTasks.get(id)
    if (!existing) return
    activeTasks.set(id, {...existing, ...patch})
    notifyTasks()
  }

  function removeTask(id) {
    activeTasks.delete(id)
    notifyTasks()
  }

  function startPolling(taskId, session) {
    const doneStates = ['SUCCESS', 'FAILURE', 'REVOKED']
    updateTaskStatus(
      auth,
      taskId,
      status => {
        const entry = activeTasks.get(taskId)
        // If the task result has expired from Redis (TTL elapsed), Celery
        // returns PENDING indefinitely for tasks the backend does not track
        // (no status field, or status "unknown").  Detect this via createdAt
        // age and stop polling to avoid spinning forever.
        const untracked = !status.status || status.status === 'unknown'
        if (untracked && status.state === 'PENDING' && entry?.createdAt) {
          const age = Date.now() / 1000 - entry.createdAt
          if (age > TASK_TTL_SECONDS) {
            addNotification({
              type: 'warning',
              message: entry.label ?? taskId,
              source: 'task',
              detail: {
                info: 'Task status expired (result no longer in backend)',
              },
              userName: entry.userName ?? null,
            })
            if (auth.isSessionCurrent(session)) removeTask(taskId)
            return
          }
        }
        updateTask(taskId, {
          state: status.state,
          progress: status.result_object?.progress ?? -1,
          info: status.info ?? null,
          result: status.result ?? null,
          result_object: status.result_object ?? null,
        })
        if (
          auth.isSessionCurrent(session) &&
          doneStates.includes(status.state)
        ) {
          // Re-read after updateTask so the event payload has the final state.
          const updatedEntry = activeTasks.get(taskId)
          const eventName =
            status.state === 'SUCCESS' ? 'task:complete' : 'task:error'
          fireEvent(window, eventName, {taskId, status: updatedEntry})
          if (!auth.isSessionCurrent(session)) return
          // Add a persistent entry to the notification log.
          if (status.state === 'SUCCESS') {
            addNotification({
              type: 'success',
              message: updatedEntry?.label ?? taskId,
              source: 'task',
              detail: status.result_object ?? {},
              userName: updatedEntry?.userName ?? null,
            })
          } else {
            addNotification({
              type: 'error',
              message: updatedEntry?.label ?? taskId,
              source: 'task',
              detail: {info: status.info, result_object: status.result_object},
              userName: updatedEntry?.userName ?? null,
            })
          }
          setTimeout(() => {
            if (auth.isSessionCurrent(session)) removeTask(taskId)
          }, 10_000)
        }
      },
      1000,
      Infinity,
      () => activeTasks.has(taskId)
    )
  }

  // options.taskName: frontend identifier matching the taskName attribute on
  //   <grampsjs-task-progress-indicator> (used for reconnection on remount).
  // options.createdAt: unix seconds; defaults to now.
  // options.userName: display name of the user who started the task, or null.
  // options.state: initial task state; defaults to 'PENDING'. Pass the
  //   server-reported state when registering tasks discovered via loadActiveTasks()
  //   so tasks already in STARTED/PROGRESS don't briefly flash as PENDING.
  function registerTask(
    id,
    label,
    {
      createdAt = Date.now() / 1000,
      taskName = '',
      userName = null,
      state = 'PENDING',
    } = {}
  ) {
    const session = auth.session
    if (!auth.isSessionCurrent(session) || activeTasks.has(id)) return
    activeTasks.set(id, {
      id,
      label,
      taskName,
      userName,
      state,
      progress: -1,
      info: null,
      result: null,
      result_object: null,
      createdAt,
    })
    notifyTasks()
    if (auth.isSessionCurrent(session)) startPolling(id, session)
  }

  async function loadActiveTasks() {
    const session = auth.session
    // A Guest has no tasks, and the API refuses to list any.
    if (auth.claims?.permissions?.includes('ViewPrivate') === false) return
    const res = await apiGet(auth, '/api/tasks/?include_state=true')
    if (!auth.isSessionCurrent(session) || !res.data) return
    for (const t of res.data) {
      if (!auth.isSessionCurrent(session)) break
      if (
        isTaskActive(t) &&
        !activeTasks.has(t.task_id) &&
        stripTaskPrefix(t.name) in TASK_LABELS
      ) {
        // Ensure created_at is treated as UTC (backend may omit the Z suffix).
        let createdAt
        if (t.created_at) {
          const str =
            t.created_at.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(t.created_at)
              ? t.created_at
              : `${t.created_at}Z`
          const parsed = new Date(str).getTime() / 1000
          createdAt = Number.isFinite(parsed) ? parsed : Date.now() / 1000
        }
        // Without a status field, skip tasks older than the Redis TTL — they
        // appear as PENDING because their result expired, not because they
        // are genuinely still running.
        if (
          !t.status &&
          createdAt &&
          Date.now() / 1000 - createdAt > TASK_TTL_SECONDS
        ) {
          // eslint-disable-next-line no-continue
          continue
        }
        registerTask(t.task_id, getTaskLabel(t.name), {
          createdAt,
          taskName: getTaskName(t.name),
          userName: t.user_name ?? null,
          state: t.state,
        })
      }
    }
  }

  function addNotification({
    type = 'error',
    message = '',
    source = 'api',
    detail = {},
    userName = null,
  }) {
    if (!auth.isSessionCurrent()) return
    const notification = {
      id: makeHandle(),
      type,
      message,
      source,
      detail,
      userName,
      timestamp: new Date(),
      read: false,
    }
    notifications.unshift(notification)
    if (notifications.length > 100) {
      notifications.length = 100
    }
    unreadCount = notifications.filter(n => n.read === false).length
    fireEvent(window, 'notifications:changed', {
      notifications: [...notifications],
      unreadCount: totalUnreadCount(),
    })
  }

  function markAllRead() {
    notifications.forEach(n => {
      // eslint-disable-next-line no-param-reassign
      n.read = true
    })
    unreadCount = 0
    fireEvent(window, 'notifications:changed', {
      notifications: [...notifications],
      unreadCount: totalUnreadCount(),
    })
  }

  function clearNotifications() {
    notifications.length = 0
    unreadCount = 0
    fireEvent(window, 'notifications:changed', {
      notifications: [],
      unreadCount: totalUnreadCount(),
    })
  }

  function notifyCounters() {
    fireEvent(window, 'requests:changed', {
      activeGet: activeGetCount,
      activeSave: activeSaveCount,
      lastSaveSucceeded,
    })
  }

  function clearSessionState() {
    userProfile = undefined
    lastUser = undefined
    activeTasks.clear()
    activeGetCount = 0
    activeSaveCount = 0
    lastSaveSucceeded = true
    clearNotifications()
    notifyTasks()
    notifyCounters()
  }

  auth.onSessionReplaced = clearSessionState

  function resultForSession(session, result) {
    if (auth.isSessionCurrent(session)) return result
    return {
      error: new SessionExpiredError().message,
      errorDetail: {status: 401},
    }
  }

  async function save(method, endpoint, payload, options = {}) {
    const session = auth.session
    const {saving = true, confirmSave} = options
    if (saving && auth.isSessionCurrent(session)) {
      if (activeSaveCount === 0) lastSaveSucceeded = true
      activeSaveCount += 1
      notifyCounters()
    }
    if (!auth.isSessionCurrent(session)) return resultForSession(session)
    const [path] = endpoint.split('?')
    const recordWrite =
      !nonRecordPath.test(path) &&
      (recordPath.test(path) || batchPath.test(path))
    const accountWrite = /^\/api\/users(?:\/|$)/.test(path)
    const result = await apiPutPostDelete(
      auth,
      method,
      endpoint,
      payload,
      accountWrite ? {...options, dbChanged: false} : options
    )
    if (saving && auth.isSessionCurrent(session)) {
      activeSaveCount = Math.max(0, activeSaveCount - 1)
      lastSaveSucceeded &&=
        !('error' in result) && (confirmSave?.(result) ?? true)
      notifyCounters()
    }
    if (!auth.isSessionCurrent(session)) return resultForSession(session)
    if (accountWrite && !('error' in result)) {
      clearCurrentUser()
      if (options.dbChanged !== false) fireEvent(window, 'db:changed')
    }
    if (!recordWrite || !('error' in result)) return result
    const {status, response} = result.errorDetail
    if (
      status === 401 ||
      (status >= 200 && status < 300) ||
      auth.readingBlock ||
      (status === 409 &&
        (response?.error?.reason === 'less_exact' ||
          response?.error?.type === 'task_locked'))
    )
      return result
    const refused = status >= 400 && status < 500
    const strings = this?.i18n?.strings ?? {}
    const message = translate(strings, refused ? saveRefused : saveUnknown)
    const reason =
      refused &&
      (response?.error?.message ||
        response?.message ||
        (status === 403 && translate(strings, result.error)))
    const error = reason ? `${message} ${reason}` : message
    return {...result, error, saveOutcome: refused ? 'refused' : 'unknown'}
  }

  return {
    auth,
    screenSize: 'small',
    settings: getSettings(),
    treeConfig: getTreeConfig(),
    dbInfo: {},
    frontendConfig: window.grampsjsConfig,
    permissions: {
      canAdd: false,
      canEdit: false,
      canViewPrivate: false,
      canManageUsers: false,
      canMergeUsers: false,
      canImport: false,
      canUseChat: false,
      canUpgradeTree: false,
      canEditTree: false,
      canManageBackups: false,
      canViewOtherTree: false,
    },
    i18n: {
      strings: {},
      lang: '',
    },
    path: {
      page: '',
      pageId: '',
      pageId2: '',
    },
    // `background: true` keeps the request out of the progress indicator.
    apiGet: listReader(
      async (endpoint, {background = false, ...options} = {}) => {
        const session = auth.session
        if (!background && auth.isSessionCurrent(session)) {
          activeGetCount += 1
          notifyCounters()
        }
        if (!auth.isSessionCurrent(session)) return resultForSession(session)
        const result = await apiGet(auth, endpoint, options)
        if (!background && auth.isSessionCurrent(session)) {
          activeGetCount = Math.max(0, activeGetCount - 1)
          notifyCounters()
        }
        return resultForSession(session, result)
      },
      auth
    ),
    getCurrentUser: readUser,
    getCompanionProfile: refresh => fetchCompanionProfile(auth, refresh),
    clearCurrentUser,
    apiPost(...args) {
      return save.call(this, 'POST', ...args)
    },
    apiPut(...args) {
      return save.call(this, 'PUT', ...args)
    },
    apiDelete(endpoint, options = {}) {
      const payload = options.payload ?? {}
      return save.call(this, 'DELETE', endpoint, payload, options)
    },
    refreshTokenIfNeeded: (force = false) => auth.getValidAccessToken(force),
    signout: () => auth.signout(),
    updateSettings: (settings = {}, tree = false) =>
      updateSettings(settings, tree),
    updateTreeConfig: async (patch = {}) => {
      const session = auth.session
      const merged = {...getTreeConfig(), ...patch}
      const res = await apiPutPostDelete(
        auth,
        'PUT',
        '/api/trees/-/config',
        merged,
        {saving: false, dbChanged: false}
      )
      if (auth.isSessionCurrent(session) && !('error' in res)) {
        setTreeConfig(merged)
        fireEvent(window, 'treeconfig:changed', merged)
      }
      return resultForSession(session, res)
    },
    replaceTreeConfig: async (config = {}) => {
      const session = auth.session
      const res = await apiPutPostDelete(
        auth,
        'PUT',
        '/api/trees/-/config',
        config,
        {saving: false, dbChanged: false}
      )
      if (auth.isSessionCurrent(session) && !('error' in res)) {
        setTreeConfig(config)
        fireEvent(window, 'treeconfig:changed', config)
      }
      return resultForSession(session, res)
    },
    cacheTreeConfig: config => {
      setTreeConfig(config)
      fireEvent(window, 'treeconfig:changed', config)
    },
    getCurrentTheme: () => getCurrentTheme(getSettings().theme),
    getNotifications() {
      return [...notifications]
    },
    addNotification,
    markAllRead,
    clearNotifications,
    clearSessionState,
    registerTask,
    loadActiveTasks,
    getActiveTasks() {
      return [...activeTasks.values()]
    },
  }
}

// Tasks listed by the API have a `status` field that is kept accurate (lost
// and pre-upgrade tasks are neither queued nor running). Tasks tracked in this
// tab only have the Celery state.
export function isTaskActive(task) {
  if (task?.status) {
    return ['queued', 'running'].includes(task.status)
  }
  return ['PENDING', 'STARTED', 'PROGRESS'].includes(task?.state)
}

export function appStateUpdatePermissions(appState) {
  const rawPermissions = getPermissions()
  const permissions = {
    canAdd: rawPermissions.includes('AddObject'),
    canEdit: rawPermissions.includes('EditObject'),
    canViewPrivate: rawPermissions.includes('ViewPrivate'),
    canManageUsers: rawPermissions.includes('EditOtherUser'),
    // site admins only, like the API's user merge
    canMergeUsers:
      rawPermissions.includes('EditOtherTreeUser') &&
      rawPermissions.includes('DeleteOtherTreeUser'),
    canImport: rawPermissions.includes('ImportFile'),
    canUseChat: rawPermissions.includes('UseChat'),
    canUpgradeTree: rawPermissions.includes('UpgradeSchema'),
    canEditTree: rawPermissions.includes('EditTree'),
    canManageBackups: rawPermissions.includes('ManageBackups'),
    // Granted to server Administrators only, not Owners - used to gate
    // server-wide actions like creating a new tree.
    canViewOtherTree: rawPermissions.includes('ViewOtherTree'),
  }
  // Return the same object reference if permissions haven't changed,
  // to avoid triggering unnecessary re-renders (which would reset open dialogs).
  const existing = appState.permissions
  if (
    existing &&
    Object.keys(permissions).every(key => existing[key] === permissions[key])
  ) {
    return appState
  }
  return {...appState, permissions}
}
