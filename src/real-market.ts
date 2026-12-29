// Looks up the real stock market once in a while, for families who choose that. Nothing here runs otherwise.
// It follows SPY, a fund that tracks the S&P 500. The only things sent are that name and the family's own key.
import { Oops } from './db.ts'

export type MarketDay = { closed: Date; change: number } // change in hundredths of a percent
const MOST_BYTES = 200_000
const BIGGEST_MOVE = 2500 // a larger daily change is a mistake or a share split, not a market day

const newYorkHour = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: 'numeric',
  hourCycle: 'h23',
})
/** When the market closed that day: 4 pm in New York, whatever the season. */
export function closeOf(day: string) {
  const summer = new Date(day + 'T20:00:00Z')
  return newYorkHour.format(summer) === '16' ? summer : new Date(day + 'T21:00:00Z')
}

/** Reads the answer strictly. The service's own messages can repeat the key, so they are never passed on. */
export function readDays(text: string): MarketDay[] {
  let answer: any
  try {
    answer = JSON.parse(text)
  } catch {
    throw new Oops('The market data could not be read.', 502)
  }
  if (answer?.['Error Message']) throw new Oops('The market data service did not accept the key.', 502)
  if (answer?.Note || answer?.Information)
    throw new Oops('The market data service refused. Check the key, or the daily limit was reached.', 502)
  const series = answer?.['Time Series (Daily)']
  if (answer?.['Meta Data']?.['2. Symbol'] !== 'SPY' || !series || typeof series !== 'object')
    throw new Oops('The market data could not be read.', 502)
  const days = Object.keys(series).sort()
  const prices = days.map(day => Number(series[day]?.['4. close']))
  if (
    days.length < 2 ||
    days.some(day => !/^\d{4}-\d\d-\d\d$/.test(day) || isNaN(+new Date(day))) ||
    prices.some(price => !(price > 0 && price < 1e6))
  )
    throw new Oops('The market data could not be read.', 502)
  return days.slice(1).map((day, i) => {
    const change = Math.round((prices[i + 1] / prices[i] - 1) * 10_000)
    if (Math.abs(change) > BIGGEST_MOVE)
      throw new Oops('The market data looks wrong, so it was not used.', 502)
    return { closed: closeOf(day), change }
  })
}

export async function lookUpMarket(key: string): Promise<MarketDay[]> {
  const url = new URL('https://www.alphavantage.co/query')
  url.search = String(new URLSearchParams({ function: 'TIME_SERIES_DAILY', symbol: 'SPY', apikey: key }))
  let text = ''
  try {
    const response = await fetch(url, {
      redirect: 'error',
      headers: { 'user-agent': 'home-app', accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok || !response.body) throw new Error('no answer')
    const decoder = new TextDecoder()
    let size = 0
    for await (const part of response.body) {
      size += part.length
      if (size > MOST_BYTES) throw new Error('too long')
      text += decoder.decode(part, { stream: true })
    }
  } catch {
    throw new Oops('The market data service could not be reached.', 502)
  }
  return readDays(text)
}
