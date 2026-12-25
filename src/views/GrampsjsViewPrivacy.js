import {css, html} from 'lit'

import {renderMarkdown} from '../markdown.js'
import {privacyPolicy} from '../recordings/privacyPolicy.js'
import {GrampsjsView} from './GrampsjsView.js'

// Shows the text of src/recordings/privacyPolicy.js, also to somebody who is
// not signed in.
export class GrampsjsViewPrivacy extends GrampsjsView {
  static get styles() {
    return [
      super.styles,
      css`
        :host {
          display: block;
        }

        article {
          max-width: 40rem;
          font-size: 1.0625rem;
          line-height: 1.6;
          overflow-wrap: anywhere;
        }

        h1,
        h2 {
          line-height: 1.25;
        }

        h2 {
          margin: 36px 0 12px;
          font-size: 1.375rem;
        }

        li {
          margin-block: 8px;
        }
      `,
    ]
  }

  // eslint-disable-next-line class-methods-use-this
  renderContent() {
    return html`<article>${renderMarkdown(privacyPolicy)}</article>`
  }
}

customElements.define('grampsjs-view-privacy', GrampsjsViewPrivacy)
