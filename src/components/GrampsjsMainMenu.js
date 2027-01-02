/*
The list of main navigation destinations shown in the navigation drawer
*/

import {html, css, LitElement} from 'lit'
import '@material/web/ripple/ripple.js'
import '@material/web/focus/md-focus-ring.js'

import {
  mdiFamilyTree,
  mdiCreation,
  mdiCreationOutline,
  mdiDna,
  mdiHome,
  mdiHomeOutline,
  mdiImage,
  mdiImageOutline,
  mdiRss,
  mdiFormatListBulleted,
  mdiMap,
  mdiMapOutline,
  mdiHelpCircle,
  mdiHelpCircleOutline,
  mdiHistory,
  mdiMagnify,
  mdiBookmark,
  mdiBookmarkOutline,
  mdiBookOpenVariant,
  mdiBookOpenVariantOutline,
  mdiFormatListChecks,
  mdiClipboardCheckOutline,
  mdiClipboardCheck,
  mdiClipboardTextOutline,
  mdiClipboardText,
  mdiCommentQuestion,
  mdiCommentQuestionOutline,
  mdiDownload,
  mdiDownloadOutline,
  mdiFileExport,
  mdiFileExportOutline,
  mdiSourceCommit,
  mdiTimeline,
  mdiTimelineOutline,
  mdiPuzzleOutline,
} from '@mdi/js'
import {sharedStyles} from '../SharedStyles.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {isGuestIdentity} from '../companionJoin.js'
import {canExport, canOpenPage, LISTS_PAGES} from '../routing.js'
import {TREE_CONFIG_PLUGIN_MENU} from '../api.js'
import {getViews, translate} from '../plugins/registry.js'
import './GrampsjsIcon.js'
import './GrampsjsTooltip.js'

// The destinations of everyone, in a group of their own for editors. Each has
// the pages it is selected on: the page it leads to and the pages below it, such
// as a task under the tasks. Object pages are reached from many places, so they
// select no destination. The icon is an outline one, and the filled one when
// selected.
const MAIN = [
  {id: 'home', href: '/', pages: ['home'], label: 'Home'},
  {id: 'review', href: '/review', pages: ['review'], label: 'Review queue'},
  {
    id: 'activity',
    href: '/activity',
    pages: ['activity', 'recording'],
    label: 'Activity',
  },
  {id: 'tree', href: '/tree', pages: ['tree'], label: 'Family tree'},
  {
    id: 'stories',
    href: '/stories',
    pages: ['stories', 'new-stories'],
    label: 'Stories',
  },
  {id: 'search', href: '/search', pages: ['search'], label: 'Search'},
  {id: 'map', href: '/map', pages: ['map'], label: 'Map'},
  {id: 'media', href: '/medialist', pages: ['medialist'], label: 'Photos'},
  {
    id: 'my-suggestions',
    href: '/my-suggestions',
    pages: ['my-suggestions'],
    label: 'My suggestions',
  },
  {
    id: 'open-questions',
    href: '/open-questions',
    pages: ['open-questions'],
    label: 'Open questions',
  },
  {
    id: 'bookmarks',
    href: '/bookmarks',
    pages: ['bookmarks'],
    label: '_Bookmarks',
  },
  {id: 'help', href: '/help', pages: ['help'], label: 'Help'},
]

// The tools of the people who look after the tree. The addresses of these pages
// keep working for everyone who may open them.
const MORE = [
  {id: 'lists', href: '/people', pages: LISTS_PAGES, label: 'Lists'},
  {id: 'timeline', href: '/timeline', pages: ['timeline'], label: 'Timeline'},
  {
    id: 'reports',
    href: '/reports',
    pages: ['reports', 'report'],
    label: '_Reports',
  },
  {id: 'export', href: '/export', pages: ['export'], label: 'Export'},
  {id: 'recent', href: '/recent', pages: ['recent'], label: 'History'},
  {
    id: 'revisions',
    href: '/revisions',
    pages: ['revisions', 'revision'],
    label: 'Revisions',
  },
  {id: 'chat', href: '/chat', pages: ['chat'], label: 'Assistant'},
  {id: 'blog', href: '/blog', pages: ['blog'], label: 'Blog'},
  {
    id: 'dna',
    href: '/dna-matches',
    pages: ['dna-matches', 'dna-chromosome', 'ydna'],
    label: 'DNA',
  },
  {id: 'tasks', href: '/tasks', pages: ['tasks', 'task'], label: 'Tasks'},
]

// Destinations that show only once the tree has something for them, with the
// request that finds one
const tagged = tag =>
  `/api/sources/?rules=${encodeURIComponent(
    JSON.stringify({rules: [{name: 'HasTag', values: [tag]}]})
  )}&keys=handle&page=1&pagesize=1`
const CONTENT = {
  blog: tagged('Blog'),
  tasks: tagged('ToDo'),
  dna: `/api/people/?rules=${encodeURIComponent(
    JSON.stringify({rules: [{name: 'HasAssociationType', values: ['DNA']}]})
  )}&keys=handle&page=1&pagesize=1`,
}

// [outline, filled] icons; a single one where MDI has no outline variant
const ICONS = {
  home: [mdiHomeOutline, mdiHome],
  review: [mdiClipboardCheckOutline, mdiClipboardCheck],
  activity: [mdiHistory],
  'my-suggestions': [mdiClipboardTextOutline, mdiClipboardText],
  'open-questions': [mdiCommentQuestionOutline, mdiCommentQuestion],
  blog: [mdiRss],
  tree: [mdiFamilyTree],
  stories: [mdiBookOpenVariantOutline, mdiBookOpenVariant],
  timeline: [mdiTimelineOutline, mdiTimeline],
  search: [mdiMagnify],
  map: [mdiMapOutline, mdiMap],
  dna: [mdiDna],
  lists: [mdiFormatListBulleted],
  media: [mdiImageOutline, mdiImage],
  chat: [mdiCreationOutline, mdiCreation],
  recent: [mdiHistory],
  bookmarks: [mdiBookmarkOutline, mdiBookmark],
  help: [mdiHelpCircleOutline, mdiHelpCircle],
  tasks: [mdiFormatListChecks],
  reports: [mdiFileExportOutline, mdiFileExport],
  export: [mdiDownloadOutline, mdiDownload],
  revisions: [mdiSourceCommit],
}

class GrampsjsMainMenu extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      css`
        :host {
          display: block;
        }

        nav {
          display: flex;
          flex-direction: column;
          gap: 2px;
          padding: 8px 12px 12px 12px;
        }

        .group + .group {
          margin-top: 28px;
        }

        .group {
          display: flex;
          flex-direction: column;
          gap: 2px;
        }

        a,
        a:link,
        a:visited,
        a:hover {
          position: relative;
          display: flex;
          align-items: center;
          gap: 16px;
          box-sizing: border-box;
          min-height: 44px;
          padding: 4px 12px;
          border-radius: 8px;
          color: var(--md-sys-color-on-surface);
          text-decoration: none;
          font-size: 14px;
          font-weight: var(--grampsjs-font-weight-medium);
          outline: none;
          white-space: nowrap;
          overflow: hidden;
          --md-ripple-hover-color: var(--md-sys-color-on-surface);
          --md-ripple-pressed-color: var(--md-sys-color-on-surface);
          --md-focus-ring-shape: 8px;
        }

        /* at the height of the smallest text, so large text wraps */
        .label {
          line-height: 1.3;
          white-space: normal;
          overflow-wrap: anywhere;
        }

        :host([rail]) a {
          height: 44px;
        }

        :host([rail]) .label,
        :host([rail]) h2 {
          white-space: nowrap;
        }

        h2 {
          margin: 0 12px 4px;
          font-size: 13px;
          line-height: 1.6;
          font-weight: var(--grampsjs-font-weight-medium);
          color: var(--md-sys-color-on-surface-variant);
          overflow: hidden;
          transition: opacity 150ms linear;
        }

        a grampsjs-icon {
          flex: 0 0 auto;
          color: var(--md-sys-color-on-surface-variant);
        }

        a[aria-current='page'] {
          background-color: var(--grampsjs-drawer-selected-color);
          color: var(--grampsjs-drawer-selected-font-color);
          font-weight: var(--grampsjs-font-weight-heading);
        }

        a[aria-current='page'] grampsjs-icon {
          color: var(--md-sys-color-primary);
        }

        .label {
          overflow: hidden;
          text-overflow: ellipsis;
          transition: opacity 150ms linear;
        }

        /* the rail is the same menu, as wide as an item's icon and padding,
           so the drawer can animate between the two by its width alone */
        :host([rail]) .label,
        :host([rail]) h2 {
          opacity: 0;
        }

        @media (prefers-reduced-motion: reduce) {
          .label,
          h2 {
            transition: none;
          }
        }
      `,
    ]
  }

  static get properties() {
    return {
      rail: {type: Boolean, reflect: true},
      _filled: {state: true},
    }
  }

  constructor() {
    super()
    this.rail = false
    // which of the destinations in CONTENT have content
    this._filled = {}
    this._handlePluginsChanged = () => this.requestUpdate()
    this._handleDbChanged = () => this._findContent()
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('plugins:changed', this._handlePluginsChanged)
    window.addEventListener('db:changed', this._handleDbChanged)
  }

  disconnectedCallback() {
    window.removeEventListener('plugins:changed', this._handlePluginsChanged)
    window.removeEventListener('db:changed', this._handleDbChanged)
    super.disconnectedCallback()
  }

  get _isEditor() {
    return !!this.appState.permissions?.canEdit
  }

  willUpdate() {
    // once per session, when it is known that this is an editor
    const session = this.appState.auth?.session ?? this.appState.auth
    if (this._isEditor && session && this._contentOf !== session) {
      this._contentOf = session
      this._filled = {}
      this._findContent()
    }
  }

  // Each look costs a small request. Once something is found, it stays found.
  async _findContent() {
    if (!this._isEditor || !this.appState.apiGet) return
    const {_contentOf: session} = this
    await Promise.all(
      Object.entries(CONTENT).map(async ([id, url]) => {
        if (this._filled[id]) return
        const {data} = await this.appState.apiGet(url, {background: true})
        if (session === this._contentOf && data?.length) {
          this._filled = {...this._filled, [id]: true}
        }
      })
    )
  }

  _isShown({id, pages}) {
    if (id === 'review' || id === 'activity') return this._isEditor
    if (isGuestIdentity(this.appState)) {
      return ['home', 'tree', 'bookmarks'].includes(id)
    }
    if (id === 'open-questions') return canOpenPage(this.appState, id)
    if (id === 'my-suggestions') return !!this.appState.auth
    if (id === 'export' || id === 'reports') return canExport(this.appState)
    if (id === 'chat') return this.canUseChat
    if (id === 'dna' && this.appState.frontendConfig?.hideDNALink) return false
    if (Object.hasOwn(CONTENT, id)) {
      return !!this._filled[id] || pages.includes(this.appState.path.page)
    }
    return true
  }

  _item({id, href, pages, label}) {
    const [outline, filled = outline] = ICONS[id]
    return this._link({
      id,
      href,
      selected: pages.includes(this.appState.path.page),
      text: this._(label),
      outline,
      filled,
    })
  }

  // The plugin views the owner put in the menu, in the order they loaded
  _pluginItems() {
    const shown = this.appState.treeConfig?.[TREE_CONFIG_PLUGIN_MENU]
    if (!Array.isArray(shown)) {
      return []
    }
    const {page, pageId, pageId2} = this.appState.path
    return getViews()
      .filter(view => shown.includes(view.id))
      .map(view =>
        this._link({
          id: `plugin-${view.key}-${view.name}`,
          href: `/plugin/${view.key}/${view.name}`,
          selected:
            page === 'plugin' && pageId === view.key && pageId2 === view.name,
          text: translate(view.key, view.title, this.appState.i18n),
          outline: view.icon || mdiPuzzleOutline,
        })
      )
  }

  _link({id, href, selected, text, outline, filled = outline}) {
    return html`
      <a
        id="nav-${id}"
        href="${href}"
        aria-current="${selected ? 'page' : 'false'}"
        aria-label="${text}"
      >
        <md-focus-ring inward></md-focus-ring>
        <md-ripple></md-ripple>
        <grampsjs-icon
          path="${selected ? filled : outline}"
          color="currentColor"
        ></grampsjs-icon>
        <span class="label">${text}</span>
      </a>
      ${this.rail
        ? html`<grampsjs-tooltip
            for="nav-${id}"
            placement="right"
            .appState="${this.appState}"
            >${text}</grampsjs-tooltip
          >`
        : ''}
    `
  }

  _group(items, title = '') {
    if (!items.length) return ''
    return html`<div class="group">
      ${title ? html`<h2>${this._(title)}</h2>` : ''}${items}
    </div>`
  }

  render() {
    const items = destinations =>
      destinations
        .filter(item => this._isShown(item))
        .map(item => this._item(item))
    return html`
      <nav aria-label="${this._('Menu')}">
        ${this._group(items(MAIN))}
        ${isGuestIdentity(this.appState)
          ? ''
          : this._group(this._pluginItems())}
        ${this._isEditor ? this._group(items(MORE), 'More') : ''}
      </nav>
    `
  }
}

window.customElements.define('grampsjs-main-menu', GrampsjsMainMenu)
