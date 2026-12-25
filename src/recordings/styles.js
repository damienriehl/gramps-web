import {css} from 'lit'

// Buttons that grow with their words, so that nothing is cut off at twice the
// text size. Red belongs to recording alone.
export const recordingStyles = css`
  :host {
    --recording-red: #c62828;
    --recording-line: var(--grampsjs-body-font-color-20);
    --recording-panel: var(--grampsjs-color-shade-230);
    overflow-wrap: anywhere;
  }

  :host([hidden]) {
    display: none;
  }

  button,
  a.button {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    min-height: 52px;
    max-width: 100%;
    padding: 10px 22px;
    border: 1px solid var(--md-sys-color-outline);
    border-radius: 26px;
    background: none;
    color: var(--md-sys-color-on-surface);
    font: inherit;
    font-size: 1.0625rem;
    font-weight: var(--grampsjs-font-weight-medium);
    line-height: 1.25;
    text-align: center;
    text-decoration: none;
    cursor: pointer;
  }

  button:hover,
  a.button:hover {
    background: var(--grampsjs-body-font-color-5);
    text-decoration: none;
  }

  button:focus-visible,
  a:focus-visible,
  summary:focus-visible,
  input:focus-visible {
    outline: 3px solid var(--md-sys-color-primary);
    outline-offset: 3px;
  }

  button:disabled {
    opacity: 0.55;
    cursor: default;
  }

  button.main {
    min-height: 64px;
    border-color: var(--md-sys-color-primary);
    border-radius: 32px;
    background: var(--md-sys-color-primary);
    color: var(--md-sys-color-on-primary);
    font-size: 1.25rem;
  }

  button.main:hover {
    background: color-mix(in srgb, var(--md-sys-color-primary) 88%, black);
  }

  button.plain {
    padding-inline: 12px;
    margin-inline-start: -12px;
    border-color: transparent;
    color: var(--grampsjs-color-link-font);
    text-align: start;
  }

  button.risky {
    border-color: var(--md-sys-color-error);
    color: var(--md-sys-color-error);
  }

  button[aria-pressed='true'] {
    border-color: var(--md-sys-color-primary);
    box-shadow: inset 0 0 0 1px var(--md-sys-color-primary);
    background: var(--grampsjs-tonal-color);
    color: var(--grampsjs-on-tonal-color);
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }

  .quiet {
    color: var(--md-sys-color-on-surface-variant);
  }

  .error {
    color: var(--md-sys-color-error);
  }

  .note {
    padding: 14px 18px;
    border-inline-start: 4px solid var(--md-sys-color-primary);
    border-radius: 8px;
    background: var(--recording-panel);
  }

  .sure {
    display: grid;
    gap: 12px;
    padding: 16px;
    border: 1px solid var(--md-sys-color-outline);
    border-radius: 16px;
  }

  .sure p {
    margin: 0;
  }

  .hidden-words {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  h1:focus,
  h2:focus,
  p:focus {
    outline: none;
  }
`
