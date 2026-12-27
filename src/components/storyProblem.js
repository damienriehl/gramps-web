// What to say when the service did not do what somebody asked for
export const storyProblem = (error, translate) =>
  error?.words ||
  translate(
    error?.status
      ? 'That didn’t work. Please try again.'
      : 'No connection. Please try again when you’re back online.'
  )
