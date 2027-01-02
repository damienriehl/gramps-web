import {css, html, LitElement} from 'lit'
import '@material/web/dialog/dialog.js'
import '@material/web/button/text-button.js'

import {changeRows, deepEqual, formatDate, recordPart} from './chatProposal.js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {personName} from './personName.js'
import {fireEvent, objectTypeToEndpoint, toWritableObject} from './util.js'

const recordUrl =
  /^\/api\/(people|families|events|places|sources|citations|repositories|media|notes|tags)(\/[^/]+)?\/?$/
const baseline = Symbol('record as read')
export const changedMessage =
  'Somebody else changed this page. Your change was not saved.'

export function versionedRead(url) {
  const [path, query = ''] = url.split('?')
  if (
    !recordUrl.test(path) ||
    /^\/api\/(media\/archive|places\/coordinates)\/?$/.test(path) ||
    /(?:^|&)keys=/.test(query)
  ) {
    return url
  }
  if (/(?:^|&)versions=1(?:&|$)/.test(query)) return url
  return `${url}${query ? '&' : '?'}versions=1`
}

function recordFields(record) {
  const fields = toWritableObject(record)
  delete fields._class
  delete fields.record_version
  return fields
}

// Keep the loaded values with the record through object spreads. Symbols
// aren't included in the JSON sent to the server.
export function rememberRecords(data) {
  if (!data || typeof data !== 'object') return
  if (data.record_version !== undefined) {
    Object.assign(data, {[baseline]: structuredClone(recordFields(data))})
  }
  Object.values(data).forEach(rememberRecords)
}

export function recordChanged(result) {
  return (
    result?.errorDetail?.status === 409 &&
    result.errorDetail.response?.error?.reason === 'record_changed'
  )
}

export function saveGrant(auth) {
  return [...(auth?.claims?.permissions ?? [])].sort().join(' ')
}

export function showSaveIssue(appState, issue) {
  const {auth} = appState
  fireEvent(window, 'record-save:issue', {
    ...issue,
    auth,
    session: auth?.session,
    grant: saveGrant(auth),
  })
}

export function showRecordChanged(
  appState,
  url,
  draft,
  before = draft?.[baseline],
  refresh
) {
  showSaveIssue(appState, {
    message: changedMessage,
    draft,
    before,
    newest: () => appState.apiGet(url.split('?')[0], {cache: 'no-store'}),
    reference: (type, handle) => {
      const endpoint = objectTypeToEndpoint[type]
      return endpoint
        ? appState.apiGet(`/api/${endpoint}/${handle}`, {background: true})
        : {}
    },
    refresh,
  })
}

export function savedRecord(result, handle) {
  if (!Array.isArray(result.data)) return undefined
  return result.data.findLast(entry => entry.new?.handle === handle)?.new
}

// A version read after our write can already belong to somebody else's
// edit. Only pair it with our saved values if the whole record matches.
export async function readSavedRecord(appState, url, saved, draft) {
  if (
    saved.record_version !== undefined ||
    (!appState.permissions?.canEdit &&
      !appState.auth?.claims?.permissions?.includes('EditObject'))
  )
    return {data: saved}
  const result = await appState.apiGet(url, {cache: 'no-store'})
  if (result.error || result.data?.record_version === undefined) return result
  if (deepEqual(recordFields(saved), recordFields(result.data))) return result
  if (draft) showRecordChanged(appState, url, draft, saved)
  return {error: changedMessage}
}

export function mayBeDuplicate({status, response} = {}) {
  if (response === undefined) return status === 400 || status === 409
  // The same refusal can also mean a duplicate Gramps ID. Check the handle.
  const message = response?.error?.message ?? response?.message
  return (
    (status === 400 && message === 'Error while adding object') ||
    (status === 409 && message === 'Handle already exists.')
  )
}

export async function createAndLink(view, draft, create, link) {
  const {appState} = view
  const {auth} = appState
  const session = auth?.session
  const grant = saveGrant(auth)
  const result = await create()
  if (
    view.appState.auth !== auth ||
    auth?.session !== session ||
    saveGrant(auth) !== grant
  )
    return false
  if ('error' in result) {
    showSaveIssue(appState, {message: result.error, draft})
    fireEvent(view, 'grampsjs:error', {message: result.error})
    return false
  }
  if (
    !(await link(false)) &&
    auth?.session === session &&
    saveGrant(auth) === grant
  ) {
    showSaveIssue(appState, {
      message: 'The record was added but is not linked yet.',
      draft,
      retry: () => link(true),
    })
  }
  return true
}

function recordParts(before, after) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  return [...keys]
    .filter(key => !deepEqual(before[key], after[key]))
    .map(recordPart)
    .filter(Boolean)
}

class GrampsjsSaveIssues extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      ...super.properties,
      _issues: {state: true},
    }
  }

  static get styles() {
    return [
      super.styles ?? [],
      css`
        pre {
          white-space: pre-wrap;
          overflow-wrap: anywhere;
          font: inherit;
          user-select: text;
        }
      `,
    ]
  }

  constructor() {
    super()
    this._issues = []
    this._receive = ({detail}) => {
      if (this._current(detail)) this._issues = [...this._issues, detail]
    }
    this._dropOldIssues = () => {
      const current = this._issues.filter(issue => this._current(issue))
      if (current.length !== this._issues.length) this._issues = current
    }
    this._clear = ({detail}) => {
      this._issues = this._issues.filter(issue => issue.auth !== detail.auth)
    }
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('record-save:issue', this._receive)
    window.addEventListener('record-save:clear', this._clear)
    window.addEventListener('token:refreshed', this._dropOldIssues)
    window.addEventListener('local-data:cleared', this._dropOldIssues)
    window.addEventListener('user:loggedout', this._dropOldIssues)
  }

  disconnectedCallback() {
    window.removeEventListener('record-save:issue', this._receive)
    window.removeEventListener('record-save:clear', this._clear)
    window.removeEventListener('token:refreshed', this._dropOldIssues)
    window.removeEventListener('local-data:cleared', this._dropOldIssues)
    window.removeEventListener('user:loggedout', this._dropOldIssues)
    super.disconnectedCallback()
  }

  _current(issue) {
    const {auth} = this.appState
    return (
      auth === issue.auth &&
      auth?.session === issue.session &&
      (auth?.isSessionCurrent?.(issue.session) ?? true) &&
      saveGrant(auth) === issue.grant
    )
  }

  willUpdate(changed) {
    super.willUpdate(changed)
    if (changed.has('appState')) this._dropOldIssues()
  }

  _updateIssue(issue, fields) {
    Object.assign(issue, fields)
    this.requestUpdate()
  }

  async _showNewest(issue) {
    if (!this._current(issue) || issue.loading) return
    this._updateIssue(issue, {loading: true, error: ''})
    const result = await issue.newest()
    if (!this._current(issue) || !this._issues.includes(issue)) return
    if (result.data) {
      if (issue.refresh) await issue.refresh(result.data)
      else fireEvent(window, 'db:changed')
    }
    if (!this._current(issue) || !this._issues.includes(issue)) return
    const records = Array.isArray(issue.draft) ? issue.draft : [issue.draft]
    const values = [
      ...(result.data ? this._rows(issue, result.data) : []),
      ...records.flatMap(record => this._rows(issue, record)),
    ].flatMap(row => [...row.path, row.after])
    const refs = new Map(
      values
        .filter(value => value?.kind === 'ref')
        .map(ref => [`${ref.objClass}:${ref.handle}`, ref])
    )
    const labels = new Map(
      await Promise.all(
        [...refs].map(async ([key, ref]) => {
          const {data} =
            (await issue.reference?.(ref.objClass, ref.handle)) ?? {}
          const id = data?.gramps_id
          const name =
            ref.objClass === 'person' ? personName(data, {unnamed: ''}) : ''
          return [key, {id, name}]
        })
      )
    )
    if (!this._current(issue) || !this._issues.includes(issue)) return
    this._updateIssue(issue, {
      labels,
      loading: false,
      error: result.error,
      latest: result.data,
    })
  }

  _dismiss(issue) {
    this._issues = this._issues.filter(item => item !== issue)
  }

  async _retry(issue) {
    if (!this._current(issue) || issue.loading) return
    this._updateIssue(issue, {loading: true})
    if (await issue.retry()) this._dismiss(issue)
    else this._updateIssue(issue, {loading: false})
  }

  _value(value, labels) {
    if (!value) return ''
    if (value.kind === 'label') return this._(value.text)
    if (value.kind === 'date') return formatDate(value.date, s => this._(s))
    if (value.kind === 'ref') {
      const type = value.objClass
      const {id, name} = labels?.get(`${type}:${value.handle}`) ?? {}
      if (name) return id ? `${name} (${id})` : name
      const label = this._(type.charAt(0).toUpperCase() + type.slice(1))
      return id ? `${label} ${id}` : label
    }
    return value.text ?? ''
  }

  _rows(issue, record) {
    return changeRows(issue.before ?? null, recordFields(record))
  }

  _draft(issue) {
    const records = Array.isArray(issue.draft) ? issue.draft : [issue.draft]
    return records
      .flatMap(record => changeRows(issue.before ?? null, recordFields(record)))
      .map(row => this._value(row.after, issue.labels))
      .filter(Boolean)
      .join('\n')
  }

  render() {
    const issue = this._issues.find(item => this._current(item))
    if (!issue) return ''
    const latest = issue.latest ? recordFields(issue.latest) : null
    const rows = latest ? this._rows(issue, latest) : []
    const parts =
      latest && issue.before
        ? new Set(recordParts(issue.before, latest))
        : new Set()
    const draft = this._draft(issue)
    return html`
      <md-dialog open @cancel=${() => this._dismiss(issue)}>
        <div slot="headline">${this._(issue.message)}</div>
        <div slot="content">
          ${issue.latest
            ? html`
                <p>${this._('Newest version')}</p>
                ${issue.before && parts.size
                  ? html`<p>
                      ${this._('Changed parts')} ·
                      ${[...parts].map(part => this._(part)).join(', ')}
                    </p>`
                  : ''}
                <pre>
${rows
                    .map(
                      row =>
                        `${row.path
                          .map(part =>
                            typeof part === 'string'
                              ? this._(part)
                              : this._value(part, issue.labels)
                          )
                          .join(' · ')}: ${this._value(
                          row.after,
                          issue.labels
                        )}`
                    )
                    .join('\n')}</pre
                >
              `
            : ''}
          ${issue.error ? html`<p role="alert">${this._(issue.error)}</p>` : ''}
          ${draft
            ? html`<p>${this._('Your draft')}</p>
                <pre>${draft}</pre>`
            : ''}
        </div>
        <div slot="actions">
          ${issue.newest
            ? html`<md-text-button
                data-action="newest"
                ?disabled=${issue.loading}
                @click=${() => this._showNewest(issue)}
                >${this._('Show the newest version')}</md-text-button
              >`
            : ''}
          ${issue.retry
            ? html`<md-text-button
                data-action="link"
                ?disabled=${issue.loading}
                @click=${() => this._retry(issue)}
                >${this._('Try linking again')}</md-text-button
              >`
            : ''}
          <md-text-button
            data-action="dismiss"
            @click=${() => this._dismiss(issue)}
            >${this._('Dismiss')}</md-text-button
          >
        </div>
      </md-dialog>
    `
  }
}

window.customElements.define('grampsjs-save-issues', GrampsjsSaveIssues)
