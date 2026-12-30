import { useState } from 'react'
import { amt, api, usd, useAction, when } from './lib.ts'
import { Bet } from './bet.tsx'
import { answers as outcomes, Err, Field, resultName } from './parts.tsx'
import { Trade } from './trade.tsx'

export function Panel({ question, market, me, refresh }: any) {
  const action = useAction()
  const [reason, setReason] = useState('')
  const post = (path: string, body: unknown = {}) =>
    action.run(async () => {
      await api(`/questions/${question.id}/${path}`, body)
      await refresh()
    })
  const decideSelfBet = (ok: boolean) =>
    action.run(async () => {
      await api(`/admin/self-bets/${question.id}`, { ok })
      await refresh()
    })
  const resolver = me.id === question.resolver_id
  const reviewer = me.id === question.reviewer_id
  const escrow = question.markets.reduce((n: number, x: any) => n + x.escrow, 0)
  const B = (t: string, f: () => void, c = '') => (
    <button key={t} type="button" className={`b ${c}`} disabled={action.busy} onClick={f}>
      {t}
    </button>
  )
  const holds =
    question.bet || question.markets.some((x: any) => x.position && x.position.yes + x.position.no > 0)
  const wrap = (title: string, ...kids: any[]) => (
    <div className="card panel">
      <h2>{title}</h2>
      {kids}
      <Err>{action.error}</Err>
    </div>
  )
  if (question.state === 'ASKED')
    return me.role === 'admin' && me.id !== question.about_id
      ? wrap(
          question.about ? `Let ${question.about} make this bet?` : `Open this bet from ${question.creator}?`,
          <p key="p">
            {question.about ? 'They' : 'Each person'} could lose up to {question.max_stake} minutes, or win{' '}
            {question.max_stake * (Math.max(2, question.markets.length) - 1)}. Winners get new minutes from
            the app, so say no when the answer is already sure.
          </p>,
          <div key="b" className="btns">
            {B('Approve', () => void decideSelfBet(true))}
            {B('Say no', () => void decideSelfBet(false), 'alt')}
          </div>,
        )
      : wrap(
          'Waiting for an admin',
          <p key="p">
            {question.about_id === me.id || question.creator_id === me.id
              ? 'You can bet once an admin approves this. Your minutes stay with you until then.'
              : 'Betting opens once an admin approves this.'}
          </p>,
        )
  if (question.state === 'OPEN') {
    if (resolver || reviewer)
      return wrap(
        resolver && reviewer ? 'You decide this one' : `You are the ${resolver ? 'resolver' : 'reviewer'}`,
        <p key="p">You cannot bet on this one.</p>,
        resolver && (
          <div key="b" className="btns">
            {B('Close betting now', () => {
              if (confirm('Close betting now? This cannot be undone.')) void post('close')
            })}
          </div>
        ),
      )
    if (!me.settings.betting)
      return wrap(
        'Betting is off',
        <p key="p">Bets already made still count. {question.resolver} will post the result.</p>,
      )
    if ((me.settings.selfOnly || question.private) && question.about_id !== me.id)
      return question.about
        ? wrap(
            `Only ${question.about} can bet here`,
            <p key="p">
              {question.private ? 'This bet is private.' : 'People can only bet on themselves now.'}
            </p>,
          )
        : wrap(
            'Betting on this has ended',
            <p key="p">Bets already made still count. {question.resolver} will post the result.</p>,
          )
    if (me.role === 'admin' && me.settings.chores && question.chores && !me.plays && !holds)
      return wrap(
        'This one is for the kids',
        <p key="p">
          To bet your own minutes too, turn on “I play too” in <a href="#/me">Your settings</a>.
        </p>,
      )
    if (!question.chores) return <Trade question={question} market={market} me={me} refresh={refresh} />
    return (
      <>
        <Bet question={question} me={me} refresh={refresh} />
        {/* Only for shares bought before bets of minutes stopped needing another person. */}
        {question.markets.some((m: any) => m.position) && (
          <Trade question={question} market={market} me={me} refresh={refresh} />
        )}
      </>
    )
  }
  if (question.state === 'CLOSED')
    return resolver
      ? wrap(
          'What happened?',
          <p key="p">People with a bet here can challenge your answer.</p>,
          <div key="b" className="btns">
            {outcomes(question).map((order, index) =>
              B(
                order,
                () => {
                  if (confirm(`Post “${order}” as the result?`)) void post('result', { result: index })
                },
                'alt',
              ),
            )}
          </div>,
        )
      : wrap('Betting is closed', <p key="p">{question.resolver} will post the result.</p>)
  if (question.state === 'POSTED')
    return wrap(
      `${question.resolver} says: ${resultName(question)}`,
      <p key="p">
        {!question.chores && escrow >= me.settings.approveFrom
          ? `If nobody challenges this by ${when(question.challenge_until)}, ${question.reviewer} must approve the payout because ${usd(me.settings.approveFrom)} or more is in escrow.`
          : `${question.chores ? 'Right answers' : 'Winning shares'} are paid if nobody challenges this by ${when(question.challenge_until)}.`}
      </p>,
      holds && (
        <Field key="f" label="Think this is wrong? Say why">
          <textarea rows={2} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} />
        </Field>
      ),
      holds && (
        <div key="b" className="btns">
          {B('Challenge this result', () => void post('challenge', { reason }), 'bad')}
        </div>
      ),
    )
  if (question.state === 'APPROVAL')
    return reviewer
      ? wrap(
          'Approve this payout?',
          <p key="p">
            {question.resolver} posted <b>{resultName(question)}</b>. Nobody challenged it.
          </p>,
          <div key="b" className="btns">
            {B(`Approve and pay ${usd(escrow)}`, () => void post('approve', { ok: true }))}
            {B('Hold for review', () => void post('approve', { ok: false }), 'bad')}
          </div>,
        )
      : wrap(`Waiting for ${question.reviewer}`, <p key="p">A large payout has to be approved first.</p>)
  if (question.state === 'REVIEW')
    return reviewer
      ? wrap(
          'Decide the result',
          <p key="p">
            Your decision is final. Calling it off {question.chores ? 'gives bets back and splits' : 'splits'}{' '}
            every pair of shares evenly.
          </p>,
          <div key="b" className="btns">
            {outcomes(question).map((order, index) =>
              B(
                order,
                () => {
                  if (confirm(`Decide “${order}”? This pays out and cannot be undone.`))
                    void post('rule', { result: index })
                },
                'alt',
              ),
            )}
            {B(
              'Call this bet off',
              () => {
                if (
                  confirm(
                    `Call this bet off? ${question.chores ? 'Everyone gets their bet back, and' : 'Every'} ${question.chores ? 'any pair' : 'pair'} of shares is split evenly. This cannot be undone.`,
                  )
                )
                  void post('rule', { result: null })
              },
              'bad',
            )}
          </div>,
        )
      : wrap(
          `${question.reviewer} is reviewing this`,
          <p key="p">Nothing is paid until there is a decision.</p>,
        )
  if (question.not_approved)
    return wrap('This bet was not approved', <p key="p">It never opened, so no minutes were used.</p>)
  const mine = question.mine
  const lost = question.lost > 0 && (
    <div key="d" className="lose">
      You lost<b>{amt(question.lost, true)}</b>They are in your <a href="#/bets">lost bucket</a>.{' '}
      <a href="#/chores">Earn more</a>
    </div>
  )
  return wrap(
    question.state === 'VOID' ? 'This bet was called off' : `${resultName(question)} won`,
    mine ? (
      <div key="s">
        {mine.received > mine.paid_in ? (
          <p className="win">
            You won!<b>{amt(mine.received, question.chores)}</b>
            {question.chores ? 'to bet with' : 'is in your wallet'}
          </p>
        ) : (
          <p>
            You received <b>{amt(mine.received, question.chores)}</b>.
          </p>
        )}
        <p className="mute">
          {question.chores
            ? `You bet ${amt(mine.paid_in, true)}.`
            : `You paid ${amt(mine.paid_in, false)} for the shares you held, before fees.`}
        </p>
      </div>
    ) : (
      <p key="n">{question.chores ? 'You did not bet on this.' : 'You held no shares at the end.'}</p>
    ),
    lost,
  )
}
