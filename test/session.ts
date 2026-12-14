/** Detached Session construction for tests over the 0.3 Session data API. */
import { buildSessionHeader, checkSessionLog } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeaderMeta, SessionId } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import type { SessionDataService } from '@deepseek-ai/dsh-session-data'
import { Session } from '@deepseek-ai/dsh-session-store'

const emptyToolHistory = {
  pool: [],
  headers: undefined,
  declared: Object.create(null),
  active: [],
  available: [],
  baselineSeq: undefined,
  history: { tools: [], updates: [] },
}

// ArraySessionData forwards state reads to its bound service; these tests only
// read the empty kernel states Session.requestHeader/toolHistory expect.
const sessionData = {
  getState: (_data: unknown, key: string) => {
    if (key === 'requestHeader' || key === 'requestContext') return { value: null, meta: {} }
    if (key === 'toolHistory') return { value: emptyToolHistory, meta: {} }
    return undefined
  },
  getStates: () => ({ asOfSeq: 0, states: {}, meta: {} }),
} as unknown as SessionDataService

export function makeTestSession(id: string, events: unknown[], meta?: SessionHeaderMeta): Session {
  const sessionId = id as SessionId
  const header = buildSessionHeader(sessionId, meta)
  const log = checkSessionLog(sessionId, header, events as readonly SessionEvent[], undefined, 'snapshot')
  return Session.fromData(new ArraySessionData(log, sessionData), { mode: 'create' })
}
