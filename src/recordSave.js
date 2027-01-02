import {css, html, LitElement} from 'lit'
import '@material/web/dialog/dialog.js'
import '@material/web/button/text-button.js'

import {changeRows, deepEqual, formatDate, recordPart} from './chatProposal.js'
import {GrampsjsAppStateMixin} from './mixins/GrampsjsAppStateMixin.js'
import {fireEvent, toWritableObject} from './util.js'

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

export function showSaveIssue(appState, issue) {
  const {auth} = appState
  fireEvent(window, 'record-save:issue', {
    ...issue,
    auth,
    session: auth?.session,
  })
}

export function showRecordChanged(
  appState,
  url,
  draft,
  before = draft?.[baseline]
) {
  showSaveIssue(appState, {
    message: changedMessage,
    draft,
    before,
    newest: () => appState.apiGet(url.split('?')[0], {cache: 'no-store'}),
  })
}

export function savedRecord(result, handle) {
  if (!Array.isArray(result.data)) return undefined
  return result.data.find(entry => entry.new?.handle === handle)?.new
}

// A version read after our write can already belong to somebody else's
// edit. Only pair it with our saved values if the whole record matches.
export async function readSavedRecord(appState, url, saved, draft) {
  if (
    saved.record_version === undefined &&
    !appState.permissions?.canEdit &&
    !appState.auth?.claims?.permissions?.includes('EditObject')
  )
    return {data: saved}
  const result = await appState.apiGet(url, {cache: 'no-store'})
  if (result.error || result.data?.record_version === undefined) return result
  if (deepEqual(recordFields(saved), recordFields(result.data))) return result
  if (draft) showRecordChanged(appState, url, draft, saved)
  return {error: changedMessage}
}

export async function createAndLink(view, draft, create, link) {
  const {appState} = view
  const {auth} = appState
  const session = auth?.session
  const result = await create()
  if (view.appState.auth !== auth || auth?.session !== session) return false
  if ('error' in result) {
    showSaveIssue(appState, {message: result.error, draft})
    fireEvent(view, 'grampsjs:error', {message: result.error})
    return false
  }
  if (!(await link(false)) && auth?.session === session) {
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
  static properties = {
    _issues: {state: true},
  }

  static styles = css`
    pre {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      font: inherit;
      user-select: text;
    }
  `

  constructor() {
    super()
    this._issues = []
    this._receive = ({detail}) => {
      if (this._current(detail)) this._issues = [...this._issues, detail]
    }
    this._clear = ({detail}) => {
      this._issues = this._issues.filter(issue => issue.auth !== detail.auth)
    }
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('record-save:issue', this._receive)
    window.addEventListener('record-save:clear', this._clear)
  }

  disconnectedCallback() {
    window.removeEventListener('record-save:issue', this._receive)
    window.removeEventListener('record-save:clear', this._clear)
    super.disconnectedCallback()
  }

  _current(issue) {
    const {auth} = this.appState
    return auth === issue.auth && auth?.session === issue.session
  }

  _updateIssue(issue, fields) {
    Object.assign(issue, fields)
    this.requestUpdate()
  }

  async _showNewest(issue) {
    this._updateIssue(issue, {loading: true, error: ''})
    const result = await issue.newest()
    if (!this._current(issue)) return
    this._updateIssue(issue, {
      loading: false,
      error: result.error,
      latest: result.data,
    })
  }

  _dismiss(issue) {
    this._issues = this._issues.filter(item => item !== issue)
  }

  async _retry(issue) {
    this._updateIssue(issue, {loading: true})
    if (await issue.retry()) this._dismiss(issue)
    else this._updateIssue(issue, {loading: false})
  }

  _value(value) {
    if (!value) return ''
    if (value.kind === 'label') return this._(value.text)
    if (value.kind === 'date') return formatDate(value.date, s => this._(s))
    return value.text ?? value.handle
  }

  _draft(issue) {
    const records = Array.isArray(issue.draft) ? issue.draft : [issue.draft]
    return records
      .flatMap(record => changeRows(issue.before ?? null, recordFields(record)))
      .map(row => this._value(row.after))
      .filter(Boolean)
      .join('\n')
  }

  render() {
    const issue = this._issues.find(item => this._current(item))
    if (!issue) return ''
    const latest = issue.latest ? recordFields(issue.latest) : null
    const rows = latest ? changeRows(issue.before ?? null, latest) : []
    const parts =
      latest && issue.before
        ? new Set(recordParts(issue.before, latest))
        : new Set()
    const draft = this._draft(issue)
    return html`
      <md-dialog open @cancel=${() => this._dismiss(issue)}>
        <div slot="content">
          <p>${this._(issue.message)}</p>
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
                              : this._value(part)
                          )
                          .join(' · ')}: ${this._value(row.after)}`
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
