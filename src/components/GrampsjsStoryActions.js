import {css, html, LitElement, nothing} from 'lit'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {isInterview} from '../recordings/interview.js'
import {sharedOutbox} from '../recordings/outbox.js'
import {sharedUploader} from '../recordings/uploader.js'
import {recordingStyles} from '../recordings/styles.js'
import {fireEvent} from '../util.js'

// `sure` is asked once more before the action happens.
export const storyActions = {
  share: {
    label: 'Share',
    sure: 'An answer that was skipped may still be in this interview. Please ask the person who recorded it before you share it.',
    yes: 'Share anyway',
  },
  send: {label: 'Send to the family'},
  private: {
    label: 'Keep private during my lifetime',
    sure: 'Only you and family admins can hear it. The storyteller can too, once an admin has confirmed who they are. After the storyteller’s death, admins wait six months before they may share it.',
    sureOwn:
      'Only you and family admins can hear it. After the storyteller’s death, admins wait six months before they may share it.',
    yes: 'Keep private',
  },
  hide: {
    label: 'Hide this story about me',
    sure: 'The family stops seeing this story at once. A family admin then decides what happens to it.',
    yes: 'Hide the story',
  },
  hold: {
    label: 'Hold',
    sure: 'Relatives can’t hear this story while you hold it. You can share it later.',
    yes: 'Hold the story',
  },
  restore: {label: 'Restore'},
  delete: {
    label: 'Delete',
    sure: 'The story disappears for everybody at once. Family admins can restore it for 30 days. After that it is gone.',
    yes: 'Delete the story',
    risky: true,
  },
  erase: {
    label: 'Erase for good',
    sure: 'This erases the recording everywhere. Nobody can bring it back.',
    yes: 'Erase for good',
    risky: true,
  },
}

const MAIN = ['share', 'send']
const waiting = 'Your choice is saved on this device and is waiting to be sent.'
const stayedOut = 'The answer stayed out.'

// Both pages use the same answer buttons. Their queued reply is a receipt,
// so keep the last story from the service until the edit is confirmed.
export function listenChoices(page, signal) {
  const {auth} = page.appState
  const uploader = sharedUploader(auth)
  const mine = id => id && id === (page.storyId || page.story?.id)
  const listen = (name, heard) =>
    uploader.addEventListener(
      name,
      ({detail}) => {
        if (mine(detail.id)) heard(detail)
      },
      {signal}
    )
  page.addEventListener(
    'story:changed',
    event => {
      const {story} = event.detail
      if (story?.queued === undefined) return
      event.stopImmediatePropagation()
      page._answerNotice = story.queued
        ? waiting
        : 'Your choice could not be saved. The answer was not changed.'
    },
    {signal}
  )
  listen('chosen', () => {
    if (page._answerNotice === waiting) page._answerNotice = ''
  })
  listen('stayedOut', () => {
    page._answerNotice = stayedOut
  })
  listen('askShare', () => {
    page._askShare = true
  })
  page.addEventListener(
    'story:cancel-share',
    () => {
      page._askShare = false
    },
    {signal}
  )
  // After a reload, a Share that already got the question is idle.
  sharedOutbox()
    .stories(auth?.claims?.sub)
    .then(
      rows => {
        const row = rows.find(one => mine(one.remoteId))
        if (row?.askShare) page._askShare = true
        if (row?.patch?.left_out && row.synced) page._answerNotice = waiting
      },
      () => {}
    )
}

export function answerNotice(page) {
  return page._answerNotice
    ? html`<p role="status" class="note">${page._(page._answerNotice)}</p>`
    : nothing
}

// The buttons for what `can` allows, and nothing else. Fires `story:action`
// with {action} once the person is sure.
class GrampsjsStoryActions extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      recordingStyles,
      css`
        :host {
          display: grid;
          gap: 14px;
          justify-items: start;
        }

        :host([big]) button.main {
          width: 100%;
          max-width: 26rem;
          min-height: 76px;
          border-radius: 38px;
          font-size: 1.5rem;
        }

        .sure {
          box-sizing: border-box;
          width: 100%;
          max-width: 34rem;
        }

        .others {
          display: grid;
          gap: 10px;
          justify-items: start;
        }
      `,
    ]
  }

  static get properties() {
    return {
      can: {type: Array},
      story: {attribute: false},
      askShare: {type: Boolean},
      busy: {type: Boolean},
      // the reader is the storyteller
      own: {type: Boolean},
      // after recording: one large button, the others behind "Other choices"
      big: {type: Boolean, reflect: true},
      _open: {state: true},
      _asking: {state: true},
    }
  }

  constructor() {
    super()
    this.can = []
    this.busy = false
    this.own = false
    this.big = false
    this._open = false
    this._asking = null
  }

  willUpdate(changed) {
    if (changed.has('story') && this.story?.id !== changed.get('story')?.id)
      this._asking = null
    if (changed.has('askShare') && this.askShare) this._asking = 'share'
    if (!this.can.includes(this._asking)) {
      this._asking = null
    }
  }

  updated(changed) {
    if (changed.has('_asking') && this._asking)
      this.renderRoot.querySelector('#sure')?.focus()
  }

  render() {
    const names = Object.keys(storyActions).filter(name =>
      this.can.includes(name)
    )
    const main = names.filter(name => MAIN.includes(name))
    const others = names.filter(name => !MAIN.includes(name))
    if (this._asking) return this._renderSure(this._asking)
    if (!this.big) {
      return names.length
        ? html`<div class="row">${names.map(name => this._button(name))}</div>`
        : nothing
    }
    return html`
      ${main.map(name => this._button(name, 'main'))}
      ${others.length
        ? html`<button
              type="button"
              class="plain"
              id="more"
              aria-expanded=${this._open}
              @click=${() => {
                this._open = !this._open
              }}
            >
              ${this._('Other choices')}
            </button>
            ${this._open
              ? html`<div class="others">
                  ${others.map(name => this._button(name))}
                </div>`
              : nothing}`
        : nothing}
    `
  }

  _button(name, look = '') {
    const {label, risky} = storyActions[name]
    return html`<button
      type="button"
      id=${name}
      class=${look || (risky ? 'risky' : '')}
      ?disabled=${this.busy}
      @click=${() => this._tap(name)}
    >
      ${this._(label)}
    </button>`
  }

  _renderSure(name) {
    const {label, sure, sureOwn, yes, risky} = storyActions[name]
    return html`<div class="sure" role="group" aria-label=${this._(label)}>
      <p tabindex="-1" id="sure" role="alert">
        ${this._((this.own && sureOwn) || sure)}
      </p>
      <div class="row">
        <button
          type="button"
          id="yes"
          class=${risky ? 'risky' : ''}
          ?disabled=${this.busy}
          @click=${() => this._act(name)}
        >
          ${this._(yes)}
        </button>
        <button type="button" id="no" @click=${() => this._goBack(name)}>
          ${this._(name === 'share' ? 'Not now' : 'Go back')}
        </button>
      </div>
    </div>`
  }

  _tap(name) {
    const {story} = this
    const warn =
      isInterview(story) &&
      story.recorder?.you === false &&
      (story.saved_by_itself || story.recorder_chose === false)
    if (
      !storyActions[name].sure ||
      (name === 'share' && !warn && !this.askShare)
    ) {
      this._act(name)
      return
    }
    this._asking = name
  }

  async _goBack(name) {
    this._asking = null
    if (name === 'share') fireEvent(this, 'story:cancel-share')
    await this.updateComplete
    this.renderRoot.querySelector(`#${name}`)?.focus()
  }

  _act(action) {
    if (this.busy) return
    const confirmed = action === 'share' && this._asking === 'share'
    if (confirmed) this._asking = null
    fireEvent(this, 'story:action', confirmed ? {action, confirmed} : {action})
  }
}

customElements.define('grampsjs-story-actions', GrampsjsStoryActions)
