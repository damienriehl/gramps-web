/*
A relative said who they are. An admin answers on the card, and the card keeps its
place. The queue guards the next card while this one shrinks.
*/

import {LitElement, css, html, nothing} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/text-button.js'
import {reviewCard} from '../reviewCard.js'
import {companionAction, companionRequest} from '../companionApi.js'
import {
  companionAuthorName,
  companionKind,
  companionStyles,
  focusCompanionMessage,
} from '../companionDisplay.js'
import {companionOnboardingStyles} from '../companionOnboardingStyles.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'

// A shaky hand taps twice. The second tap of a pair does nothing.
const QUIET = 1000

class GrampsjsCompanionClaim extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      companionStyles,
      companionOnboardingStyles,
      css`
        article {
          box-sizing: border-box;
        }

        #says {
          overflow-wrap: anywhere;
          font-size: 1.2em;
        }

        ul {
          display: grid;
          gap: 8px;
          margin: 8px 0;
          padding: 0;
          list-style: none;
        }

        li {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 4px 12px;
          overflow-wrap: anywhere;
        }

        li span {
          flex: 1 1 160px;
        }

        .actions {
          min-height: 44px;
        }
      `,
    ]
  }

  static get properties() {
    return {
      claim: {attribute: false},
      queue: {type: Boolean},
      // Only an owner can take a person from one account and give them to another
      owner: {type: Boolean},
      _news: {state: true},
      _asking: {state: true},
      _answered: {state: true},
      _busy: {state: true},
      _error: {state: true},
    }
  }

  willUpdate(changed) {
    // Fresh news from the server about this claim, or another claim
    if (changed.has('claim')) {
      this._news = null
      this._asking = false
      this._answered = null
      this._error = ''
      this._height = 0
    }
  }

  // The claim as the list gave it, with what happened on this card since. The list
  // sets its own object again whenever it renders.
  get _current() {
    return {...this.claim, ...this._news}
  }

  get _names() {
    const claim = this._current
    return {
      account: companionAuthorName(claim.author ?? claim, this._.bind(this)),
      person: claim.person?.name ?? this._('Unknown'),
    }
  }

  // Standalone cards keep their height. The queue guards neighboring cards.
  async _show(change) {
    if (this.queue) fireEvent(this, 'companion:claim-moving')
    const {height} = this.renderRoot
      .querySelector('article')
      .getBoundingClientRect()
    if (!this.queue) this._height = Math.max(this._height || 0, height)
    Object.assign(this, change)
    await focusCompanionMessage(this, '#says')
    if (this.queue) fireEvent(this, 'companion:claim-moving')
  }

  // Taps count one second after the last one on this card.
  _tap(act) {
    const now = Date.now()
    if (this._busy || now - (this._tappedAt ?? 0) < QUIET) return
    this._tappedAt = now
    act()
  }

  render() {
    if (!this.claim) return ''
    const claim = this._current
    return html`
      <article
        aria-label=${this._('Identity claim')}
        aria-busy=${!!this._busy}
        style=${this._height ? `min-height:${this._height}px` : nothing}
      >
        ${this._renderState(claim)}
        ${this._error
          ? html`<p id="claim-error" role="alert" tabindex="-1">
              ${this._error}
            </p>`
          : ''}
      </article>
    `
  }

  _renderState(claim) {
    const {account, person} = this._names
    if (this._answered) return this._renderAnswered(person)
    if (this._asking) {
      return html`<p id="says" tabindex="-1">
          <strong
            >${this._(
              'Not them? %s loses this page until they pick again.',
              claim.email ?? account
            )}</strong
          >
        </p>
        <div class="actions">
          ${this._renderButton('confirm-reject', 'Yes', 'filled', () =>
            this._answer('reject', {})
          )}
          ${this._renderButton('keep', 'Keep', 'outlined', () =>
            this._show({_asking: false})
          )}
        </div>`
    }
    if (claim.past) return this._renderPast(claim, account, person)
    const {years} = claim.person ?? {}
    const confirmed = claim.state === 'confirmed'
    const sameName =
      this.queue && !confirmed && account === person && claim.person?.name
    const year = claim.person?.birth_year ?? years?.match(/^([0-9]{4})/)?.[1]
    return html`
      <p id="says" tabindex="-1">
        <strong
          >${this.queue && !confirmed
            ? reviewCard({...claim, kind: 'identity'}, this._.bind(this))
                .question
            : this._(
                confirmed ? '%s is signed in as %s.' : '%s says they are %s.',
                account,
                person
              )}</strong
        >
        ${years && !sameName ? html` ${this._('(%s)', years)}` : ''}
        ${claim.email ? html`<br />${claim.email}` : ''}
        ${sameName
          ? html`<br />${year
                ? this._('%s, born %s, in the tree', person, year)
                : this._('%s in the tree', person)}`
          : nothing}
      </p>
      ${this._renderHolder(claim, person)}
      ${claim.changes?.length
        ? html`<p>${this._('They changed this since:')}</p>
            ${this._renderChanges(claim)}`
        : ''}
      ${['claimed', 'confirmed'].includes(claim.state)
        ? this._renderActions(claim, confirmed)
        : ''}
    `
  }

  _renderHolder({holder}, person) {
    if (!holder) return ''
    const who = holder.email ?? holder.display_name
    return html`<p>
      ${this._('%s signed in as %s before.', who, person)}
      ${this.owner
        ? this._('If you say yes, %s has to choose again.', who)
        : this._('Only the owner can say yes to this.')}
    </p>`
  }

  _renderPast(claim, account, person) {
    return html`<p id="says" tabindex="-1">
        <strong
          >${this._(
            claim.past === 'withdrawn'
              ? '%s said they were %s, then changed their mind.'
              : '%s is no longer signed in as %s.',
            account,
            person
          )}</strong
        >
        ${claim.email ? html`<br />${claim.email}` : ''}
      </p>
      <p>
        ${this._(
          claim.changes?.length
            ? 'They changed this meanwhile:'
            : 'They changed nothing meanwhile.'
        )}
      </p>
      ${this._renderChanges(claim)}
      ${claim.actions?.includes('seen')
        ? html`<div class="actions">
            ${this._renderButton('seen', 'Done', 'outlined', () =>
              this._answer('seen', {})
            )}
          </div>`
        : ''}`
  }

  _renderChanges({changes = []}) {
    if (!changes.length) return ''
    const newest = changes.find(change => !change.reversed)
    return html`<ul>
      ${changes.map(
        change => html`<li>
          <span
            >${change.person?.name ?? this._('Unknown')}:
            ${this._(companionKind(change.kind))}, ${change.proposed}</span
          >
          ${change.reversed
            ? html`<em>${this._('Taken back')}</em>`
            : html`<md-text-button
                data-change=${change.id}
                ?disabled=${this._busy || change !== newest}
                @click=${() => this._tap(() => this._takeBack(change))}
                >${this._('Take back')}</md-text-button
              >`}
        </li>`
      )}
    </ul>`
  }

  _renderAnswered(person) {
    const words = {
      reject: ['You ruled out %s.', person],
      seen: ['You reviewed the changes for %s.', person],
    }[this._answered.action] ?? [
      "You linked %s's sign-in to %s.",
      this._names.account,
      person,
    ]
    return html`<p id="says" role="status" tabindex="-1">
        <strong>${this._(...words)}</strong>
      </p>
      <div class="actions">
        ${this._answered.action === 'seen'
          ? nothing
          : html`
              ${this._renderButton('undo', 'Undo', 'outlined', () =>
                this._answer('undo', {})
              )}
            `}
        <slot></slot>
      </div>`
  }

  _renderButton(id, label, kind, act) {
    const tap = event => {
      if (this.queue && !event.detail && this._keyboard && !this._busy) {
        this._keyboard = false
        this._tappedAt = Date.now()
        act()
      } else this._tap(act)
    }
    return kind === 'filled'
      ? html`<md-filled-button
          id=${id}
          aria-describedby="says"
          ?disabled=${this._busy}
          @keydown=${event => {
            this._keyboard = ['Enter', ' '].includes(event.key)
          }}
          @click=${tap}
          >${this._(label)}</md-filled-button
        >`
      : html`<md-text-button
          id=${id}
          aria-describedby="says"
          ?disabled=${this._busy}
          @keydown=${event => {
            this._keyboard = ['Enter', ' '].includes(event.key)
          }}
          @click=${tap}
          >${this._(label)}</md-text-button
        >`
  }

  _renderActions(claim, confirmed) {
    const {user_id: userId, person: claimedPerson, holder} = claim
    const person = claimedPerson?.handle
    const canConfirm =
      !confirmed && Boolean(userId && person && (!holder || this.owner))
    return html`
      <div class="actions">
        ${canConfirm
          ? this._renderButton('confirm', "Yes, that's right", 'filled', () =>
              this._answer(holder ? 'transfer' : 'confirm', {
                user_id: userId,
                person,
                ...(holder && {from_user_id: holder.user_id}),
              })
            )
          : nothing}
        ${this._renderButton('reject', 'Not them', 'outlined', () =>
          this._show({_asking: true, _error: ''})
        )}
      </div>
    `
  }

  async _answer(action, body) {
    const shown = this.claim
    const {version} = this._answered ?? this._current
    this._busy = true
    this._error = ''
    try {
      const {claim} = await companionRequest(
        this.appState.auth,
        `/claims/${encodeURIComponent(shown.id)}/${action}`,
        {method: 'POST', body: {...body, version}}
      )
      if (!this.isConnected || this.claim !== shown) return
      if (action === 'undo') {
        // The card shows the question again, as it stood.
        const {state, version: next} = claim
        this._news = {...this._news, state, version: next}
        await this._show({_answered: null, _asking: false})
      } else {
        await this._show({
          _asking: false,
          _answered: {action, version: claim.version},
        })
      }
      fireEvent(this, 'companion:claim-updated', {claim, action})
    } catch (error) {
      if (this.claim !== shown) return
      this._asking = false
      this._error = this._explain(error)
      focusCompanionMessage(this, '#claim-error')
    } finally {
      this._busy = false
    }
  }

  _explain(error) {
    if (error.status === 403) {
      return this._('You do not have access to decide this claim.')
    }
    return this._(
      error.status === 409
        ? 'This changed meanwhile. Open the review list again.'
        : 'Could not decide this claim. Try again.'
    )
  }

  async _takeBack(change) {
    const shown = this.claim
    this._busy = true
    this._error = ''
    try {
      await companionAction(this.appState.auth, change, 'reverse', {})
      if (this.claim !== shown) return
      const changes = this._current.changes.map(entry =>
        entry.id === change.id ? {...entry, reversed: true} : entry
      )
      this._news = {...this._news, changes}
    } catch {
      this._error = this._(
        'This could not be taken back. Open it under Done to see why.'
      )
      focusCompanionMessage(this, '#claim-error')
    } finally {
      this._busy = false
    }
  }
}

window.customElements.define('grampsjs-companion-claim', GrampsjsCompanionClaim)
