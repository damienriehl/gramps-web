import {css, html, nothing} from 'lit'

import {CREDIT_URL, isCreditDue} from '../recordings/questions.js'

// Questions as a list of large buttons
export const questionStyles = css`
  .questions {
    display: grid;
    gap: 8px;
    width: 100%;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .questions button {
    justify-content: space-between;
    width: 100%;
    min-height: 56px;
    border-color: var(--recording-line);
    border-radius: 14px;
    font-weight: inherit;
    text-align: start;
  }

  .questions button[aria-pressed='true'] {
    border-color: var(--md-sys-color-primary);
  }

  .credit {
    display: inline-block;
    padding-block: 4px;
    color: var(--md-sys-color-on-surface-variant);
    font-size: 0.75rem;
  }
`

export const renderCredit = element =>
  isCreditDue(element.appState.auth?.claims?.sub)
    ? html`<a
        class="credit"
        href=${CREDIT_URL}
        target="_blank"
        rel="noopener noreferrer"
        >${element._('Inspired by StoryCorps')}<span class="hidden-words">
          ${element._('(opens in a new tab)')}</span
        ></a
      >`
    : nothing
