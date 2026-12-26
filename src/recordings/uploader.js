// Sends the outbox to the service, one part after the other, and tries again
// until everything is there. It knows nothing of the camera or of the page.
import {SessionExpiredError} from '../api.js'
import {putPart, recordingsRequest, RecordingsError, storyPath} from './api.js'
import {questionOnly, sharedOutbox, StoreError, takeKey} from './outbox.js'
import {takeId} from './playback.js'
import {setRecordingBusy, setTransferring} from './busy.js'

const FIRST_WAIT = 1000
const LONGEST_WAIT = 30000
// For the device's own storage. The person is asked to keep the page open.
const LONGEST_STORE_WAIT = 4000

export const IDLE = 'idle'
export const SENDING = 'sending'
export const WAITING = 'waiting'
// The device's storage does not answer. The line may be good.
export const STUCK = 'stuck'
// Something is on its way for long: a slow line, or one that is dead
export const SLOW = 'slow'
const SLOW_AFTER = 8000

// The service will say the same thing again, however often it is asked.
const isFinal = error =>
  error instanceof RecordingsError &&
  !error.bucket &&
  error.status >= 400 &&
  error.status < 500 &&
  ![401, 408, 425, 429].includes(error.status)

// A part that did not arrive whole goes out again at once.
const RESEND = ['not_uploaded', 'wrong_size', 'replaced']
const MOST_TRIES = 4

// The action that a choice stands for. A visitor's Share only ever sends the
// story to the family's admins.
export function actionFor(choice, can = []) {
  if (can.includes(choice)) return choice
  return choice === 'share' && can.includes('send') ? 'send' : null
}

const isStillIn = (story, leftOut) =>
  Boolean(leftOut) &&
  (story.takes ?? []).some(
    take => leftOut[take.question_index] && take.left_out !== true
  )

const answers = (patch, value) =>
  Object.fromEntries(
    Object.entries(patch?.left_out ?? {}).filter(([, out]) => out === value)
  )

// Asks for the story of a row from `planStory` before the camera is asked for.
// Answers its id, or null when nobody answers: recording needs no network.
// Throws the service's words if it wants no more stories today.
export async function openStory(auth, {key, mode, spark}) {
  try {
    const {id} = await recordingsRequest(auth, '/stories', {
      method: 'POST',
      body: {mode, spark},
      idempotencyKey: key,
      timeout: 3000,
    })
    return id ?? null
  } catch (error) {
    const isRefusal = error instanceof RecordingsError && error.words
    if (isRefusal && (isFinal(error) || error.status === 429)) throw error
    return null
  }
}

export class Uploader extends EventTarget {
  constructor(
    auth,
    {
      outbox = sharedOutbox(),
      put = putPart,
      request = recordingsRequest,
      wait = ms => new Promise(resolve => setTimeout(resolve, ms)),
    } = {}
  ) {
    super()
    this._auth = auth
    // For good: whoever signs in next must not send this person's stories.
    this.account = auth?.claims?.sub
    this._outbox = outbox
    this._line = new AbortController()
    this._put = (target, bytes) =>
      this._watch(put(target, bytes, this._line.signal))
    this._request = async (path, options) => {
      if (!this._isSignedIn) throw new SessionExpiredError()
      return this._watch(
        request(auth, path, {
          ...options,
          account: this.account,
          signal: this._line.signal,
        })
      )
    }
    this._wait = wait
    this.state = IDLE
    // What the service said, if it answers but cannot take more right now
    this.words = ''
    // Stories that the service refused, with the status it gave
    this.refused = new Map()
    this._outRetries = new Map()
    this._outConfirmed = new Map()
    this._again = false
    outbox.addEventListener('change', () => {
      this._again = true
      this._start()
    })
    globalThis.addEventListener?.('online', () => this.wake())
    globalThis.addEventListener?.('user:loggedout', () =>
      setRecordingBusy(this, false)
    )
    globalThis.addEventListener?.('reading:resumed', ({detail}) => {
      if (detail.auth === this._auth && this._isSignedIn) this.wake()
    })
    // A request on a dead line can hang for minutes, and the next one would
    // have to wait for it.
    globalThis.addEventListener?.('offline', () => {
      this._line.abort()
      this._line = new AbortController()
    })
  }

  async _watch(sending) {
    setTransferring(this, true)
    const timer = setTimeout(() => this._setState(SLOW), SLOW_AFTER)
    try {
      return await sending
    } finally {
      setTransferring(this, false)
      clearTimeout(timer)
      if (this.state === SLOW) this._setState(SENDING)
    }
  }

  get _isSignedIn() {
    return Boolean(this.account) && this._auth.claims?.sub === this.account
  }

  // Tries at once instead of waiting for the next turn
  wake() {
    this._outRetries.clear()
    this._again = true
    this._skip?.()
    this._start()
  }

  retryRefused() {
    this.refused.clear()
    this.wake()
  }

  _tell(name, detail) {
    this.dispatchEvent(new CustomEvent(name, {detail}))
  }

  _setState(state, words = '') {
    if (this.state === state && this.words === words) return
    this.state = state
    this.words = words
    this._tell('state', {state, words})
  }

  _start() {
    if (this._running) return
    this._running = this._drain().finally(() => {
      this._running = null
      if (this._again) this._start()
    })
  }

  async _drain() {
    let tries = 0
    while (this._again) {
      this._again = false
      try {
        await this._sendAll()
        tries = 0
      } catch (error) {
        // The rest waits on the device until its owner signs in again. After a
        // new sign-in to the same account it goes on by itself.
        if (!this._isSignedIn) {
          setRecordingBusy(this, false)
          this._again = false
          break
        }
        if (error instanceof StoreError) this._setState(STUCK)
        else this._setState(WAITING, error.words)
        this._again = true
        const longest = this.state === STUCK ? LONGEST_STORE_WAIT : LONGEST_WAIT
        await this._pause(Math.min(longest, FIRST_WAIT * 2 ** tries))
        tries += 1
      }
    }
    this._setState(this._outRetries.size ? WAITING : IDLE)
  }

  async _pause(ms) {
    await Promise.race([
      this._wait(ms * (0.75 + Math.random() / 2)),
      new Promise(resolve => {
        this._skip = resolve
      }),
    ])
    this._skip = null
  }

  async _sendAll() {
    const rows = await this._outbox.stories(this.account)
    setRecordingBusy(
      this,
      this._isSignedIn &&
        rows.some(
          row => !row.synced && !row.discarded && !this.refused.has(row.key)
        ),
      false
    )
    for (const key of this._outRetries.keys()) {
      if (!rows.some(row => row.key === key)) this._outRetries.delete(key)
    }
    for (const id of this._outConfirmed.keys()) {
      const [key] = JSON.parse(id)
      if (!rows.some(row => row.key === key)) this._outConfirmed.delete(id)
    }
    for (const row of rows) {
      if (!questionOnly(row) && this.refused.get(row.key) !== 404)
        await this._guard(row.key)
    }
    if (!this._again) setRecordingBusy(this, false)
  }

  // One refused story does not hold up the others.
  async _guard(key) {
    const before = await this._outbox.story(key)
    try {
      if (this.refused.has(key)) await this._sendOut(before)
      else await this._sendStory(key)
    } catch (error) {
      if (['member_paused', 'member_break'].includes(error.code)) return
      if (!isFinal(error)) throw error
      // Another tab was faster and has done it all.
      const row = await this._outbox.story(key)
      if (!row) return
      // Thrown away meanwhile: that is what the next turn sends.
      if (row.discarded && !before?.discarded) {
        this._again = true
        return
      }
      // A refused opening or part can still leave earlier answers on the
      // service. Give their exclusions priority over reporting the refusal.
      let refusal = error
      if (error.status !== 404 && !row.discarded) {
        try {
          if (!(await this._sendOut(row))) return
        } catch (outError) {
          if (outError.status !== 404) throw outError
          refusal = outError
        }
      }
      this._outRetries.delete(key)
      const {status, code, words} = refusal
      this.refused.set(key, status)
      this._tell('refused', {key, id: row.remoteId, status, code, words})
    }
  }

  async _sendStory(key) {
    let row = await this._outbox.story(key)
    if (!row) return
    if (row.discarded) {
      await this._throwAway(row)
      return
    }
    if (!row.synced) {
      const takes = await this._outbox.takes(key)
      // The camera may still be asking for leave.
      if (!takes.length) return
      if (!row.remoteId) row = await this._openStory(row)
      await this._sendOut(row)
      for (const take of takes) await this._sendTake(row, take)
      row = await this._outbox.story(key)
      if (!row?.finished) return
      if (row.discarded) {
        this._again = true
        return
      }
      // Something recorded meanwhile goes first.
      if ((await this._outbox.takes(key)).some(take => !take.endSent)) {
        this._again = true
        return
      }
      if (!(await this._sendOut(row, {fresh: true}))) return
      const current = await this._outbox.story(key)
      if (
        !current ||
        current.discarded ||
        current.leftOutRevision !== row.leftOutRevision ||
        JSON.stringify(current.patch?.left_out) !==
          JSON.stringify(row.patch?.left_out)
      )
        return
      await this._finish(row)
    }
    if (!this._auth.readingBlock) await this._sendChoices(key)
  }

  // A delay belongs to this story alone. Sending a part also wakes the
  // outbox, but must not start another try for the same exclusion.
  _retryOut(key, error) {
    const tries = this._outRetries.get(key)?.tries ?? 0
    const retry = {tries: tries + 1, waiting: true}
    this._outRetries.set(key, retry)
    this._setState(WAITING, error.words)
    const delay = Math.min(LONGEST_WAIT, FIRST_WAIT * 2 ** tries)
    this._wait(delay * (0.75 + Math.random() / 2)).then(() => {
      if (this._outRetries.get(key) !== retry) return
      if (!this._isSignedIn) {
        this._outRetries.delete(key)
        if (!this._running && !this._outRetries.size) this._setState(IDLE)
        return
      }
      retry.waiting = false
      this._again = true
      this._start()
    })
  }

  async _sendOut(row, {fresh = false} = {}) {
    if (!row?.remoteId || row.discarded) return true
    const {key, remoteId, patch, leftOutRevision} = row
    const leftOut = answers(patch, true)
    if (!Object.keys(leftOut).length) {
      this._outRetries.delete(key)
      return true
    }
    const takes = await this._outbox.takes(key)
    const pending = takes.filter(take => {
      if (!take.remoteId || !leftOut[take.question?.index] || take.leftOut)
        return false
      const id = takeKey(take)
      const confirmed =
        this._outConfirmed.has(id) &&
        this._outConfirmed.get(id) === leftOutRevision
      return fresh || !confirmed
    })
    if ((takes.length || !row.synced) && !pending.length) {
      this._outRetries.delete(key)
      return true
    }
    if (this._outRetries.get(key)?.waiting) return false
    // A new choice may have overtaken the read of the takes.
    const current = await this._outbox.story(key)
    if (
      !current ||
      current.discarded ||
      current.leftOutRevision !== leftOutRevision ||
      JSON.stringify(current.patch?.left_out) !== JSON.stringify(patch.left_out)
    )
      return false
    const out = takes.length
      ? Object.fromEntries(pending.map(take => [take.question.index, true]))
      : leftOut
    let story
    try {
      this._setState(SENDING)
      const answer = await this._request(storyPath(remoteId), {
        method: 'PATCH',
        body: {left_out: out},
      })
      story = answer.story ?? answer
      // During a break or pause the service confirms without any story content.
      const brief =
        !('takes' in story) &&
        story.id === remoteId &&
        ['recording', 'saved'].includes(story.state)
      if (!brief && (!Array.isArray(story.takes) || isStillIn(story, out)))
        throw new RecordingsError(503)
      if (
        !brief &&
        !pending.every(take =>
          story.takes.some(
            one =>
              takeId(one) === take.remoteId &&
              one.question_index === take.question.index &&
              one.left_out === true
          )
        )
      )
        throw new RecordingsError(503)
    } catch (error) {
      if (['member_paused', 'member_break'].includes(error.code)) return false
      if (
        error.status === 404 ||
        error instanceof SessionExpiredError ||
        !this._isSignedIn
      )
        throw error
      this._retryOut(key, error)
      return false
    }
    this._outRetries.delete(key)
    // Only the takes that were open when we asked count. Another tab may
    // have opened another take of the very same question meanwhile.
    for (const take of pending) {
      await this._outbox
        .updateTake(key, take.n, {leftOut: true}, leftOutRevision)
        .catch(error => {
          if (!(error instanceof StoreError)) throw error
          this._outConfirmed.set(takeKey(take), leftOutRevision)
        })
    }
    return (await this._outbox.story(key))?.leftOutRevision === leftOutRevision
  }

  async _openStory(row) {
    this._setState(SENDING)
    const {id} = await this._request('/stories', {
      method: 'POST',
      body: {mode: row.mode, spark: row.spark},
      idempotencyKey: row.key,
    })
    if (!id) throw new RecordingsError(502)
    await this._outbox.updateStory(
      row.key,
      old => old && {...old, remoteId: id}
    )
    return {...row, remoteId: id}
  }

  async _sendTake(row, take) {
    if (take.endSent) return
    try {
      await this._sendParts(row, take)
    } catch (error) {
      if (error.code !== 'too_long') throw error
      await this._closeFullTake(row, take, error)
      return
    }
    // Read again: it may have ended while its parts were on their way.
    const now = await this._takeNow(row, take)
    if (!now?.ended) return
    if (await this._outbox.nextPart(row.key, take.n)) {
      this._again = true
      return
    }
    // A row without a count may still have parts, which the service has to hear.
    const {parts, durationMs} = now.parts
      ? now
      : await this._outbox.lengthOf(row.key, take.n)
    if (parts) await this._endTake(row, now, durationMs, parts)
    await this._outbox.updateTake(row.key, take.n, {endSent: true})
  }

  async _takeNow(row, {n}) {
    return (await this._outbox.takes(row.key)).find(take => take.n === n)
  }

  async _sendParts(row, take) {
    let {remoteId} = take
    for (;;) {
      const part = await this._outbox.nextPart(row.key, take.n)
      if (!part) return
      this._setState(SENDING)
      if (!remoteId) {
        remoteId = await this._openTake(row, take)
        await this._sendOut(await this._outbox.story(row.key))
      }
      await this._sendPart(this._takePath(row, remoteId, '/parts'), part)
      await this._outbox.markSent(part)
    }
  }

  async _sendPart(path, part, tries = 1) {
    // The answer says whether the service has the part, from an earlier try or
    // from another tab. If it refuses this question, the part is not there.
    const target = await this._announce(path, part)
    if (target.done) return
    try {
      if (!target.isLost) {
        await this._put(target, part.data)
        await this._request(`${path}/${part.seq}/done`, {
          method: 'POST',
          body: {},
        })
        return
      }
    } catch (error) {
      if (error.status !== 409 || error.bucket) throw error
    }
    if (tries >= MOST_TRIES) throw new RecordingsError(503)
    await this._sendPart(path, part, tries + 1)
  }

  async _announce(path, part) {
    try {
      return await this._request(path, {
        method: 'POST',
        body: {seq: part.seq, bytes: part.bytes},
      })
    } catch (error) {
      if (RESEND.includes(error.code)) return {isLost: true}
      throw error
    }
  }

  _endTake(row, {remoteId}, ms, parts) {
    return this._request(this._takePath(row, remoteId, '/end'), {
      method: 'POST',
      body: {duration_ms: Math.round(ms), parts},
    })
  }

  // The story is as long as the service lets it be. What has arrived is a
  // whole story, so it ends there.
  async _closeFullTake(row, take, {status, code, words}) {
    await this._sendOut(await this._outbox.story(row.key))
    this._tell('refused', {key: row.key, id: row.remoteId, status, code, words})
    const now = await this._takeNow(row, take)
    // The page stops the recording, which brings this take here once more.
    if (!now?.ended) return
    const {savedMs, parts, waiting} = await this._outbox.summary(
      row.key,
      take.n
    )
    if (parts > waiting) await this._endTake(row, now, savedMs, parts - waiting)
    await this._outbox.updateTake(row.key, take.n, {endSent: true})
  }

  _takePath(row, take, rest) {
    return storyPath(row.remoteId, `/takes/${encodeURIComponent(take)}${rest}`)
  }

  async _openTake(row, {n, mime, kind, camera, question}) {
    const {take} = await this._request(storyPath(row.remoteId, '/takes'), {
      method: 'POST',
      body: {
        mime,
        kind,
        camera,
        question_index: question?.index ?? null,
        question_text: question?.text ?? null,
      },
      idempotencyKey: `${row.key}.${n}`,
    })
    const remoteId = take?.id ?? take
    await this._outbox.updateTake(row.key, n, {remoteId})
    return remoteId
  }

  async _load(id) {
    const answer = await this._request(storyPath(id))
    return answer.story ?? answer
  }

  async _finish({key, remoteId}) {
    this._setState(SENDING)
    try {
      await this._request(storyPath(remoteId, '/finish'), {
        method: 'POST',
        body: {},
      })
    } catch (error) {
      // The answer to an earlier try may have got lost on its way.
      if (error.status !== 409) throw error
      if ((await this._load(remoteId)).state !== 'saved') throw error
    }
    await this._outbox.updateStory(key, old => old && {...old, synced: true})
    this._tell('saved', {key, id: remoteId})
  }

  // A recording must never become shareable on the way to deletion. The service
  // keeps what it has for the admins, for as long as any other deleted story.
  async _throwAway({key, remoteId}) {
    if (this._auth.readingBlock) return
    this._setState(SENDING)
    try {
      await this._request(storyPath(remoteId, '/delete'), {
        method: 'POST',
        body: {},
      })
    } catch (error) {
      if (error.status !== 404) throw error
    }
    await this._outbox.updateStory(key, () => null)
  }

  async _actionReady({key, remoteId, action, confirmed}) {
    const sharing = action === 'share' || action === 'send'
    const rows = sharing
      ? await this._outbox.stories(this.account)
      : [await this._outbox.story(key)]
    const now = rows.find(row => row?.key === key)
    return (
      now &&
      !now.discarded &&
      !now.patch?.left_out &&
      now.action === action &&
      now.confirmed === confirmed &&
      // Legacy rows can still hold an exclusion for the same story. Let
      // their normal send and retry finish before making it visible.
      (!sharing ||
        !rows.some(
          row =>
            row.remoteId === remoteId &&
            Object.values(row.patch?.left_out ?? {}).includes(true)
        ))
    )
  }

  // Who tells it, whom it is about, and Share, Keep private or Delete
  async _sendChoices(key) {
    const row = await this._outbox.story(key)
    if (!row || questionOnly(row)) return
    if (!(await this._sendOut(row, {fresh: true}))) return
    const {patch, action, remoteId, confirmed, leftOutRevision} = row
    const current = await this._outbox.story(key)
    if (
      !current ||
      current.discarded ||
      current.leftOutRevision !== leftOutRevision ||
      JSON.stringify(current.patch) !== JSON.stringify(patch)
    )
      return
    const back = answers(patch, false)
    const names = {...patch}
    delete names.left_out
    let stayedOut = false
    if (Object.keys(back).length) {
      this._setState(SENDING)
      try {
        await this._request(storyPath(remoteId), {
          method: 'PATCH',
          body: {left_out: back},
        })
      } catch (error) {
        if (
          !isFinal(error) ||
          error.status === 404 ||
          error.code === 'conflict'
        )
          throw error
        stayedOut = true
      }
    }
    if (patch?.left_out) {
      // Leave only choices made while the requests were on their way.
      const now = await this._outbox.updateStory(key, old => {
        if (!old?.patch?.left_out || old.leftOutRevision !== leftOutRevision)
          return old
        const leftOut = {...old.patch.left_out}
        for (const [index, value] of Object.entries(patch.left_out)) {
          if (leftOut[index] === value) delete leftOut[index]
        }
        const rest = {...old.patch}
        if (Object.keys(leftOut).length) rest.left_out = leftOut
        else delete rest.left_out
        return {...old, patch: Object.keys(rest).length ? rest : null}
      })
      if (stayedOut) this._tell('stayedOut', {key, id: remoteId})
      if (!now || now.discarded || now.patch?.left_out) return
    }
    if (Object.keys(names).length) {
      await this._request(storyPath(remoteId), {method: 'PATCH', body: names})
    }
    let name = null
    if (action) {
      if (!(await this._actionReady(row))) return
      name = actionFor(action, (await this._load(remoteId)).can)
      if (!(await this._actionReady(row))) return
      if (!name) throw new RecordingsError(409)
      let told
      try {
        told = await this._request(storyPath(remoteId, `/${name}`), {
          method: 'POST',
          body: name === 'share' && confirmed === true ? {confirmed: true} : {},
        })
      } catch (error) {
        if (name !== 'share' || error.code !== 'may_have_skipped') throw error
        await this._outbox.updateStory(key, old =>
          old?.action === action && old.confirmed === confirmed
            ? {
                ...old,
                action: null,
                confirmed: false,
                askShare: true,
                patch:
                  JSON.stringify(old.patch) === JSON.stringify(names)
                    ? null
                    : old.patch,
              }
            : old
        )
        this._tell('askShare', {key, id: remoteId})
        return
      }
      // After a restored database, an admin looks at the story first.
      if (name === 'share' && told?.visibility === 'held') name = 'held'
    }
    // A choice made while these were on their way stays for the next turn.
    await this._outbox.updateStory(key, old => {
      if (!old || old.discarded) return old
      const samePatch =
        JSON.stringify(old.patch ?? {}) === JSON.stringify(names)
      const sameAction = old.action === action && old.confirmed === confirmed
      if (samePatch && sameAction && !old.askShare) return null
      return {
        ...old,
        patch: samePatch ? null : old.patch,
        action: sameAction ? null : old.action,
      }
    })
    if (patch || action) this._tell('chosen', {key, id: remoteId, action: name})
  }

  // What a person decided waits until the store can be read again.
  async _change(write) {
    for (;;) {
      if (!this._isSignedIn) throw new SessionExpiredError()
      try {
        return await write()
      } catch (error) {
        if (!(error instanceof StoreError)) throw error
        this._setState(STUCK)
        await this._wait(FIRST_WAIT)
      }
    }
  }

  // Takes a story off this device at once. What the service has of it goes as
  // soon as there is a network.
  async discard(key) {
    this.refused.delete(key)
    await this._change(() =>
      this._outbox.updateStory(
        key,
        old =>
          old?.remoteId
            ? {
                ...old,
                finished: true,
                synced: false,
                patch: null,
                action: null,
                discarded: true,
              }
            : null,
        {isEmptied: true}
      )
    )
    this.wake()
  }

  async choiceFor(id) {
    const rows = await this._outbox.stories(this.account)
    return rows.find(row => row.remoteId === id)
  }

  async dismissShare(id) {
    const row = await this.choiceFor(id)
    if (!row?.askShare) return
    await this._outbox.updateStory(row.key, old => {
      if (!old?.askShare) return old
      if (questionOnly(old)) return null
      return {...old, askShare: false}
    })
  }

  // Writes the choice down first, so that it also counts without a network.
  // The id alone is enough for a story that has gone out.
  async choose({key, id}, {patch, action, confirmed}) {
    const address = {key, id, account: this.account}
    let missing
    const change = (old, rowKey, remoteId) => {
      missing =
        (!old && !remoteId) ||
        (old && old.account !== this.account) ||
        this.refused.get(rowKey) === 404
      if (missing) return old
      this.refused.delete(rowKey)
      const next = {
        ...(old ?? {
          key: rowKey,
          account: this.account,
          remoteId,
          createdAt: Date.now(),
          finished: true,
          synced: true,
          patch: null,
          action: null,
        }),
        ...(patch ? {patch: {...old?.patch, ...patch}} : {}),
        ...(action
          ? {
              action,
              confirmed: action === 'share' && confirmed === true,
              askShare: false,
            }
          : {}),
      }
      if (patch?.left_out)
        next.patch.left_out = {...old?.patch?.left_out, ...patch.left_out}
      return next
    }
    let row
    if (patch?.left_out) {
      if (!this._isSignedIn) throw new SessionExpiredError()
      row = await this._outbox.updateChoice(address, change, {
        durable: true,
        reconfirm: answers(patch, true),
      })
    } else {
      row = await this._change(() => this._outbox.updateChoice(address, change))
    }
    if (missing || !row) throw new RecordingsError(404)
    if (patch?.left_out) this._outRetries.delete(row.key)
    this._skip?.()
  }
}

// One uploader per account and page. It keeps sending while the person reads on.
const uploaders = new Map()
export function sharedUploader(auth) {
  const account = auth?.claims?.sub
  if (!uploaders.has(account)) uploaders.set(account, new Uploader(auth))
  return uploaders.get(account)
}
