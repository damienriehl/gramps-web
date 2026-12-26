// Questions that help somebody to begin, and to interview a relative. Written
// for this site after the topics of StoryCorps's Great Questions.
export const CREDIT_URL = 'https://storycorps.org/participate/great-questions/'

export const questionGroups = [
  {
    name: 'Childhood',
    questions: [
      'What was your kitchen like when you were small?',
      'What did you do on an ordinary Saturday as a child?',
      'Who did you play with as a child?',
      'What could you see from your window as a child?',
      'How did you get to school?',
      'What did you carry around in your pockets?',
    ],
  },
  {
    name: 'Family',
    questions: [
      'Who lived in your house when you were young?',
      'Who in the family makes everybody laugh?',
      'Who in the family are you most like?',
      'What did the grown-ups say again and again?',
      'What was it like to visit your older relatives?',
      'Which family story sounds too good to be true?',
    ],
  },
  {
    name: 'Love',
    questions: [
      'How did people at home show that they cared?',
      'Which friend have you laughed with the most?',
      'What makes somebody easy to love?',
      'What keeps two people together?',
      'Which letter, card, or gift would you never throw away?',
      'If you have had a sweetheart, what did you like about them first?',
    ],
  },
  {
    name: 'Work',
    questions: [
      'How did you earn your first money?',
      'What kinds of work have filled your days?',
      'What can you make or fix with your own hands?',
      'Who showed you how to do a job well?',
      'Which tool or machine did you use that is gone now?',
      'Which mistake on the job can you laugh about now?',
    ],
  },
  {
    name: 'Faith and traditions',
    questions: [
      'What part did faith play in your home, if any?',
      'Which song, prayer, or poem do you know by heart?',
      'Which food tastes like a holiday to you?',
      'Which tradition should we keep?',
      'How did your family celebrate birthdays?',
      'Where do you feel most at peace?',
    ],
  },
  {
    name: 'Advice',
    questions: [
      'What are you better at now than you used to be?',
      'How do you make a big decision?',
      'What makes a good life?',
      'What should everybody know about money?',
      'What should somebody new to the family know about us?',
      'What about today will seem strange in 100 years?',
    ],
  },
]

// Illness, death, war and arrest. These show only when somebody opens them.
export const harderQuestions = [
  'When did you have to be brave?',
  'Who helped when somebody in the family was sick?',
  'Whose voice do you wish you could hear again?',
  'How did war touch your family?',
  'What happened when somebody in the family got into trouble?',
  'How did your family manage when money ran short?',
]

// `%s` is a name that the page already shows.
const aboutItem = {
  person: [
    'What do you remember about %s?',
    'When did %s make you laugh?',
    'What did you learn from %s?',
    'What have other people told you about %s?',
  ],
  place: [
    'What do you remember about %s?',
    'What would you show a first-time visitor to %s?',
    'How did %s become part of our family story?',
  ],
  photo: [
    'What was happening in this photo?',
    'What do you notice first in this photo?',
    'What does this photo leave out?',
  ],
  document: [
    'How did this document come to our family?',
    'What is the story behind this document?',
  ],
  story: [
    'What would you add to this story?',
    'What does this story bring to mind?',
  ],
}

// Questions about the item that the reader came from
export const questionsAbout = (type, name, translate) =>
  (Object.hasOwn(aboutItem, type ?? '') ? aboutItem[type] : [])
    .filter(text => name || !text.includes('%s'))
    .map(text => translate(text, name))

// What an interview goes on with when nothing is picked: one of each group in
// turn
export const spareQuestions = questionGroups[0].questions.flatMap(
  (_question, row) =>
    questionGroups.flatMap(({questions}) => questions[row] ?? [])
)

// Starters for somebody who tells their own story. Any three in a row are of
// different kinds.
export const mixedQuestions = [
  'What was dinner like at your house when you were young?',
  'What is the story behind something old in your home?',
  'Which trip went wrong, but is funny now?',
  'Which smell or sound takes you back to being a child?',
  'Who in the family makes everybody laugh?',
  'How do you make your favorite family dish?',
  'What did the grown-ups never find out about?',
  'What happened this week that you want to remember?',
  'Which animal do you remember best?',
  'What was your kitchen like when you were small?',
  'Which friend have you laughed with the most?',
  'What can you make or fix with your own hands?',
  'What did your family do on a snowy or stormy day?',
  'Which letter, card, or gift would you never throw away?',
  'How did you earn your first money?',
  'What did you do on an ordinary Saturday as a child?',
  'Which family story sounds too good to be true?',
  'Which song, prayer, or poem do you know by heart?',
]

// ---- The credit ----

const SEEN = 'grampsjs_question_credit'
const due = new Map()

// Once for each person on this device. It stays until the page is left.
export function isCreditDue(account) {
  if (!due.has(account)) {
    let seen = []
    try {
      seen = JSON.parse(localStorage.getItem(SEEN)) ?? []
      if (!seen.includes(account))
        localStorage.setItem(SEEN, JSON.stringify([...seen, account]))
    } catch {
      // storage may be off
    }
    due.set(account, !seen.includes(account))
  }
  return due.get(account)
}

export const forgetCredit = () => due.clear()
