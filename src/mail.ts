// Sends email, only when mail.env was filled in. See mail.env.example.
import { createTransport } from 'nodemailer'
import { config } from './config.ts'

const { mail } = config
const here = mail && ['127.0.0.1', 'localhost'].includes(mail.host)
const server =
  mail &&
  createTransport({
    host: mail.host,
    port: mail.port,
    secure: mail.port === 465,
    requireTLS: !here, // never send the password or a reset link in the open
    auth: mail.user ? { user: mail.user, pass: mail.pass } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  })
export async function send(to: string, subject: string, lines: string[]) {
  if (!server || !mail) throw new Error('email is not set up')
  await server.sendMail({
    from: mail.from,
    to: { name: '', address: to },
    subject,
    text: lines.join('\n\n') + '\n',
  })
}
/** For a message nobody is waiting for. A failure is written down without the address or the text. */
export const sendLater = (to: string, subject: string, lines: string[]) =>
  void send(to, subject, lines).catch(e =>
    console.error('an email could not be sent:', e.code ?? 'no reason given'),
  )
