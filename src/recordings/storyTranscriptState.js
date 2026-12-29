// Cards from different lists can show the same story at the same time.
const accounts = new Map()
globalThis.window?.addEventListener('user:loggedout', () => accounts.clear())

const revisions = new WeakMap()
let revision = 0

export const nextStoryRevision = () => ++revision
export const storyRevision = story => revisions.get(story) ?? 0

export function markStoryRevision(story, at) {
  if (story && typeof story === 'object') revisions.set(story, at)
  return story
}

const hideNames = summary => summary && {...summary, changed_by: []}

class StoryTranscriptState extends EventTarget {
  revision = 0

  summaryFor(story) {
    const summary = this.revision ? this.summary : story?.transcript
    return this.pending ? hideNames(summary) : summary
  }

  mayShowExcerpt(story) {
    return !this.pending && storyRevision(story) >= this.revision
  }

  invalidate(summary, mask) {
    this.revision = this.summaryRevision = nextStoryRevision()
    this.summary = mask ? hideNames(summary) : summary
    this.dispatchEvent(new Event('change'))
  }

  maskFallback() {
    if (this.summaryRevision !== this.revision) return
    this.summary = hideNames(this.summary)
    this.dispatchEvent(new Event('change'))
  }

  remember(story) {
    const at = storyRevision(story)
    if (
      !this.revision ||
      at <= this.summaryRevision ||
      story?.transcript === undefined
    )
      return
    this.summary = story.transcript
    this.summaryRevision = at
    this.dispatchEvent(new Event('change'))
  }

  setPending(pending, reader) {
    this.pending = pending
    this.dispatchEvent(new CustomEvent('change', {detail: reader}))
  }
}

export function storyTranscriptState(account, id) {
  if (!account || !id) return undefined
  if (!accounts.has(account)) accounts.set(account, new Map())
  const stories = accounts.get(account)
  if (!stories.has(id)) stories.set(id, new StoryTranscriptState())
  return stories.get(id)
}
