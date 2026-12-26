import {css, html} from 'lit'
import {companionStyles} from './companionDisplay.js'
import {fetchLinkedPeople} from './userPersonLink.js'
import {intlLocale} from './util.js'

export const activityStyles = [
  companionStyles,
  css`
    :host {
      display: block;
      min-width: 0;
      overflow-wrap: anywhere;
      line-height: 1.5;
    }
    h2,
    h3,
    p,
    ul {
      margin: 0;
    }
    h2 {
      font-size: 1.25rem;
      line-height: 1.3;
      margin-bottom: 12px;
    }
    h3 {
      font-size: 1.0625rem;
      font-weight: 600;
    }
    ul {
      list-style: none;
      padding: 0;
    }
    .muted {
      color: var(--companion-muted);
      font-size: 0.9375rem;
    }
    button,
    a {
      box-sizing: border-box;
      display: inline-flex;
      align-items: center;
      min-height: 44px;
      min-width: 44px;
      max-width: 100%;
      color: var(--companion-accent);
      font: inherit;
      text-align: start;
    }
    button {
      background: transparent;
      border: none;
      cursor: pointer;
      padding: 4px 8px;
    }
    button[aria-disabled='true'] {
      cursor: progress;
    }
    :focus-visible {
      outline: 2px solid var(--companion-accent);
      outline-offset: 2px;
    }
  `,
]

export function activityDate(appState, at, withTime = false) {
  return new Date(at).toLocaleString(intlLocale(appState.i18n?.lang), {
    dateStyle: 'long',
    ...(withTime && {timeStyle: 'short'}),
  })
}

// Keep the URL short and ask for every handle in each batch, even when the
// server's default page size is smaller than the invitation list.
export async function activityPeople(appState, items) {
  const handles = [...new Set(items.map(item => item.person).filter(Boolean))]
  return activityIds(appState, handles, 'people')
}

export async function activityIds(appState, handles, resource) {
  const people = {}
  const size = 50
  for (let start = 0; start < handles.length; start += size) {
    const batch = handles.slice(start, start + size)
    const keys = `handle,gramps_id&pagesize=${size}`
    // eslint-disable-next-line no-await-in-loop
    const found = await (resource === 'people'
      ? fetchLinkedPeople(appState, batch, keys)
      : appState
          .apiGet(`/api/events/?handles=${batch.join(',')}&keys=${keys}`, {
            background: true,
          })
          .then(({data}) =>
            Object.fromEntries(data.map(event => [event.handle, event]))
          )
    ).catch(() => ({}))
    Object.assign(people, found)
  }
  return people
}

// The companion supplies handles. Person pages use Gramps IDs.
export function personName(people, handle, name) {
  const id = people[handle]?.gramps_id
  return id
    ? html`<a href="/person/${encodeURIComponent(id)}">${name}</a>`
    : name
}
