export const chartLimitMessage =
  'This chart is too large. Please choose fewer generations.'

export function chartTooLarge({errorDetail}) {
  return (
    errorDetail?.status === 422 &&
    errorDetail.response?.error?.type === 'chart_too_large'
  )
}
