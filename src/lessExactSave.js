import {html} from 'lit'
import '@material/web/dialog/dialog.js'
import '@material/web/button/text-button.js'

export const lessExactQuestion =
  'This replaces a full birth date with a less exact one. Save anyway?'

export function renderSaveQuestion(translate, answer) {
  if (!answer) return ''
  return html`<md-dialog open @cancel=${() => answer(false)}>
    <div slot="content">${translate(lessExactQuestion)}</div>
    <div slot="actions">
      <md-text-button value="cancel" @click=${() => answer(false)}
        >${translate('Cancel')}</md-text-button
      >
      <md-text-button value="ok" @click=${() => answer(true)}
        >${translate('Save')}</md-text-button
      >
    </div>
  </md-dialog>`
}

// A confirmation belongs to this one save, including its original payload.
export async function saveObject(view, url, payload) {
  const {appState: state, grampsId} = view
  const {auth} = state
  const session = auth?.session
  const result = await state.apiPut(url, payload)
  const detail = result.errorDetail
  if (
    detail?.status !== 409 ||
    detail.response?.error?.reason !== 'less_exact' ||
    !/^\/api\/(events|people|families)\//.test(url)
  )
    return result
  const current = () =>
    view.isConnected &&
    view.active &&
    view.grampsId === grampsId &&
    view.appState.auth === auth &&
    auth?.session === session
  if (!current() || view._lessExact) return null
  const confirmed = await new Promise(resolve => {
    view._lessExact = resolve
  })
  view._lessExact = null
  return confirmed && current()
    ? state.apiPut(`${url}?less_exact=1`, payload)
    : null
}
