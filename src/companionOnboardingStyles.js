import {css} from 'lit'

export const companionOnboardingStyles = css`
  .onboarding {
    box-sizing: border-box;
    width: 100%;
    max-width: 36rem;
    margin-inline: auto;
    padding: clamp(1rem, 4vw, 2rem);
    overflow-wrap: anywhere;
  }

  .onboarding h1 {
    margin-block: 0 1rem;
  }

  .fields,
  .field {
    display: grid;
    gap: 8px;
  }

  .fields {
    gap: 16px;
  }

  /* For password managers, which skip a field that is not displayed */
  .account-name {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    padding: 0;
    border: 0;
    font-size: 16px;
    opacity: 0;
    pointer-events: none;
  }

  .names {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr));
    gap: 16px;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-block-start: 16px;
  }

  .field :is(input, select, textarea) {
    box-sizing: border-box;
    width: 100%;
    min-height: 44px;
    border: 1px solid var(--md-sys-color-outline);
    border-radius: 4px;
    padding: 8px 12px;
    background: var(--md-sys-color-surface);
    color: var(--md-sys-color-on-surface);
    font: inherit;
    font-size: 16px;
  }

  :focus-visible {
    outline: 2px solid var(--md-sys-color-primary);
    outline-offset: 2px;
  }
`
