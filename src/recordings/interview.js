// What the recorder's page needs to know of questions and interviews. The
// questions themselves are in questions.js.

export const isInterview = story => story?.mode === 'interview'

// The service refuses signs that do not print, and one refused question would
// hold up the whole story.
export const cleanQuestion = text =>
  Array.from(
    (text ?? '')
      .replace(/[\p{Z}\s]+/gu, ' ')
      .replace(/\p{C}|\p{Extended_Pictographic}|\p{Emoji_Modifier}/gu, '')
      .replace(/ +/g, ' ')
      .trim()
  )
    .slice(0, 240)
    .join('') || null

// The name for "What do you remember about …?": only one that the page shows,
// and never that of the person who is asked. A photo is about the only person
// in it. A document or a story is about nobody in particular.
export function nameFor(spark, found, asked) {
  if (!found) return ''
  const {only, people = [], title} = found
  if (spark?.type === 'place') return cleanQuestion(title) ?? ''
  const somebody =
    ['person', 'photo'].includes(spark?.type) && only && people[0]
  if (!somebody || (asked && somebody.handle === asked)) return ''
  const name = cleanQuestion(somebody.name) ?? ''
  return /^\p{L}/u.test(name) ? name : ''
}

// What comes next: the chosen ones in their order, then others
export const nextQuestion = (picks, spare, asked) =>
  [...picks, ...spare].find(text => !asked.includes(text)) ?? null

// The starters of a story, for those who listen
export const startersOf = story =>
  isInterview(story)
    ? []
    : [
        ...new Set(
          (story?.takes ?? []).map(take => take.question_text).filter(Boolean)
        ),
      ]

// What was said to one question: every take with its number, in order. Those
// left out are there only for somebody who may put them back.
export function answersOf(story) {
  const mayEdit = Boolean(story.can?.includes('edit'))
  const answers = new Map()
  for (const take of story.takes ?? []) {
    if (take.duration_ms !== 0 && take.parts !== 0) {
      const index = take.question_index ?? null
      const answer = answers.get(index) ?? {
        ...{index, text: '', takes: [], ms: 0, isOut: false},
      }
      answers.set(index, answer)
      answer.text ||= take.question_text ?? ''
      answer.takes.push(take)
      answer.ms += take.duration_ms ?? 0
      answer.isOut ||= Boolean(take.left_out)
    }
  }
  return [...answers.values()].filter(({isOut}) => mayEdit || !isOut)
}

// The words of a question that nobody wrote down
export const questionWords = ({index, text}, translate) =>
  text ||
  translate(index ? 'A question that isn’t written down' : 'How it began')

// The interviews were switched off while this one was on its way. It waits on
// the device and goes out with the next try after they are back.
export const isPaused = ({status}, isAsked) => status === 403 && isAsked
export const PAUSED =
  'Interviews are paused right now. Nothing is lost. What’s missing is sent when they’re back.'

// Somebody who skips a question has hardly answered it. A longer answer stays.
export const SKIP_MS = 15000
